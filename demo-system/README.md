# Demo System — Realistic Distributed E-Commerce Fixture

This is **not** part of the product. It is a small, intentionally realistic
distributed e-commerce system — five independently-deployable TypeScript
services talking over HTTP and NATS JetStream, each owning its own
PostgreSQL schema and credentials — built as the *fixture* that later
milestones (repository analysis, knowledge graph, blast-radius prediction,
migration-plan generation, failure injection) will analyze and migrate. It
runs entirely locally, makes no LLM call, and calls no paid service.

See [`docs/architecture.md`](../docs/architecture.md) for how this fits into
the rest of the repository, and [`docs/milestones.md`](../docs/milestones.md)
for what Milestone 3 built. This file documents the demo system itself:
service responsibilities, data ownership, contracts, the order saga, outbox
and inbox semantics, tracing, commands, and known limitations.

## Topology

```mermaid
graph TB
    subgraph "demo-system services"
        user["user-service<br/>:4001"]
        order["order-service<br/>:4002"]
        inventory["inventory-service<br/>:4003"]
        payment["payment-service<br/>:4004"]
        notification["notification-service<br/>:4005"]
    end

    subgraph "Shared local infrastructure (Docker Compose)"
        pg[(PostgreSQL<br/>one instance,<br/>one DB per service)]
        nats[(NATS JetStream<br/>DEMO_EVENTS stream)]
        jaeger[Jaeger / OTLP]
    end

    order -- "GET /v1/users?customerId=<br/>(synchronous, only for<br/>customer validation)" --> user

    user -. "publishes<br/>UserCreated.v1" .-> nats
    order -. "publishes<br/>OrderCreated.v1<br/>OrderConfirmed.v1<br/>OrderFailed.v1" .-> nats
    inventory -. "publishes<br/>InventoryReserved.v1<br/>InventoryReservationFailed.v1" .-> nats
    payment -. "publishes<br/>PaymentAuthorized.v1<br/>PaymentFailed.v1" .-> nats

    nats -. "OrderCreated" .-> inventory
    nats -. "InventoryReserved" .-> payment
    nats -. "InventoryReserved.*<br/>PaymentAuthorized.*<br/>PaymentFailed.*" .-> order
    nats -. "InventoryReservationFailed.*" .-> order
    nats -. "OrderConfirmed<br/>OrderFailed" .-> notification

    user --> pg
    order --> pg
    inventory --> pg
    payment --> pg
    notification --> pg

    user -. traces .-> jaeger
    order -. traces .-> jaeger
    inventory -. traces .-> jaeger
    payment -. traces .-> jaeger
    notification -. traces .-> jaeger
```

Every service is a Fastify app built with the same dependency-injected
`buildApp(deps)` pattern as `apps/api` — route handlers are thin, business
logic lives in `src/domain/`, and unit tests exercise it against fakes.

**Only one synchronous inter-service call exists in the whole system**:
order-service calls user-service's `GET /v1/users?customerId=` to validate a
customer before accepting an order. Everything else — the actual purchase
saga — is asynchronous, over NATS JetStream, exactly as a real distributed
e-commerce system would be. There is no synchronous chain of calls that
fakes the saga.

## Service responsibilities and data ownership

Each service owns one PostgreSQL **database** (not just a schema) inside the
same long-lived Postgres container Milestone 1 already runs, connected to
with its own least-privilege role. No service can read another service's
tables, and no foreign key crosses a service boundary — cross-service
references (`customerId` on an order, `orderId` on a notification) are
plain UUID columns, validated at the application layer (HTTP call, or
trusting the event contract), never enforced by the database.

