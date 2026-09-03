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

## Milestone 3 — Demo Microservice System (planned)

A small set of intentionally realistic TypeScript microservices (e.g.
orders, inventory, notifications) with their own APIs, database schemas,
and event contracts — the fixture system that later milestones analyze,
graph, and migrate. Not started.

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
