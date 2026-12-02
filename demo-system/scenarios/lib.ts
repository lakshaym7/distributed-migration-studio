/**
 * Shared plumbing for the deterministic end-to-end scenario scripts.
 *
 * Each scenario drives the system exclusively through public HTTP
 * endpoints, then *polls* a downstream endpoint until the async event
 * saga (NATS-driven) settles — it never talks to Postgres or NATS
 * directly, and it never short-circuits the saga with a synchronous call.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../.env') });

export const SERVICE_URLS = {
  user: process.env.USER_SERVICE_BASE_URL ?? 'http://localhost:4001',
  order: process.env.ORDER_SERVICE_BASE_URL ?? 'http://localhost:4002',
  inventory: process.env.INVENTORY_SERVICE_BASE_URL ?? 'http://localhost:4003',
  payment: process.env.PAYMENT_SERVICE_BASE_URL ?? 'http://localhost:4004',
  notification: process.env.NOTIFICATION_SERVICE_BASE_URL ?? 'http://localhost:4005',
};

export class ScenarioError extends Error {}

interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export async function request<T>(
  url: string,
  options: RequestOptions = {},
): Promise<{ status: number; body: T }> {
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: { 'content-type': 'application/json', ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const body = text.length > 0 ? (JSON.parse(text) as T) : (undefined as T);
  return { status: response.status, body };
}

/**
 * Poll `check` until it returns a non-undefined result or `timeoutMs`
 * elapses. Used to observe the outcome of the async event saga without
 * assuming any particular delivery latency.
 */
export async function pollUntil<T>(
  description: string,
  check: () => Promise<T | undefined>,
  { timeoutMs = 20_000, intervalMs = 250 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result !== undefined) return result;
    if (Date.now() >= deadline) {
      throw new ScenarioError(`Timed out after ${timeoutMs}ms waiting for: ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

export function newCorrelationId(): string {
  return crypto.randomUUID();
}

export interface DemoUser {
  userId: string;
  customerId: string;
  name: string;
  email: string;
}

export interface DemoOrder {
  orderId: string;
  customerId: string;
  items: Array<{ sku: string; quantity: number }>;
  state: 'PENDING' | 'INVENTORY_RESERVED' | 'CONFIRMED' | 'FAILED';
  failureReason?: string;
  createdAt: string;
}

export async function ensureDemoUser(
  correlationId: string,
  emailSuffix: string,
): Promise<DemoUser> {
  const { status, body } = await request<DemoUser>(`${SERVICE_URLS.user}/v1/users`, {
    method: 'POST',
    headers: { 'x-correlation-id': correlationId },
    body: { name: 'Demo Scenario User', email: `demo-scenario-${emailSuffix}@example.com` },
  });
  if (status !== 201 && status !== 200) {
    throw new ScenarioError(
      `Failed to create demo user (status ${status}): ${JSON.stringify(body)}`,
    );
  }
  return body;
}

export async function createDemoOrder(
  correlationId: string,
  idempotencyKey: string,
  customerId: string,
  items: Array<{ sku: string; quantity: number }>,
): Promise<DemoOrder> {
  const { status, body } = await request<DemoOrder>(`${SERVICE_URLS.order}/v1/orders`, {
    method: 'POST',
    headers: { 'x-correlation-id': correlationId, 'idempotency-key': idempotencyKey },
    body: { customerId, items },
  });
  if (status !== 201 && status !== 200) {
    throw new ScenarioError(`Failed to create order (status ${status}): ${JSON.stringify(body)}`);
  }
  return body;
}

export async function getOrder(orderId: string): Promise<DemoOrder | undefined> {
  const { status, body } = await request<DemoOrder>(`${SERVICE_URLS.order}/v1/orders/${orderId}`);
  if (status === 404) return undefined;
  if (status !== 200) throw new ScenarioError(`Failed to fetch order (status ${status})`);
  return body;
}

export interface DemoProduct {
  sku: string;
  availableQuantity: number;
  unitPriceCents: number;
}

export async function getProduct(sku: string): Promise<DemoProduct> {
  const { status, body } = await request<DemoProduct>(
    `${SERVICE_URLS.inventory}/v1/inventory/${sku}`,
  );
  if (status !== 200) throw new ScenarioError(`Failed to fetch product ${sku} (status ${status})`);
  return body;
}

export interface DemoNotification {
  notificationId: string;
  orderId: string;
  customerId: string;
  kind: string;
  createdAt: string;
}

export async function getNotifications(orderId: string): Promise<DemoNotification[]> {
  const { status, body } = await request<DemoNotification[]>(
    `${SERVICE_URLS.notification}/v1/notifications?orderId=${orderId}`,
  );
  if (status !== 200) throw new ScenarioError(`Failed to fetch notifications (status ${status})`);
  return body;
}

export async function waitForOrderToSettle(
  orderId: string,
  timeoutMs = 20_000,
): Promise<DemoOrder> {
  return pollUntil(
    `order ${orderId} to reach a terminal state (CONFIRMED or FAILED)`,
    async () => {
      const order = await getOrder(orderId);
      if (order && (order.state === 'CONFIRMED' || order.state === 'FAILED')) return order;
      return undefined;
    },
    { timeoutMs },
  );
}

/**
 * The order reaching a terminal state only means order-service committed
 * the state transition + an outbox row — the OrderConfirmed/OrderFailed
 * event still has to be published and consumed before notification-service
 * records anything, so this is a separate poll rather than an immediate check.
 */
export async function waitForNotifications(
  orderId: string,
  timeoutMs = 15_000,
): Promise<DemoNotification[]> {
  return pollUntil(
    `at least one notification recorded for order ${orderId}`,
    async () => {
      const notifications = await getNotifications(orderId);
      return notifications.length > 0 ? notifications : undefined;
    },
    { timeoutMs },
  );
}

export function printSummary(title: string, fields: Record<string, unknown>): void {
  console.log(`\n=== ${title} ===`);
  for (const [key, value] of Object.entries(fields)) {
    console.log(`  ${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
  }
  console.log('');
}