| Service | Port | Database | Owns | Publishes | Consumes |
| --- | --- | --- | --- | --- | --- |
| user-service | 4001 | `demo_users` | `users` | `UserCreated.v1` | — |
| order-service | 4002 | `demo_orders` | `orders`, `order_items`, `idempotency_keys` | `OrderCreated.v1`, `OrderConfirmed.v1`, `OrderFailed.v1` | `InventoryReserved.v1`, `InventoryReservationFailed.v1`, `PaymentAuthorized.v1`, `PaymentFailed.v1` |
| inventory-service | 4003 | `demo_inventory` | `products`, `reservations` | `InventoryReserved.v1`, `InventoryReservationFailed.v1` | `OrderCreated.v1` |
| payment-service | 4004 | `demo_payments` | `authorizations` | `PaymentAuthorized.v1`, `PaymentFailed.v1` | `InventoryReserved.v1` |
| notification-service | 4005 | `demo_notifications` | `notifications` | — | `OrderConfirmed.v1`, `OrderFailed.v1` |

`customerId` (not `accountId`) is used deliberately throughout — user-,
order-, payment-, and notification-service all carry it. It is *correct* for
this milestone and is the concrete example a future migration milestone can
practice renaming across service and event-contract boundaries.

`packages/config`/`packages/observability` are the only workspace code this
system depends on — generic env-validation and tracing infrastructure, never
domain logic. `demo-system/shared` (`@demo/shared`) is this system's *own*
package for the generic distributed-systems plumbing every service needs
(event envelope, outbox, inbox, JetStream helpers, HTTP client, retry,
health) — never business logic, and never imported by anything outside
`demo-system/`.

## Request/response contracts

Full OpenAPI documents live in [`contracts/openapi/`](contracts/openapi/),
one per service. Summary:

| Method & path | Service | Notes |
| --- | --- | --- |
| `POST /v1/users` | user-service | Idempotent on `email` (unique constraint); replays return the existing user with `200`, a new user returns `201`. |
| `GET /v1/users/:userId` | user-service | `404` if unknown. |
| `GET /v1/users?customerId=` | user-service | Used only by order-service's customer validation. `404` if unknown. |
| `POST /v1/orders` | order-service | Requires `Idempotency-Key` header. See **Idempotency-Key semantics** below. |
| `GET /v1/orders/:orderId` | order-service | `404` if unknown. |
| `GET /v1/inventory/:sku` | inventory-service | `404` if unknown SKU. |
| `GET /v1/notifications?orderId=` | notification-service | Always `200`; empty array if none yet. |
| `GET /health/live`, `GET /health/ready` | every service | Liveness never checks dependencies; readiness checks Postgres + NATS with a bounded per-dependency timeout. |

Every service also exposes a `producer`-tagged, versioned event contract —
see **Event contracts** below.

### Idempotency-Key semantics (`POST /v1/orders`)

- **Missing header** → `400`.
- **New key** → order created (`201`), atomically with its outbox row (see
  **Transactional outbox**).
- **Same key, equivalent body** (same `customerId` + same items, order
  irrelevant — compared via a canonical sorted-JSON hash) → the original
  order is returned again (`200`), no new order is created. Concurrent
  identical requests racing on the same key are resolved by a Postgres
  unique-constraint violation on `(idempotency_key)`, caught and reconciled
  to "return the winner" rather than surfaced as an error.
- **Same key, different body** → `409 idempotency_key_conflict`. The key is
  never silently reinterpreted.
- Validating the customer (via user-service) happens *before* the order
  transaction opens; if user-service is unreachable, the response is a
  distinguishable `503 dependency_unavailable` — never conflated with
  `400 invalid_customer` (customer confirmed not to exist).

## Event contracts

Every event is wrapped in one common envelope
(`demo-system/shared/src/envelope.ts`), validated against a JSON Schema
(`contracts/events/<EventType>.v<version>.schema.json`) on both publish and
consume:

```json
{
  "eventId": "uuid — stable across outbox republish attempts",
  "eventType": "OrderCreated",
  "eventVersion": 1,
  "aggregateId": "uuid of the order/user/etc this event is about",
  "occurredAt": "ISO-8601 timestamp",
  "correlationId": "uuid — same value for every event in one purchase flow",
  "causationId": "uuid of the event that directly caused this one (optional)",
  "traceparent": "W3C traceparent header value (optional)",
  "producer": "order-service",
  "payload": { "...": "event-specific fields" }
}
```

