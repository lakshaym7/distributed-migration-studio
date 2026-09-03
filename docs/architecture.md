# Architecture

This document describes the system as it exists after **Milestone 1: Repository
Foundation and Local Infrastructure**. It will grow with each milestone; it does
not describe unbuilt functionality.

## High-level architecture

Distributed Migration Studio is a pnpm/Turborepo monorepo with three
applications and four shared packages. In this milestone the applications
form a single thin vertical slice — a health-status flow — that proves the
plumbing (config, contracts, logging, infra connectivity, graceful shutdown)
works end to end before any real analysis or AI functionality is built on
top of it.

```mermaid
graph TB
    subgraph Applications
        web["apps/web<br/>Next.js dashboard"]
        api["apps/api<br/>Fastify service"]
        worker["apps/worker<br/>background worker"]
    end

    subgraph "Shared packages"
        shared["packages/shared-types<br/>Zod contracts"]
        config["packages/config<br/>env validation"]
        gateway["packages/model-gateway<br/>provider-neutral contracts"]
        obs["packages/observability<br/>logging + tracing seam"]
    end

    subgraph "Local infrastructure (Docker Compose)"
        pg[(PostgreSQL)]
        redis[(Redis)]
        nats[(NATS JetStream)]
        jaeger[Jaeger / OTLP viewer]
    end

    web -- "GET /api/v1/system/status" --> api
    api --> pg
    api --> redis
    api --> nats
    worker --> pg
    worker --> redis
    worker --> nats

    api -.imports.-> shared
    api -.imports.-> config
    api -.imports.-> obs
    web -.imports.-> shared
    web -.imports.-> config
    worker -.imports.-> config
    worker -.imports.-> obs

    api -. future OTLP export .-> jaeger
    worker -. future OTLP export .-> jaeger
```

`model-gateway` is drawn separately below — nothing in this milestone calls
it yet; it exists purely as a contract and a deterministic fake.

## Application responsibilities

### apps/web

A Next.js (App Router) dashboard. Server-rendered shell (product name,
description) plus a client component, `SystemStatusPanel`, that fetches
`GET /api/v1/system/status` from the API and renders each dependency's
health. It does not implement authentication, does not talk to
PostgreSQL/Redis/NATS directly, and does not contain business logic beyond
presentation — response parsing goes through the shared Zod schema, not a
locally redefined shape.

### apps/api

A Fastify service exposing:

- `GET /health/live` — process liveness only, no dependency checks.
- `GET /health/ready` — checks PostgreSQL, Redis, and NATS with a bounded
  timeout per dependency; returns `503` unless every dependency is healthy.
- `GET /api/v1/system/status` — the same checks, normalized into the shared
  `SystemStatusResponse` shape with per-dependency latency, always `200`
  (it reports status, it does not gate traffic).

Route handlers are thin. All logic — running checks, deriving overall
status, sanitizing errors — lives in `src/services/*` and
`src/dependencies/*`, both constructed via dependency injection
(`buildApp(deps)`), so tests exercise real HTTP behavior against fake
dependency checkers without a network call.

### apps/worker

A standalone Node process that connects to PostgreSQL, Redis, and NATS,
logs readiness, and shuts down gracefully on `SIGTERM`/`SIGINT`, closing all
three connections. It does not process jobs yet — that arrives once there is
something for it to do (migration verification runs, later milestones).

## Package responsibilities

### packages/shared-types

The single source of truth for API contracts shared between `apps/api` and
`apps/web` — currently `SystemStatusResponse`, `ReadinessResponse`,
`LivenessResponse`, and the `DependencyStatus` building block, all as Zod
schemas with inferred types. Neither app redefines these shapes locally.

### packages/config

