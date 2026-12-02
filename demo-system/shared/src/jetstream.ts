import { AckPolicy, DeliverPolicy, RetentionPolicy, StorageType } from 'nats';
import type { Consumer, JetStreamClient, JetStreamManager, JsMsg } from 'nats';

/**
 * Subject convention: `demo.<domain>.<event-name-kebab>`, e.g.
 * `demo.orders.created`, `demo.inventory.reservation-failed`. One stream
 * (`DEMO_EVENTS`) covers the whole `demo.>` wildcard — small system, no
 * need for one stream per domain yet.
 */
export const DEMO_STREAM_NAME = 'DEMO_EVENTS';
export const DEMO_STREAM_SUBJECTS = ['demo.>'];

export interface EnsureStreamOptions {
  name: string;
  subjects: string[];
  /** Retention bound so the stream doesn't grow forever. Default 7 days. */
  maxAgeMs?: number;
  /** JetStream's own short-window publish dedup, on top of (not instead of) consumer-side inbox tables. Default 2 minutes. */
  duplicateWindowMs?: number;
}

/**
 * Creates the stream if it doesn't exist yet. Never deletes or recreates an
 * existing stream — ordinary application startup must be safe to run
 * against a stream that already has data in it.
 */
export async function ensureStream(
  jsm: JetStreamManager,
  options: EnsureStreamOptions,
): Promise<void> {
  try {
    await jsm.streams.info(options.name);
    return;
  } catch {
    // Not found — fall through to create.
  }

  await jsm.streams.add({
    name: options.name,
    subjects: options.subjects,
    retention: RetentionPolicy.Limits,
    storage: StorageType.File,
    max_age: (options.maxAgeMs ?? 7 * 24 * 60 * 60 * 1000) * 1_000_000,
    duplicate_window: (options.duplicateWindowMs ?? 2 * 60 * 1000) * 1_000_000,
  });
}

export interface EnsureConsumerOptions {
  streamName: string;
  durableName: string;
  filterSubject: string;
  /** How long the server waits for an ack before considering the message unacknowledged. Default 30s. */
  ackWaitMs?: number;
  /** Bounded redelivery — after this many attempts, callers should term() rather than nak() again. Default 5. */
  maxDeliver?: number;
}

/** Creates the durable consumer if it doesn't exist yet. Never deletes/recreates an existing one. */
export async function ensureConsumer(
  jsm: JetStreamManager,
  options: EnsureConsumerOptions,
): Promise<void> {
  try {
    await jsm.consumers.info(options.streamName, options.durableName);
    return;
  } catch {
    // Not found — fall through to create.
  }

  await jsm.consumers.add(options.streamName, {
    durable_name: options.durableName,
    filter_subject: options.filterSubject,
    ack_policy: AckPolicy.Explicit,
    ack_wait: (options.ackWaitMs ?? 30_000) * 1_000_000,
    max_deliver: options.maxDeliver ?? 5,
    deliver_policy: DeliverPolicy.All,
  });
}

/** Binds to an already-ensured durable consumer and returns it, ready for `getConsumerMessages`/`for await`. */
export async function getDurableConsumer(
  js: JetStreamClient,
  streamName: string,
  durableName: string,
): Promise<Consumer> {
  return js.consumers.get(streamName, durableName);
}

export function encodeEnvelope(envelope: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(envelope));
}

export function decodeMessageData(msg: JsMsg): unknown {
  return JSON.parse(new TextDecoder().decode(msg.data));
}