`additionalProperties: false` on every schema — an event with an unexpected
field fails validation rather than being silently accepted. A malformed or
unparseable message is `term()`'d (JetStream stops redelivering it) and
logged; **it never crashes the consumer loop**.

| Event | Version | Producer | Consumed by | Subject |
| --- | --- | --- | --- | --- |
| `UserCreated` | 1 | user-service | (none yet) | `demo.users.created` |
| `OrderCreated` | 1 | order-service | inventory-service | `demo.orders.created` |
| `InventoryReserved` | 1 | inventory-service | payment-service, order-service | `demo.inventory.reserved` |
| `InventoryReservationFailed` | 1 | inventory-service | order-service | `demo.inventory.reservation-failed` |
| `PaymentAuthorized` | 1 | payment-service | order-service | `demo.payments.authorized` |
| `PaymentFailed` | 1 | payment-service | order-service | `demo.payments.failed` |
| `OrderConfirmed` | 1 | order-service | notification-service | `demo.orders.confirmed` |
| `OrderFailed` | 1 | order-service | notification-service | `demo.orders.failed` |

Subject convention: `demo.<domain>.<event-name-kebab>`
(`demo-system/shared/src/subjects.ts` is the single source of truth both the
outbox publisher and every consumer's filter subject read from — they cannot
drift apart). One JetStream stream, `DEMO_EVENTS`, covers the whole `demo.>`
wildcard; this system is small enough that one stream is simpler than one
per domain, file storage, 7-day max age, explicit ack policy.

### At-least-once delivery — no exactly-once claim

This system does not claim, and does not attempt, exactly-once delivery.
Two independent mechanisms bound *how much* duplication is possible, but
duplication is expected and handled, not prevented:

1. **JetStream's own publish-side dedup** (`duplicate_window`, 2 minutes,
   keyed by the outbox row's stable `id` passed as `msgID`) catches the
   common case: a publisher that retries a publish it isn't sure succeeded.
2. **The inbox/idempotent-consumer pattern** (below) is the actual
   correctness guarantee, because (1) is a bounded window, not a promise —
   a redelivery outside that window, or an outbox row genuinely published
   twice (see below), still reaches a consumer's `handle()`, and the inbox
   table is what makes that safe.

## Transactional outbox

`demo-system/shared/src/outbox.ts`. Every service that publishes events
writes the business row (e.g. the new order) and an `outbox_events` row in
**the same PostgreSQL transaction** — there is no window where one commits
without the other, because there is only one commit. A separate publisher
loop (`startOutboxPublisher`, started in-process by every publishing
service) polls unpublished rows in bounded batches
(`SELECT ... WHERE published_at IS NULL ... LIMIT 20 FOR UPDATE SKIP LOCKED`)
and publishes them to JetStream.

- **`FOR UPDATE SKIP LOCKED`** makes it safe to run more than one publisher
  loop/process concurrently against the same table — two loops racing on
  the same rows simply split the work; neither double-claims a row.
- **Marking a row published happens only after the broker acks the
  publish**, as a second statement inside the same transaction as the
  `SELECT ... FOR UPDATE`.
- **This is at-least-once, honestly**: if the process crashes after NATS
  acks the publish but before the `UPDATE ... SET published_at = now()`
  transaction commits, the row is still `published_at IS NULL` on restart
  and is published again. This package does not attempt a distributed
  transaction between PostgreSQL and NATS (there isn't one available) — it
  accepts the at-least-once outcome and documents it, rather than papering
  over it with a fake guarantee.
- **A publish failure never blocks the batch or crashes the loop**: the
  row's `attempts` counter and `last_error` (truncated, sanitized — no raw
  credentials or full stack traces) are recorded, the transaction still
  commits, and the row is retried on the next poll (500ms default interval).
- **A failed business transaction leaves nothing to publish**: since the
  outbox insert is part of the same transaction as the business change, a
  rollback (e.g. the idempotency-key race path) discards both together —
  there is no way for an outbox row to exist for a business change that
  didn't actually happen.

## Idempotent consumers (inbox pattern)

