import type { PoolClient } from 'pg';

export interface IdempotentConsumeResult<T> {
  /** false means this eventId was already recorded — fn was NOT called. */
  processed: boolean;
  result?: T;
}

/**
 * Must be called on `client` inside an already-open transaction. Inserts
 * into the inbox/processed-events table (unique constraint on `event_id`);
 * if the insert is a no-op (duplicate), `fn` is skipped entirely — the
 * business side effect never repeats. Both the insert and `fn`'s effects
 * commit together with the caller's transaction, so a transaction that
 * later fails to commit leaves neither the inbox row nor the side effect
 * persisted, and the event will be safely retried.
 */
export async function withIdempotentConsumption<T>(
  client: PoolClient,
  tableName: string,
  consumerName: string,
  eventId: string,
  eventType: string,
  fn: () => Promise<T>,
): Promise<IdempotentConsumeResult<T>> {
  const insertResult = await client.query(
    `INSERT INTO ${tableName} (event_id, event_type, consumer_name)
     VALUES ($1, $2, $3)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, eventType, consumerName],
  );

  if (insertResult.rowCount === 0) {
    return { processed: false };
  }

  const result = await fn();
  return { processed: true, result };
}
