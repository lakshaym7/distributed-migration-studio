# Architecture

This document describes the system as it exists after **Milestone 3:
Realistic Distributed E-Commerce Demonstration System**. It will grow with
each milestone; it does not describe unbuilt functionality.

This document covers the *platform* (`apps/`, `packages/`) built in
Milestones 1-2. Milestone 3 added a separate fixture system,
`demo-system/`, documented in its own
[`demo-system/README.md`](../demo-system/README.md) — service
responsibilities, data ownership, event contracts, the order saga, the
outbox/inbox patterns, and tracing all live there rather than being
duplicated here. This document's **Demo system boundary** section (below)
covers only how `demo-system/` relates to the platform: what it depends on,
what depends on it, and why it is architecturally separate.

## High-level architecture

Distributed Migration Studio is a pnpm/Turborepo monorepo with three
applications and four shared packages. Milestone 1 built a thin
health-status vertical slice; Milestone 2 adds the first real AI
integration on top of it — a provider-neutral Model Gateway with a working
Ollama adapter, wired into the API as a system-status field and a bounded
diagnostics endpoint. No paid provider is implemented or called.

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
        gateway["packages/model-gateway<br/>ModelGateway + providers"]
        obs["packages/observability<br/>logging + tracing seam"]
    end

    subgraph "packages/model-gateway internals"
        fake["FakeModelProvider"]
        ollama["OllamaProvider"]
    end

    subgraph "Local infrastructure (Docker Compose)"
        pg[(PostgreSQL)]
        redis[(Redis)]
        nats[(NATS JetStream)]
        jaeger[Jaeger / OTLP viewer]
    end

    ollamaSvc[("Ollama<br/>localhost:11434<br/>(not in Docker)")]

    web -- "GET /api/v1/system/status" --> api
    web -- "POST /api/v1/model/diagnostics" --> api
    api --> pg
    api --> redis
    api --> nats
    api -- "generate() / generateStream()" --> gateway
    worker --> pg
    worker --> redis
    worker --> nats

    gateway --> fake
    gateway --> ollama
    ollama -- "native HTTP API" --> ollamaSvc

    api -.imports.-> shared
    api -.imports.-> config
    api -.imports.-> obs
    api -.imports.-> gateway
    web -.imports.-> shared
    web -.imports.-> config
    worker -.imports.-> config
    worker -.imports.-> obs

    api -. future OTLP export .-> jaeger
    worker -. future OTLP export .-> jaeger