`demo-system/shared/src/inbox.ts` + `src/consumer.ts`. Every consuming
service has a `processed_events` table with a **unique constraint on
`event_id`**. `startConsumerLoop` wraps every message in one Postgres
transaction that does, in order: `INSERT INTO processed_events (...) ON
CONFLICT (event_id) DO NOTHING` → if that insert actually inserted a row,
run the handler (`handle(envelope, client)`, using the same open
transaction for any writes) → commit → **then** `msg.ack()`.

- If the insert is a no-op (the event was already processed), the handler
  is **skipped entirely** — the business side effect never repeats — and
  the message is still ack'd (it's not an error, it's expected redelivery).
- **Ack happens only after commit.** A crash, a transient DB failure, or a
  thrown error inside the handler all roll the transaction back — the inbox
  row is never persisted, so the *next* delivery attempt (JetStream will
  redeliver, since it was never ack'd) runs the handler for real. Retries
  after a transient failure cannot accidentally ack uncommitted work.
- A handler that throws leaves the message **nak'd** with a small backoff
  (`min(1000ms × redeliveryCount, 10s)`) up to `maxDeliver` (default 5)
  attempts, after which it is `term()`'d — moved out of redelivery rather
  than retried forever. This is the seam a later chaos/failure-injection
  milestone can drive; no injector is built in this milestone.

## Order state machine

```mermaid
stateDiagram-v2
    [*] --> PENDING: POST /v1/orders
    PENDING --> INVENTORY_RESERVED: InventoryReserved
    PENDING --> FAILED: InventoryReservationFailed
    INVENTORY_RESERVED --> CONFIRMED: PaymentAuthorized
    INVENTORY_RESERVED --> FAILED: PaymentFailed
    CONFIRMED --> [*]
    FAILED --> [*]
```

`demo-system/services/order-service/src/domain/order-state-machine.ts` is a
pure function (`transition(currentState, event)`) — no I/O, no side
effects. `CONFIRMED` and `FAILED` are terminal: every transition attempted
from them is `allowed: false`, including a repeat of the same event, which
is exactly what duplicate event delivery looks like from this function's
point of view. Both consumers (`inventory-outcome-consumer.ts`,
`payment-outcome-consumer.ts`) share one helper
(`domain/order-transitions.ts`) that locks the order row
(`SELECT ... FOR UPDATE`), computes the transition, and **safely no-ops
(logs, does not throw or corrupt state) on an illegal transition** — e.g. a
redelivered or out-of-order `PaymentAuthorized` arriving for an order still
in `PENDING` changes nothing.

## The full purchase saga

```mermaid
sequenceDiagram
    participant C as Caller
    participant O as order-service
    participant I as inventory-service
    participant P as payment-service
    participant N as notification-service
    participant Nats as NATS JetStream

    C->>O: POST /v1/orders (Idempotency-Key)
    O->>O: insert order (PENDING) + OrderCreated outbox row (1 tx)
    O-->>C: 201 { orderId, state: PENDING }
    O->>Nats: outbox publisher: OrderCreated.v1
    Nats->>I: OrderCreated.v1
    I->>I: reserve stock (1 tx) + outcome outbox row
    I->>Nats: InventoryReserved.v1 (or InventoryReservationFailed.v1)
    Nats->>O: InventoryReserved.v1
    O->>O: PENDING -> INVENTORY_RESERVED
    Nats->>P: InventoryReserved.v1
    P->>P: deterministic authorization decision (1 tx) + outbox row
    P->>Nats: PaymentAuthorized.v1 (or PaymentFailed.v1)
    Nats->>O: PaymentAuthorized.v1
    O->>O: INVENTORY_RESERVED -> CONFIRMED + OrderConfirmed outbox row
    O->>Nats: OrderConfirmed.v1
    Nats->>N: OrderConfirmed.v1
    N->>N: record notification (idempotent)
```

The insufficient-inventory and payment-decline paths are the same saga up to
the point of failure, then the order goes straight to `FAILED` and
`OrderFailed.v1` is published instead of `OrderConfirmed.v1` — inventory
failure never reaches payment-service at all (order-service transitions
straight to `FAILED` off `InventoryReservationFailed`, and no
`InventoryReserved` event exists for payment-service to consume).

### Deterministic failure triggers (no randomness anywhere)

- **Insufficient stock**: order a quantity greater than a product's
  `available_quantity`. `reserveItems()` uses
  `SELECT ... FOR UPDATE` + `UPDATE ... WHERE available_quantity >= $qty`
  inside one transaction — this combination is what guarantees stock can
  never go negative even under concurrent reservation attempts against the
  same SKU.
- **Payment decline**: order any quantity of SKU **`SKU-DECLINE`**
  (`payment-service/src/domain/authorization.ts`'s `DECLINE_TRIGGER_SKU`).
  `decideAuthorization()` is a pure function with no randomness — the same
  order is declined every time, deterministically, which is what makes the
  payment-failure scenario and its tests reproducible.

Seed data (`pnpm demo:seed`) provisions three SKUs: `SKU-001` (100 units,
succeeds), `SKU-LOW` (1 unit, for the insufficient-inventory scenario), and
`SKU-DECLINE` (50 units — reservation succeeds, payment always declines).

## Distributed tracing

`packages/observability`'s `startTracing()` (a real `NodeSDK` — OTel HTTP,
undici, Postgres, and Fastify auto-instrumentation — exporting via OTLP/HTTP
to the same Jaeger container Milestone 1 already runs) is loaded first thing
in every service's `src/instrumentation.ts`, imported before anything else
in `index.ts`, so auto-instrumentation patches `pg`/`fetch`/Fastify before
they're used. `createOtelTracer(serviceName)` gives every outbox-publish and
event-consume operation a real span (`publish OrderCreated.v1`,
`consume PaymentAuthorized.v1`, etc.), not just HTTP request spans.

**Propagation across both HTTP and events**: order-service's customer
validation call sends the current span's W3C `traceparent` as an HTTP
header (standard OTel HTTP instrumentation); the *event* path propagates it
explicitly, since NATS has no built-in trace-context convention — the
publishing side stamps `traceparent` onto the envelope itself
(`buildEnvelope`), and `startConsumerLoop` extracts it
(`contextFromTraceparent`) and runs the handler inside that trace context
before starting its own span. The result: **one order's full trace spans
order-service → inventory-service → payment-service → order-service (again,
for the outcome) → notification-service**, all under one trace ID, visible
in Jaeger UI (`http://localhost:16686`) by searching for any of the
services and finding a trace whose spans cross all four downstream
services. No request/event payload is placed on a span attribute — only
IDs (`event.id`, `event.type`, `event.aggregate_id`, `correlation.id`) —
so no order/customer/payment data ends up in trace storage.

## Failure behavior

- **Fails fast on invalid config.** Every service loads its environment via
  `loadDemoServiceEnv` (Zod-validated); a missing/invalid variable throws a
  `ConfigValidationError` naming every problem field before the process
  binds a port.
- **Bounded retry on startup dependencies.** `connectWithRetry` (initial
  NATS connection only) retries with exponential backoff rather than
  crash-looping instantly or hanging forever; Postgres uses `pg`'s own pool,
  which retries per-query rather than failing at startup, so a service
  starts even if Postgres is briefly unavailable and reports it via
  readiness instead.
- **Liveness vs. readiness are genuinely different.** `/health/live` never
  touches a dependency — it only confirms the process itself is running.
  `/health/ready` checks Postgres and NATS with `HEALTH_CHECK_TIMEOUT_MS`
  (default 2s) per dependency and returns `503` if either is unhealthy or
  unreachable — this is what Docker Compose's `healthcheck`/`depends_on:
  condition: service_healthy` for every demo container in `docker-compose.yml`
  actually probes.
- **Graceful shutdown** on `SIGTERM`/`SIGINT`: stop accepting new HTTP
  requests (`fastify.close()`) → stop consumer loops (finish in-flight
  message processing, don't start new pulls) → stop the outbox publisher →
  close the Postgres pool and NATS connection → flush the OTel exporter.
- **Credentials are never logged.** Each service logs only its own
  sanitized config summary (host/port/database name), never the password;
  outbox `last_error` is truncated and is the `Error.message` text, not a
  raw driver exception with connection details.

This milestone builds the *seams* a later failure-injection milestone needs
(bounded redelivery, nak/term, readiness distinguishing degraded
dependencies, retry-with-backoff on startup) — it does not build a chaos
injector itself.

## Running the demo system

### Prerequisites

Same as the root [README.md](../README.md): Node 20+, pnpm 9+, Docker with
Compose. No Ollama, no LLM, no paid API — this system never calls one.

### Quick start (services on the host, infra in Docker)

```bash
pnpm infra:up          # Postgres, Redis, NATS, Jaeger (Milestone 1 infra — unchanged)
pnpm demo:migrate       # creates each service's role/database + runs its SQL migrations
pnpm demo:seed          # seeds SKU-001 / SKU-LOW / SKU-DECLINE
pnpm demo:dev           # tsx watch, all 5 services, on :4001-:4005
```

In another terminal, once all 5 services report `ready` in their logs:

```bash
pnpm demo:scenario:success             # full successful purchase, prints a summary
pnpm demo:scenario:inventory-failure   # orders more than SKU-LOW has in stock
pnpm demo:scenario:payment-failure     # orders SKU-DECLINE
```

### Fully containerized (services also in Docker)

```bash
pnpm demo:infra:up     # docker compose --profile demo up -d --build
pnpm demo:migrate       # migrate.ts connects to the mapped host ports either way
pnpm demo:seed
pnpm demo:infra:down   # docker compose --profile demo down
```

The `demo` Compose profile is additive — `pnpm infra:up` (no profile) still
starts core infrastructure only, unchanged from Milestone 1. `pnpm
demo:infra:up` starts both. Each demo container has its own `healthcheck`
hitting `/health/live`, and `depends_on: condition: service_healthy` on
Postgres and NATS (and, for order-service, on user-service too) — Compose
will not report a service "up" from `docker compose ps` until it is
actually accepting traffic, not merely started.

### Tests

```bash
pnpm demo:test               # unit tests, all @demo/* packages — no Docker required
pnpm demo:test:integration   # requires `pnpm infra:up` + `pnpm demo:migrate` (real Postgres/NATS, direct handler invocation)
pnpm demo:test:e2e           # requires the full running system (`pnpm demo:dev` or `pnpm demo:infra:up`) + `pnpm demo:migrate` + `pnpm demo:seed`
```

Unit tests (`*.test.ts`, excluding `*.integration.test.ts`) use fakes and
never touch a network. Integration tests (`*.integration.test.ts`) run
against real Postgres + NATS but invoke consumer handlers directly (bypassing
NATS' own broker-level dedup window) so duplicate-event handling can be
tested deterministically — see **Why integration tests call handlers
directly** below. End-to-end tests (`demo-system/tests/e2e/`) are the only
tests that talk to the running services purely over HTTP, proving the async
saga actually crosses process boundaries. None of these three are ever swept
into the root `pnpm test`/`pnpm test:integration` (which target the platform
apps only) — see **Command reference**.

### Command reference

| Command | What it does | Requires |
| --- | --- | --- |
| `pnpm demo:infra:up` | `docker compose --profile demo up -d --build` | Docker |
| `pnpm demo:infra:down` | `docker compose --profile demo down` | Docker |
| `pnpm demo:migrate` | Creates roles/databases (idempotent) + runs SQL migrations for all 5 services | Postgres reachable on the mapped host port |
| `pnpm demo:seed` | Upserts the 3 demo SKUs | Migrated `demo_inventory` |
| `pnpm demo:dev` | `turbo run dev` scoped to the 5 services (tsx watch) | Postgres + NATS reachable |
| `pnpm demo:test` | Unit tests, all `@demo/*` packages | Nothing |
| `pnpm demo:test:integration` | Integration tests, all 5 services | Postgres + NATS |
| `pnpm demo:test:e2e` | HTTP-level end-to-end tests | Full running system, migrated + seeded |
| `pnpm demo:scenario:success` | Deterministic full-success walkthrough script | Full running system, migrated + seeded |
| `pnpm demo:scenario:inventory-failure` | Deterministic insufficient-stock walkthrough | ″ |
| `pnpm demo:scenario:payment-failure` | Deterministic payment-decline walkthrough | ″ |

### Useful local URLs

| Service | URL |
| --- | --- |
| user-service | http://localhost:4001 |
| order-service | http://localhost:4002 |
| inventory-service | http://localhost:4003 |
| payment-service | http://localhost:4004 |
| notification-service | http://localhost:4005 |
| Jaeger UI (shared with the platform) | http://localhost:16686 |

## Database migrations

Each service has its own numbered SQL migrations under
`demo-system/database/<service>-service/*.sql`, applied by
`demo-system/scripts/migrate.ts` in two phases:

1. **Admin bootstrap** (idempotent): connects to Postgres' `postgres`
   maintenance database as the platform admin role and creates each
   service's role + database if they don't already exist (checked via
   `pg_roles`/`pg_database`, not relying on
   `docker-entrypoint-initdb.d`, which only runs once against a fresh
   volume — this container is long-lived from Milestone 1).
2. **Per-service migration**: connects to each service's own database *as
   that service's own least-privilege role*, creates a `schema_migrations`
   tracking table if missing, and applies any `.sql` file not yet recorded
   there, in sorted filename order, each inside its own transaction.

Safe to run repeatedly against a fresh environment or an already-migrated
one — `pnpm demo:migrate` is the one command that does both phases for all
5 services. No production credentials are ever in source control; every
password in `.env.example` is a local-dev-only placeholder.

## Why integration tests call handlers directly

`*.integration.test.ts` files import a consumer's `handle` function (e.g.
`handleOrderCreated`) and call it directly inside a manually-managed
transaction, wrapped in `withIdempotentConsumption`, rather than publishing
a real NATS message and waiting for the consumer loop to pick it up. Two
reasons:

1. **Determinism.** Waiting for an async consumer loop to process a message
   makes tests either flaky (fixed sleep) or slow (polling with a timeout)
   for something that doesn't need real message transport to verify.
2. **Testing the right layer.** JetStream's own publish-side dedup
   (`duplicate_window`) would otherwise mask exactly the behavior these
   tests exist to prove — that *this service's own inbox table* rejects a
   repeated `eventId`. Driving the handler directly with a manually-repeated
   `eventId` tests the inbox table, not JetStream's unrelated dedup feature.

The end-to-end suite (`demo-system/tests/e2e/`) is where the real NATS path
— publish, delivery, ack — is exercised, by going through the running
services' HTTP APIs and letting the actual async saga run.

## Known limitations

- **No compensating transactions.** If payment is declined after inventory
  was reserved, the reserved stock is not released back — the order simply
  ends `FAILED` with the stock still deducted. A real system would need a
  compensating `InventoryReleased` event; this demo intentionally does not
  build one; it's a "we know" limitation for the eventual migration
  exercise, not an oversight.
- **No exactly-once delivery**, by design — see **At-least-once delivery**
  above. Every consumer must be (and is) idempotent.
- **One Postgres instance for all 5 databases.** Realistic microservice
  systems often run one Postgres cluster per service too; this demo shares
  one container (matching Milestone 1's infrastructure and the resource
  budget of a single laptop) while still giving each service its own
  database and role — logical isolation without 5 separate containers.
- **No authentication/authorization** anywhere in this system — out of
  scope for Milestone 3.
- **No real payment or notification integration** — payment authorization
  is a deterministic local rule, and "notification" is a database row, not
  an email/SMS. Both are explicit product decisions, not stubs waiting to
  be filled in during this milestone.
- **No dead-letter stream** — a `term()`'d message (malformed, or
  `maxDeliver` exceeded) is dropped from redelivery and logged, but not
  copied to a separate dead-letter subject/stream. Practical for a
  single-stream demo system at this scale; a real dead-letter mechanism is
  the kind of hardening a later failure-injection milestone might exercise.
