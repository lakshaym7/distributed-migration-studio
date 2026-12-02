import type { Pool, PoolClient } from 'pg';

export interface AuthorizationRecord {
  orderId: string;
  customerId: string;
  amountCents: number;
  status: 'AUTHORIZED' | 'DECLINED';
  authorizationId: string | null;
}

export async function insertAuthorization(
  client: PoolClient,
  record: AuthorizationRecord,
): Promise<void> {
  await client.query(
    `INSERT INTO authorizations (order_id, customer_id, amount_cents, status, authorization_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [record.orderId, record.customerId, record.amountCents, record.status, record.authorizationId],
  );
}

export async function findAuthorizationByOrderId(
  client: Pool | PoolClient,
  orderId: string,
): Promise<AuthorizationRecord | undefined> {
  const result = await client.query<{
    order_id: string;
    customer_id: string;
    amount_cents: number;
    status: 'AUTHORIZED' | 'DECLINED';
    authorization_id: string | null;
  }>(
    'SELECT order_id, customer_id, amount_cents, status, authorization_id FROM authorizations WHERE order_id = $1',
    [orderId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return {
    orderId: row.order_id,
    customerId: row.customer_id,
    amountCents: row.amount_cents,
    status: row.status,
    authorizationId: row.authorization_id,
  };
}
