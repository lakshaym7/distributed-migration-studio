import type { Pool, PoolClient } from 'pg';
import { insertOutboxEvent } from '@demo/shared';
import type { CreateUserInput, User } from './user.js';

interface UserRow {
  user_id: string;
  customer_id: string;
  name: string;
  email: string;
}

function toUser(row: UserRow): User {
  return { userId: row.user_id, customerId: row.customer_id, name: row.name, email: row.email };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505'
  );
}

export async function findUserByEmail(
  client: Pool | PoolClient,
  email: string,
): Promise<User | undefined> {
  const result = await client.query<UserRow>(
    'SELECT user_id, customer_id, name, email FROM users WHERE email = $1',
    [email],
  );
  return result.rows[0] ? toUser(result.rows[0]) : undefined;
}

export async function findUserById(
  client: Pool | PoolClient,
  userId: string,
): Promise<User | undefined> {
  const result = await client.query<UserRow>(
    'SELECT user_id, customer_id, name, email FROM users WHERE user_id = $1',
    [userId],
  );
  return result.rows[0] ? toUser(result.rows[0]) : undefined;
}

/** Used by order-service's one synchronous cross-service call (see demo-system/README.md). */
export async function findUserByCustomerId(
  client: Pool | PoolClient,
  customerId: string,
): Promise<User | undefined> {
  const result = await client.query<UserRow>(
    'SELECT user_id, customer_id, name, email FROM users WHERE customer_id = $1',
    [customerId],
  );
  return result.rows[0] ? toUser(result.rows[0]) : undefined;
}

export interface CreateUserResult {
  user: User;
  /** false when the email already existed — idempotent-by-email creation. */
  created: boolean;
}

/**
 * Must run inside a transaction already opened on `client`. Inserts the
 * user and its UserCreated.v1 outbox row atomically. If a concurrent
 * request creates the same email first, catches the resulting unique
 * violation and returns the winner instead of erroring.
 */
export async function createUser(
  client: PoolClient,
  input: CreateUserInput,
  correlationId: string,
  traceparent: string | undefined,
): Promise<CreateUserResult> {
  const existing = await findUserByEmail(client, input.email);
  if (existing) {
    return { user: existing, created: false };
  }

  const userId = crypto.randomUUID();
  const customerId = crypto.randomUUID();

  try {
    await client.query(
      'INSERT INTO users (user_id, customer_id, name, email) VALUES ($1, $2, $3, $4)',
      [userId, customerId, input.name, input.email],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = await findUserByEmail(client, input.email);
      if (winner) return { user: winner, created: false };
    }
    throw error;
  }

  await insertOutboxEvent(client, 'outbox_events', {
    id: crypto.randomUUID(),
    aggregateId: userId,
    eventType: 'UserCreated',
    eventVersion: 1,
    payload: { userId, customerId, name: input.name, email: input.email },
    correlationId,
    traceparent,
  });

  return { user: { userId, customerId, name: input.name, email: input.email }, created: true };
}