```

Ollama runs directly on the host (installed separately, not a Docker
Compose service — see **Running Ollama** in the README) and is reached only
through `OllamaProvider`'s fixed, config-supplied base URL.

## Application responsibilities

### apps/web

A Next.js (App Router) dashboard. Server-rendered shell (product name,
description) plus two self-contained client components:

- `SystemStatusPanel` — fetches `GET /api/v1/system/status` and renders
  each infrastructure dependency's health.
- `ModelDiagnosticsPanel` — reads the same response's `model` field
  (configured provider/model, Ollama reachability, whether the model is
  installed) and offers a "Run diagnostic" button that `POST`s
  `/api/v1/model/diagnostics`, showing the last outcome and latency.

Neither component talks to PostgreSQL/Redis/NATS/Ollama directly, and
neither contains business logic beyond presentation — response parsing goes
through the shared Zod schemas, not a locally redefined shape. The frontend
cannot supply a prompt, model name, base URL, tools, or provider options to
the diagnostics endpoint; the button triggers a fixed, server-defined
request.

### apps/api

A Fastify service exposing:

- `GET /health/live` — process liveness only, no dependency checks.
- `GET /health/ready` — checks PostgreSQL, Redis, and NATS with a bounded
  timeout per dependency; returns `503` unless every dependency is healthy.
- `GET /api/v1/system/status` — the same checks, normalized into the shared
  `SystemStatusResponse` shape with per-dependency latency, always `200`
  (it reports status, it does not gate traffic), plus a `model` field
  reporting the configured model provider's reachability and whether the
  configured model is installed.
- `POST /api/v1/model/diagnostics` — runs one fixed, harmless structured
  generation request through the configured provider and returns a
  sanitized pass/fail result. The request body is never read: prompt,
  model, schema, and options are all server-defined, not client-supplied —
  this is a local-development diagnostic, not an arbitrary-prompt proxy.
  Single-flight guarded (`SingleFlightGuard`) so repeated clicks share one
  in-flight generation instead of launching many.

Route handlers are thin. All logic — running checks, deriving overall
status, sanitizing errors — lives in `src/services/*` and
`src/dependencies/*`, both constructed via dependency injection
(`buildApp(deps)`), so tests exercise real HTTP behavior against fake
dependency checkers and a fake `ModelProvider` without a network call.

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
`next.config.mjs` / entrypoint, which are themselves "application-specific
configuration adapters" per the boundary below). Exposes `loadApiEnv`,
`loadWorkerEnv`, `loadWebEnv`, and `loadModelEnv` (a narrower loader for the
model-gateway CLI scripts, which need `MODEL_*`/`OLLAMA_*` values but not
Postgres/Redis/NATS credentials) — each a Zod schema parse that throws a
readable `ConfigValidationError` — naming every invalid or missing field —
instead of letting a bad config surface as a confusing runtime error later.
`modelEnvSchema`'s provider name is a closed enum (`'fake' | 'ollama'`
today) — `anthropic`/`bedrock` are added to it only once those adapters
actually exist, so pointing `MODEL_PROVIDER` at an unimplemented provider
fails validation immediately instead of failing later at gateway
construction.

### packages/model-gateway

Provider-neutral contracts and their first real implementation:

- **Contracts** (`types.ts`): `ModelProvider`, `ModelRequest`,
  `ModelResult`, `ModelMessage`, `ModelTool`, `NormalizedToolCall`,
  `ModelCapabilities`, `ModelUsage`, `ModelStreamEvent`,
  `ProviderAvailability`, and `ModelProviderError`.
- **`ModelGateway`** (`gateway.ts`): the single entry point application
  code uses — registers providers by id, resolves the configured one,
  checks requested capabilities before calling it, validates structured
  output against a caller-supplied Zod schema, logs correlated metadata,
  and normalizes every failure into a `ModelProviderError`. Framework-free:
  no Fastify, no React, no MCP, no agent-specific prompts.
  `packages/config` decides the *default* provider (`MODEL_PROVIDER`); the
  Gateway never falls back to a different one on its own.
- **`FakeModelProvider`**: deterministic, network-free — used in tests and
  as an always-registered secondary provider (harmless, since it's free,
  not a paid-provider fallback).
- **`OllamaProvider`** (`providers/ollama-provider.ts`): talks to a local
  Ollama instance's native HTTP API via `fetch` — no Ollama SDK dependency.
  See **Ollama adapter** below.

See **Model Gateway boundary** below for the provider-neutral contract this
package exists to protect.

### packages/observability

Structured logging (`createLogger`, backed by `pino`) with a
`withCorrelation({ requestId, runId, agentId, operation })` helper for
threading correlation fields through log lines, plus tracing:

- **`createNoopTracer()`** — the original minimal `Tracer`/`Span` interface
  from Milestone 1, still used wherever a real trace isn't wired up.
- **`startTracing({ serviceName, otlpEndpoint })`** (Milestone 3) —
  constructs and starts a real `@opentelemetry/sdk-node` `NodeSDK`,
  exporting via OTLP/HTTP to Jaeger, with HTTP, **undici** (Node's global
  `fetch()` runs on undici, not core `http` — `HttpInstrumentation` alone
  never sees a `fetch()` call), PostgreSQL, and Fastify auto-instrumentation.
  Must be imported and run before anything else in a process (see each demo
  service's `src/instrumentation.ts`), so patched modules are patched before
  first use.
- **`createOtelTracer(name)`** — a real, OTel-API-backed implementation of
  the same `Tracer`/`Span` interface `createNoopTracer()` implements, so
  call sites written against the interface get real spans without changing
  a line when `startTracing()` is wired up (`demo-system/` uses this;
  `apps/api`/`apps/worker` still use `createNoopTracer()` — see the ADR
  below for why the interface predates the real SDK).
- **`currentTraceparent()` / `contextFromTraceparent(traceparent)`** — W3C
  trace-context propagation via an explicit `new W3CTraceContextPropagator()`
  instance (not the OTel API's global propagator), so propagation works
  correctly in a pure unit test that never calls `startTracing()`. Used to
  carry trace context over a channel OTel's HTTP instrumentation doesn't
  reach — NATS event envelopes (`demo-system/shared/src/envelope.ts`'s
  `traceparent` field).

See the ADR below for why the `Tracer`/`Span` interface predates a real
OTel SDK dependency, and why it turned out to be the right call once
Milestone 3 needed one.

## Ollama adapter

`OllamaProvider` implements `ModelProvider` against Ollama's native REST API
(`/api/chat`, `/api/version`, `/api/tags`) using the platform `fetch` — no
SDK, no extra HTTP client dependency. Design choices worth recording:

- **`generate()` uses Ollama's non-streaming mode (`stream: false`)** rather
  than internally consuming `generateStream()` and reassembling it. Ollama
  supports non-streaming natively, so this is simpler and avoids a whole
  class of stream-reassembly bugs for the common case.
- **`generateStream()` never throws for an expected failure.** Timeout,
  cancellation, a transport error, or malformed NDJSON all become a
  terminal `{ type: 'error' }` event, so a consumer can `for await` without
  wrapping it in try/catch. It may still throw for a genuine programming
  error.
- **NDJSON parsing is its own class** (`NdjsonParser`), independently unit
  tested for chunks split mid-line, multiple records in one chunk, and
  malformed lines — network chunk boundaries never align with NDJSON record
  boundaries, and this is the one place that buffering logic lives.
- **`checkAvailability()` uses its own short timeout**
  (`availabilityTimeoutMs`, default 3s), deliberately decoupled from
  `timeoutMs` (default 120s, sized for generation on a small local model).
  A system-status check must not hang for two minutes waiting on a dead
  Ollama process.
- **The base URL is never a request field.** `OllamaProviderConfig.baseUrl`
  comes only from validated `packages/config` output
  (`OLLAMA_BASE_URL`), constructed once at application startup. No route,
  no `ModelRequest`, and no provider option can change which host a request
  goes to — this is the SSRF boundary.

### Provider-specific options

`ModelRequest.providerOptions?: Readonly<Record<string, unknown>>` is an
escape hatch for parameters that only make sense for one provider (Ollama's
`top_p`, `top_k`, `num_ctx`, `repeat_penalty`, etc.) without adding
vendor-specific fields to the shared contract. `OllamaProvider` validates
an explicit allowlist (`ALLOWED_OLLAMA_OPTIONS` in `ollama-provider.ts`)
and rejects anything else with a typed `unsupported_option` error that
names the rejected *key* only — an option's value is never logged or
included in an error message, since it could be something the caller
considers sensitive.

**Portability warning:** a request that relies on `providerOptions` to
behave correctly is not portable across providers by construction. A
request tuned with `num_ctx` for Ollama will be silently dropped or
rejected by a future Anthropic/Bedrock adapter unless that adapter chooses
to interpret the same key, which it is under no obligation to do. Prefer
`temperature` and `maxOutputTokens` — both first-class, portable fields —
whenever they're sufficient.

### Streaming contract

`ModelStreamEvent` is a provider-neutral discriminated union: `start`,
`text-delta`, `tool-call-delta`, `tool-call`, `usage`, `finish`, `error`.
`ModelProvider.generateStream(request): AsyncIterable<ModelStreamEvent>` is
part of the core interface — both `FakeModelProvider` and `OllamaProvider`
implement it. A provider that cannot incrementally stream tool-call
arguments (Ollama cannot — see below) simply never emits
`tool-call-delta` and instead emits one whole `tool-call` event once the
call is complete; consumers must not assume one always precedes the other.

### Timeout and cancellation contract

Documented once on `ModelProvider` in `types.ts`, implemented once in
`timeout.ts` (`combineAbort`), and used identically by both providers:

- The **provider** (not the caller, not the Gateway) is responsible for
  enforcing `request.timeoutMs`.
- The caller may additionally pass `request.signal`. The provider combines
  both — whichever fires first, the caller's abort or the internal
  timeout, cancels the request.
- The two are distinguishable: cancellation produces code `'cancelled'`;
  a timeout produces code `'timeout'`.
- An already-aborted `request.signal` fails immediately with `'cancelled'`
  and makes no network request.
- Every timer and abort listener a provider registers is cleaned up before
  `generate()`/`generateStream()` settles, success or failure.

### Structured-output guarantees

`ResponseFormat` (`{ type: 'json_schema', schema: Record<string,unknown> }`)
carries a plain JSON Schema — the wire format every provider understands,
converted from a Zod schema via `toJsonSchema()`
(`zod-to-json-schema`) by the caller. Two layers of validation exist:

1. **Provider layer**: `OllamaProvider` passes the JSON Schema to Ollama's
   `format` field, asking the model itself to produce matching JSON. It
   does not deeply validate the result — only that the HTTP response
   itself is well-formed.
2. **Gateway layer**: when `ModelGateway.generate()` is called with a
   `responseSchema` (a Zod schema, not JSON Schema — this is the one place
   a Zod instance crosses the boundary, since only the Gateway, not the
   wire-level provider, needs to produce a typed result), it parses the
   response content as JSON and validates it against that schema, throwing
   a typed `invalid_response` (not valid JSON) or `schema_validation_failed`
   (valid JSON, wrong shape) error rather than ever silently returning
   invalid or unstructured text as if it were the requested shape.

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

The product supports Ollama (local dev, implemented this milestone),
Anthropic's API, and Claude via Amazon Bedrock (both still unimplemented).
All three must be swappable behind `ModelProvider` without call sites
caring which one is active. To keep that true as the codebase grows:

- **No file outside `packages/model-gateway/src/providers/*` may import a
  vendor SDK.** Agents, workflows, MCP servers, and application code depend
  on the `ModelProvider`/`ModelGateway` interfaces only —
  `packages/model-gateway/src/providers/ollama-provider.ts` imports nothing
  but the platform `fetch`, and even that stays inside this one file.
- **How the two remaining providers will fit, without being built yet:**
  each becomes one new file — `providers/anthropic-provider.ts`,
  `providers/bedrock-provider.ts` — implementing the same `ModelProvider`
  interface `OllamaProvider` already does (`generate`, `generateStream`,
  `capabilities`, optionally `checkAvailability`), registered with
  `ModelGateway` alongside the existing providers, and selected via
  `MODEL_PROVIDER` once `modelProviderNameSchema` in `packages/config`
  grows to include `'anthropic'`/`'bedrock'`. No change to `ModelGateway`,
  `apps/api`, or `apps/web` is anticipated — they already depend on the
  interface, not on `OllamaProvider` specifically. The Anthropic SDK and an
  AWS Bedrock SDK are added only when those files are written, and only as
  dependencies of `packages/model-gateway` — never of an app.
- MCP (Model Context Protocol) servers, introduced in a later milestone, are
  a distinct integration surface — they expose tools/resources *to* a model
  client. They are not a model provider and must not be implemented inside
  `packages/model-gateway`, nor should the gateway depend on MCP.
- **Milestone 2 makes no paid API call.** `FakeModelProvider` and
  `OllamaProvider` are the only two providers implemented and registered;
  Ollama runs locally at no cost. Nothing in this repository imports
  `@anthropic-ai/*` or an AWS SDK.

## Demo system boundary

`demo-system/` (Milestone 3) is architecturally separate from the platform
described everywhere else in this document — it is the *fixture* later
milestones analyze and migrate, not a component of the product. The
boundary is deliberately narrow and one-directional:

- **What `demo-system/` depends on**: only `packages/config` (env
  validation) and `packages/observability` (logging + real tracing) — both
  generic infrastructure, never product logic. It does not import
  `packages/model-gateway`, `packages/shared-types`, or any `apps/*` code,
  and never will; the demo system has no AI/model concerns of its own.
- **What depends on `demo-system/`**: nothing in `apps/` or `packages/`.
  Nothing in the platform imports a demo service or `@demo/shared`. The
  dependency arrow points one way.
- **Its own package scope, `@demo/*`, is deliberate** — distinct from the
  platform's `@dms/*` scope, signaling "this is the target system being
  analyzed," not "this is the platform." `demo-system/shared` (`@demo/shared`)
  is this system's own home for generic distributed-systems plumbing
  (event envelope, transactional outbox, idempotent-consumer inbox,
  JetStream helpers) it needs across all 5 services — never business logic,
  which stays in each service's own `src/domain/`.
- **Infrastructure is shared, data is not.** All 5 demo services connect to
  the same Postgres/NATS/Jaeger containers Milestone 1 already runs (one
  more container each would burn resources this project explicitly budgets
  against — see `demo-system/README.md`'s **Known limitations**), but each
  service gets its own database and least-privilege role inside that one
  Postgres instance, and its own NATS durable consumer — there is no shared
  mutable state between services beyond the message bus itself.
- **Why this matters for later milestones**: the repository analyzer
  (Milestone 4) needs a realistic multi-service target with real API
  routes, a real database-per-service story, and real event contracts to
  parse — building it as a genuinely separate system (own package scope,
  own dependency graph, no shortcuts back into the platform) is what makes
  it a valid analysis target rather than a toy that happens to share code
  with the tool analyzing it.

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
| `OllamaProvider` uses native `fetch`, not an Ollama SDK | Ollama's REST API is small and stable; a hand-rolled adapter keeps `packages/model-gateway` free of an extra dependency and makes the timeout/cancellation/streaming contract fully under this codebase's control rather than an SDK's. |
| `generate()` calls Ollama non-streaming rather than reassembling `generateStream()` | Simpler and more reliable for the common case — no risk of a partial-chunk bug affecting the non-streaming path. Streaming is implemented separately, directly against Ollama's NDJSON stream. |
| Structured-output validation split across two layers (provider parses/passes through; Gateway validates against a Zod schema) | Keeps providers JSON-Schema-only (wire-format, library-agnostic) while only the Gateway — which is where application code already hands over a Zod schema — does the deeper, typed validation. Avoids making every provider implementation aware of Zod. |
| `providerOptions` as an untyped `Record<string, unknown>` on the shared `ModelRequest`, validated per-provider via an explicit allowlist | Lets Ollama-specific tuning (`num_ctx`, `top_k`, ...) exist without adding vendor-specific fields to the provider-neutral contract. The tradeoff (code relying on it isn't portable across providers) is documented on the field itself and in this doc, not hidden. |
| Separate `availabilityTimeoutMs` (default 3s) from generation `timeoutMs` (default 120s) on `OllamaProviderConfig` | A system-status check must return quickly even though a real generation on a small local model is legitimately allowed to take up to two minutes. Reusing one timeout for both would make one of the two cases wrong. |
| `/api/v1/model/diagnostics` accepts no client-supplied prompt/model/options, and is single-flight guarded | This is a local-development diagnostic, not a production inference endpoint or an arbitrary-prompt proxy. Restricting it to one fixed, server-defined request removes an entire class of misuse, and the single-flight guard stops a double-click from launching redundant local generations. |
| `model:check`/`model:smoke`/`model:test:integration` invoked via `pnpm --filter`, not `turbo run` | These need to hit a real, possibly slow local model and must never be Turborepo-cached or accidentally swept into the Docker-only `pnpm test:integration`. Bypassing Turbo for these three commands is simpler than teaching the cache to never cache them. |
| `demo-system/` is a separate `@demo/*`-scoped system depending only on `packages/config`/`packages/observability`, with nothing in the platform depending back on it | Milestone 3's fixture system must be a genuinely independent analysis target for later milestones, not a component coupled into the product's own dependency graph. See **Demo system boundary** above. |
| Database-per-service (own database + own least-privilege role), all inside the one Postgres container Milestone 1 already runs, rather than 5 separate Postgres containers | Gives each demo service real data isolation (no cross-service FKs, no shared tables) without paying for 5 more containers on a resource-constrained laptop. The isolation is by database/role, not by physical hardware — the tradeoff is documented, not hidden. |
| Transactional outbox + idempotent-consumer inbox, not a distributed transaction between Postgres and NATS | There is no real two-phase-commit available across those two systems. Accepting and documenting at-least-once delivery (outbox) paired with idempotent consumption (inbox) is the standard, honest way to get reliable delivery without a false exactly-once claim. |
| Both order-service consumers (`inventory-outcome-consumer.ts`, `payment-outcome-consumer.ts`) share one `applyOrderTransition` helper that locks the order row and treats an illegal transition as a safe no-op | The order state machine (`transition()`) is pure and has no knowledge of persistence; centralizing the lock-then-transition-then-outbox sequence in one place means both consumers get identical illegal-transition-is-a-no-op safety (critical for duplicate/out-of-order delivery) instead of two hand-written copies that could drift. |
| `notification-service` runs two subject-filtered consumers (`demo.orders.confirmed`, `demo.orders.failed`) rather than one broad `demo.orders.>` consumer with an in-handler event-type guard | Filtering at the JetStream subscription level means an irrelevant `OrderCreated` event never reaches the service at all — no wasted inbox row, no wasted handler invocation — instead of filtering it out after paying the cost of receiving it. |
| Deterministic failure triggers (`SKU-LOW` for insufficient stock, `SKU-DECLINE` for a payment decline) instead of random/simulated failure rates | Milestone 3 explicitly requires reproducible tests and scenario runs. A random decline rate would make "did the payment-failure path work" a flaky question instead of a deterministic one. |
| Integration tests call a consumer's `handle()` function directly (inside a manually-managed transaction) instead of publishing a real NATS message and waiting | JetStream's own publish-side dedup window would otherwise mask exactly what these tests exist to prove — that a service's own inbox table rejects a repeated `eventId`. The real NATS path is exercised instead by the end-to-end suite, which drives the running services purely over HTTP. |
| `ajv-formats` loaded via `createRequire(import.meta.url)` instead of a static `import` | Same class of CJS/ESM interop gap as `ioredis` (Milestone 1) and `@fastify/otel`/`ajv` (Milestone 3, fixed with a named import instead): the package's compiled `.d.ts` uses ESM `export default` syntax while the runtime is CJS-only with a single `module.exports = fn` export, which every attempted `import` form resolved incorrectly. A genuine CJS `require` at runtime sidesteps TypeScript's confused type resolution entirely and matches what the package actually is. |
| The Docker Compose `demo` profile is additive (`profiles: ['demo']` on all 5 service containers), not a separate compose file | `pnpm infra:up` (no profile) must keep starting exactly Milestone 1's core infrastructure, unchanged, for anyone not working on the demo system. `pnpm demo:infra:up` opts in to both by passing `--profile demo`, without duplicating the postgres/redis/nats/jaeger service definitions in a second file. |
