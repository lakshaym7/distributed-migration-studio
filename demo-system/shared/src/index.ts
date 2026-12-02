export { validateEnvelope, buildEnvelope, EventValidationError } from './envelope.js';
export type { EventEnvelope, BuildEnvelopeInput } from './envelope.js';

export {
  DEMO_STREAM_NAME,
  DEMO_STREAM_SUBJECTS,
  ensureStream,
  ensureConsumer,
  getDurableConsumer,
  encodeEnvelope,
  decodeMessageData,
} from './jetstream.js';
export type { EnsureStreamOptions, EnsureConsumerOptions } from './jetstream.js';

export { insertOutboxEvent, startOutboxPublisher } from './outbox.js';
export type { OutboxInsert, OutboxPublisherOptions, OutboxPublisherHandle } from './outbox.js';

export { withIdempotentConsumption } from './inbox.js';
export type { IdempotentConsumeResult } from './inbox.js';

export { startConsumerLoop } from './consumer.js';
export type { ConsumerLoopOptions, ConsumerLoopHandle } from './consumer.js';

export { httpRequest, HttpClientError } from './http-client.js';
export type { HttpRequestOptions, HttpClientErrorCode } from './http-client.js';

export { measureDependency } from './health.js';
export type { DependencyStatus, DependencyHealthState } from './health.js';

export { connectWithRetry } from './retry.js';
export type { RetryOptions } from './retry.js';

export { correlationIdFromHeaders } from './correlation.js';

export {
  subjectForEventType,
  ORDER_OUTCOME_SUBJECTS,
  INVENTORY_OUTCOME_SUBJECTS,
  PAYMENT_OUTCOME_SUBJECTS,
} from './subjects.js';
