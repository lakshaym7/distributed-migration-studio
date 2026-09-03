# Architecture

This document describes the system as it exists after **Milestone 2: Provider-
Independent Model Gateway and Ollama Integration**. It will grow with each
milestone; it does not describe unbuilt functionality.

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
threading correlation fields through log lines, plus a minimal
OpenTelemetry-shaped `Tracer`/`Span` interface (`createNoopTracer`) that
mirrors the real OTel API surface without depending on `@opentelemetry/*`.
See the ADR below for why.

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
