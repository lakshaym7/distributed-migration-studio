import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';
import type { ValidateFunction } from 'ajv';

// ajv-formats is a plain-CJS package whose .d.ts uses ESM `export default`
// syntax, which confuses NodeNext module resolution (the same CJS-interop
// gap seen with other packages in this repo — see docs/architecture.md's
// ADR table). Loading it via `require` sidesteps the type resolution
// entirely and matches what actually happens at runtime.
const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv) => void;

/**
 * The versioned event envelope every demo-system event uses. `eventId` is
 * stable across republish attempts (it is the outbox row's id) — this is
 * what makes NATS JetStream dedup and consumer-side inbox dedup work.
 */
export interface EventEnvelope<TPayload = unknown> {
  eventId: string;
  eventType: string;
  eventVersion: number;
  aggregateId: string;
  occurredAt: string;
  correlationId: string;
  causationId?: string;
  traceparent?: string;
  producer: string;
  payload: TPayload;
}

// demo-system/shared/dist -> demo-system/shared -> demo-system/contracts/events
const CONTRACTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../contracts/events',
);

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

const validatorCache = new Map<string, ValidateFunction>();

export class EventValidationError extends Error {
  readonly eventType: string;
  readonly eventVersion: number;
  readonly issues: string[];

  constructor(eventType: string, eventVersion: number, issues: string[]) {
    super(
      `Invalid ${eventType}.v${eventVersion} event: ${issues.join('; ') || 'unknown event type/version'}`,
    );
    this.name = 'EventValidationError';
    this.eventType = eventType;
    this.eventVersion = eventVersion;
    this.issues = issues;
  }
}

function getValidator(eventType: string, eventVersion: number): ValidateFunction {
  const key = `${eventType}.v${eventVersion}`;
  const cached = validatorCache.get(key);
  if (cached) return cached;

  const filePath = path.join(CONTRACTS_DIR, `${key}.schema.json`);
  let schema: object;
  try {
    schema = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as object;
  } catch {
    throw new EventValidationError(eventType, eventVersion, [
      `no contract found at contracts/events/${key}.schema.json`,
    ]);
  }

  const validator = ajv.compile(schema);
  validatorCache.set(key, validator);
  return validator;
}

/**
 * Validates a candidate value against the JSON Schema for its declared
 * `eventType`/`eventVersion`. Throws `EventValidationError` (with readable
 * per-field issues) rather than ever returning a partially-valid envelope —
 * callers (consumers, the outbox publisher) decide what "reject" means for
 * them (nak/term the message, log and skip, etc.), this only ever tells
 * them clearly that the event was malformed.
 */
export function validateEnvelope<TPayload = unknown>(candidate: unknown): EventEnvelope<TPayload> {
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    !('eventType' in candidate) ||
    !('eventVersion' in candidate)
  ) {
    throw new EventValidationError('unknown', 0, [
      'value is not an object with eventType/eventVersion',
    ]);
  }

  const record = candidate as Record<string, unknown>;
  const eventType = String(record.eventType);
  const eventVersion = Number(record.eventVersion);

  const validate = getValidator(eventType, eventVersion);
  const valid = validate(candidate);
  if (!valid) {
    const issues = (validate.errors ?? []).map((e) =>
      `${e.instancePath || '(root)'} ${e.message ?? ''}`.trim(),
    );
    throw new EventValidationError(eventType, eventVersion, issues);
  }
  return candidate as EventEnvelope<TPayload>;
}

export interface BuildEnvelopeInput<TPayload> {
  eventId: string;
  eventType: string;
  eventVersion: number;
  aggregateId: string;
  occurredAt?: string;
  correlationId: string;
  causationId?: string;
  traceparent?: string;
  producer: string;
  payload: TPayload;
}

/** Builds a well-formed envelope (defaulting occurredAt to now) — does not validate it; validate the result if it wasn't just built from a known-good producer. */
export function buildEnvelope<TPayload>(
  input: BuildEnvelopeInput<TPayload>,
): EventEnvelope<TPayload> {
  return {
    eventId: input.eventId,
    eventType: input.eventType,
    eventVersion: input.eventVersion,
    aggregateId: input.aggregateId,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    correlationId: input.correlationId,
    ...(input.causationId !== undefined ? { causationId: input.causationId } : {}),
    ...(input.traceparent !== undefined ? { traceparent: input.traceparent } : {}),
    producer: input.producer,
    payload: input.payload,
  };
}
