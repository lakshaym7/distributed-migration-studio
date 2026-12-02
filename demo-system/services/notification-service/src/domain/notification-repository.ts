import type { Pool, PoolClient } from 'pg';

export interface Notification {
  notificationId: string;
  orderId: string;
  customerId: string;
  kind: 'ORDER_CONFIRMED' | 'ORDER_FAILED';
  createdAt: string;
}

export async function insertNotification(
  client: PoolClient,
  input: { orderId: string; customerId: string; kind: Notification['kind'] },
): Promise<void> {
  await client.query(
    'INSERT INTO notifications (notification_id, order_id, customer_id, kind) VALUES ($1, $2, $3, $4)',
    [crypto.randomUUID(), input.orderId, input.customerId, input.kind],
  );
}

export async function findNotificationsByOrderId(
  client: Pool | PoolClient,
  orderId: string,
): Promise<Notification[]> {
  const result = await client.query<{
    notification_id: string;
    order_id: string;
    customer_id: string;
    kind: 'ORDER_CONFIRMED' | 'ORDER_FAILED';
    created_at: string;
  }>(
    'SELECT notification_id, order_id, customer_id, kind, created_at FROM notifications WHERE order_id = $1 ORDER BY created_at',
    [orderId],
  );
  return result.rows.map((row) => ({
    notificationId: row.notification_id,
    orderId: row.order_id,
    customerId: row.customer_id,
    kind: row.kind,
    createdAt: row.created_at,
  }));
}
