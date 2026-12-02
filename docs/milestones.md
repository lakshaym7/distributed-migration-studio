# Milestones

Status reflects what has actually been built and verified, not what is
planned. A milestone is only marked complete once its verification steps
have run successfully.

## Milestone 1 — Repository Foundation and Local Infrastructure

**Status: complete.** pnpm/Turborepo monorepo, strict TypeScript, Fastify
API with liveness/readiness/system-status endpoints, a background worker
that connects to and gracefully disconnects from PostgreSQL/Redis/NATS, a
minimal Next.js dashboard rendering system status, Zod-validated
configuration, provider-neutral Model Gateway contracts plus a deterministic
`FakeModelProvider`, structured logging, and Docker Compose infrastructure
(PostgreSQL, Redis, NATS JetStream, Jaeger).

## Milestone 2 — Provider-Independent Model Gateway and Ollama Integration

**Status: complete and fully verified**, including live Ollama generation,
streaming, structured output, and the tool-calling behavioral evaluation.
See the delivery report for exact commands and results.

Scope: a real `ModelGateway` service (registration, capability checks,
structured-output validation, correlated logging, sanitized typed errors,
no automatic fallback) plus the first real provider — `OllamaProvider`,
talking to a local Ollama instance's native HTTP API. Closes three gaps
identified in the Milestone 1 preflight: a provider-options escape hatch
(validated per-provider, never logged), a real streaming contract
(`generateStream()` / `ModelStreamEvent`, implemented for both providers),
and a documented, tested timeout/cancellation contract shared by both
providers. Adds model status to `GET /api/v1/system/status` and a bounded,
single-flight-guarded `POST /api/v1/model/diagnostics` endpoint (no
arbitrary prompts), with a frontend panel for both. Extends
`packages/config` with validated `MODEL_*`/`OLLAMA_*` configuration. Adds
`model:check`/`model:smoke`/`model:test:integration` scripts. Still no
Anthropic or AWS SDK, no paid API call, no MCP, no agent framework.

## Milestone 3 — Realistic Distributed E-Commerce Demonstration System

**Status: complete and verified.** Five independently-deployable TypeScript
microservices (user, order, inventory, payment, notification) under
`demo-system/`, each with its own PostgreSQL database and least-privilege
role, communicating over HTTP (one synchronous customer-validation call)
and NATS JetStream (the actual purchase saga). This is the fixture system
later milestones will analyze, graph, and migrate — not part of the product
itself. See [`demo-system/README.md`](../demo-system/README.md) for full
detail: service responsibilities, event contracts, the order state machine,
the transactional outbox and idempotent-consumer (inbox) patterns,
distributed tracing, commands, and known limitations.

Built: a common versioned event envelope validated by JSON Schema on
publish/consume; a transactional outbox (business row + outbox row in one
Postgres transaction, `FOR UPDATE SKIP LOCKED` polling, safe for concurrent
publisher loops, honest at-least-once semantics); an idempotent-consumer
inbox pattern (unique constraint on `event_id`, ack only after commit);
`Idempotency-Key` handling on `POST /v1/orders` (replay-safe, `409` on a
conflicting body); a deterministic order state machine (`PENDING` →
`INVENTORY_RESERVED` → `CONFIRMED`/`FAILED`) shared by both of
order-service's event consumers; stock reservation that can never go
negative even under concurrent reservations
(`SELECT ... FOR UPDATE` + a guarded `UPDATE`); deterministic, documented
failure triggers (`SKU-LOW` for insufficient stock, `SKU-DECLINE` for a
payment decline) — no randomness anywhere in the system; real OpenTelemetry
tracing (`packages/observability` upgraded with a real `NodeSDK`) exported
to the existing Jaeger, propagated over both HTTP (W3C `traceparent`
header) and events (`traceparent` on the envelope), so one order is
traceable end-to-end across all four downstream services; explicit,
independently-tracked SQL migrations per service, applied idempotently by
`demo-system/scripts/migrate.ts`; a Docker Compose `demo` profile
(additive — `pnpm infra:up` still starts core infra only) with per-service
healthchecks and real `service_healthy` readiness dependencies; three
deterministic end-to-end scenario scripts driving the real async saga
(success, insufficient inventory, payment decline); and a three-tier test
suite (unit — no Docker; integration — real Postgres/NATS, direct handler
invocation for deterministic duplicate-event testing; end-to-end — the full
running system, real HTTP, real NATS delivery).

No LLM call, no paid API, no repository analysis, no AI agents, and no
failure injector were part of this milestone — only the seams (bounded
redelivery, nak/term, readiness, retry-with-backoff) a later
failure-injection milestone will drive.

## Milestone 4 — Repository Analyzer (planned)

Deterministic static analysis of a TypeScript microservice system: parsing
API routes, database schema usage, event producers/consumers, and
inter-service calls into structured facts. No LLM involvement — this is
provable, mechanical analysis. Not started.

## Milestone 5 — Architectural Knowledge Graph (planned)

A graph representation built from the analyzer's output, capturing
services, endpoints, database tables/columns, event topics, and the edges
between them. Not started.

## Milestone 6 — MCP Servers (planned)

Model Context Protocol servers exposing graph queries and analysis results
as tools/resources to AI agents, kept architecturally separate from the
Model Gateway (MCP is a tool-exposure surface, not a model provider). Not
started.

## Milestone 7 — Blast Radius Prediction (planned)

Given a proposed API, database, or event-contract change, traverse the
knowledge graph to predict which services, consumers, and data are
affected. Not started.

## Milestone 8 — Migration Plan Generation (planned)

AI-assisted generation of zero-downtime migration plans (expand/contract,
dual-write, versioned contracts) informed by the blast-radius analysis, with
Zod-validated structured output. May add Anthropic and/or Bedrock
`ModelProvider` adapters at this point if local-only Ollama generation
proves insufficient for plan quality — see `docs/architecture.md`'s Model
Gateway boundary for how they'd fit without changing this milestone's
consumers. Not started.

## Milestone 9 — Failure Injection and Migration Verification (planned)

A harness that exercises generated migration plans under distributed-system
conditions: version skew, duplicate events, delayed delivery, timeouts,
partial failures, and service restarts, verifying the plan holds up before
it's trusted. Not started.

## Milestone 10 — Production Dashboard and Polish (planned)

The full product UI — graph visualization, blast-radius reports, migration
plan review/approval, verification run results — replacing the Milestone 1
placeholder dashboard. Not started.