The only place `process.env` is read from directly (aside from each app's
`next.config.ts` / entrypoint, which are themselves "application-specific
configuration adapters" per the boundary below). Exposes `loadApiEnv`,
`loadWorkerEnv`, and `loadWebEnv`, each a Zod schema parse that throws a
readable `ConfigValidationError` — naming every invalid or missing field —
instead of letting a bad config surface as a confusing runtime error later.

### packages/model-gateway

Provider-neutral contracts for the future Model Gateway: `ModelProvider`,
`ModelRequest`, `ModelResult`, `ModelMessage`, `ModelTool`,
`NormalizedToolCall`, `ModelCapabilities`, `ModelUsage`, and
`ModelProviderError`. Also ships `FakeModelProvider`, a deterministic,
network-free implementation for tests. See **Model Gateway boundary** below
— this milestone adds no real provider and no vendor SDK.

### packages/observability

Structured logging (`createLogger`, backed by `pino`) with a
`withCorrelation({ requestId, runId, agentId, operation })` helper for
threading correlation fields through log lines, plus a minimal
OpenTelemetry-shaped `Tracer`/`Span` interface (`createNoopTracer`) that
mirrors the real OTel API surface without depending on `@opentelemetry/*`.
See the ADR below for why.

## Dependency rules

- Applications may import workspace packages. Packages must never import
  from an application. There are no circular workspace dependencies.
- `packages/model-gateway` may not import any vendor SDK (`@anthropic-ai/*`,
  AWS Bedrock SDKs, an Ollama client, etc.) — not in this milestone, and not
  in any future one. See the boundary section below.
- Route handlers and React components hold no business logic; it lives in
  `services/`, `dependencies/`, and package code, which is what tests
  exercise directly.
- Environment variables are read only through `packages/config` or a
  documented application-specific adapter (`apps/web/next.config.ts` loading
  the shared root `.env` before Next inlines `NEXT_PUBLIC_*`). No other file
  touches `process.env` for configuration.

## Model Gateway boundary

The product will eventually support Ollama (local dev), Anthropic's API,
and Claude via Amazon Bedrock. All three must be swappable behind
`ModelProvider` without call sites caring which one is active. To keep that
true as the codebase grows:

- **No file outside a future `packages/model-gateway/src/providers/*`
  implementation may import a vendor SDK.** Agents, workflows, MCP servers,
  and application code depend on the `ModelProvider` interface only.
- This milestone implements zero real providers — only the contracts and
  `FakeModelProvider`. There is nothing to switch between yet, which is the
  point: the seam exists before the thing it will separate does.
- MCP (Model Context Protocol) servers, introduced in a later milestone, are
  a distinct integration surface — they expose tools/resources *to* a model
  client. They are not a model provider and must not be implemented inside
  `packages/model-gateway`, nor should the gateway depend on MCP.

## Why a modular backend plus workers, not microservices

The product analyzes *other people's* microservice systems — it does not
need to become an unnecessarily distributed one itself to do that. A single
Fastify API plus a single background worker, sharing one PostgreSQL
instance (logically isolated later via schemas if needed), keeps local
setup to one `docker compose up`, keeps request tracing trivial, and avoids
paying distributed-systems tax (service discovery, inter-service auth,
network partition handling) for a product that is still proving its core
analysis and planning logic. Splitting into real microservices is a
scaling decision to revisit if and when a specific component (e.g. the
graph engine) needs independent deployment or scaling — not a default.

## Architectural decision record

| Decision | Rationale |
| --- | --- |
| pnpm workspaces + Turborepo | Fast, cached, topologically-ordered builds across apps/packages with a single lockfile; standard for TS monorepos. |
| Fastify over Express/Nest for the API | Low overhead, first-class TypeScript support, plugin-based composition that fits a small, DI-friendly service. |
| Zod for both config and API contracts | One validation library for two different trust boundaries (env vars, HTTP payloads) — less to learn, and schemas double as inferred types. |
| Logging abstraction over direct `pino` usage | Keeps a swappable seam (`Logger` interface) and standardizes correlation fields (`requestId`/`runId`/`agentId`/`operation`) that later agent/workflow code will rely on. |
| OTel-shaped `Tracer`/`Span` interface without the `@opentelemetry/*` SDK | Jaeger already accepts OTLP, so the infrastructure is OTel-compatible today; adding the SDK before there is anything worth tracing (no agents, no graph engine yet) would be a large dependency for a no-op. The interface names match OTel's so a real SDK-backed adapter can be dropped in later without touching call sites. |
| `ModelProvider` contracts before any real provider | Establishes the provider-neutral boundary the product depends on for its multi-provider goal (Ollama/Anthropic/Bedrock) before there is any temptation to couple agent code to one vendor's SDK. |
| One PostgreSQL instance, one Redis, one NATS | Milestone 1 has one thin vertical slice and no evidence yet that logical services need physical database isolation; schema/database-per-concern can be introduced later without re-architecting the compose file. |
| Dependency injection for health checks (`DependencyChecker`) | `apps/api`'s tests exercise real HTTP responses (via Fastify's `inject`) against fake, instant dependency checkers — no Docker required for the unit test suite. |
