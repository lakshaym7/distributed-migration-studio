# Instructions for Claude Code sessions

This file carries durable rules for working in this repository across
sessions. Read it before making changes.

## Scope discipline

- Work on only the milestone you were asked to work on. Check
  `docs/milestones.md` for what's in scope and what's explicitly deferred.
  Do not start a future milestone's components (demo microservices,
  repository analyzer, MCP servers, AI agents, graph engine, failure
  injector) as a side effect of the current one.
- Inspect the repository before editing. Run the equivalent of `git status`
  and look at what already exists before creating or overwriting files.
- Preserve existing files and in-progress user changes. If something looks
  unfamiliar or uncommitted, investigate before deleting or overwriting it.
- Do not create a Git commit unless explicitly asked to.

## Provider independence

- `packages/model-gateway` defines provider-neutral contracts
  (`ModelProvider`, `ModelRequest`, `ModelResult`, `ModelStreamEvent`,
  etc.) plus `ModelGateway`, the one entry point application code should
  call. No file outside `packages/model-gateway/src/providers/*` may import
  a vendor SDK (`@anthropic-ai/*`, an AWS Bedrock SDK, an Ollama client) —
  `OllamaProvider` talks to Ollama over plain `fetch`, not an SDK, and stays
  the one file that knows Ollama's wire format. Agents, workflows, MCP
  servers, and application code depend on `ModelProvider`/`ModelGateway`
  only — never on a concrete provider.
- Adding Anthropic or Bedrock support later means adding
  `providers/anthropic-provider.ts` / `providers/bedrock-provider.ts`
  implementing the same `ModelProvider` interface `OllamaProvider` already
  does, registering it with `ModelGateway`, and extending
  `modelProviderNameSchema` in `packages/config`. It should not require
  touching `apps/api`, `apps/web`, or `ModelGateway` itself — if it does,
  something leaked a provider-specific assumption into a provider-neutral
  layer.
- Keep MCP (Model Context Protocol) servers architecturally separate from
  the Model Gateway. MCP exposes tools/resources *to* a model client; it is
  not a model provider and must not live inside or depend on
  `packages/model-gateway`.
- Never silently switch from a free local model (Ollama) to a paid provider
  (Anthropic API, Bedrock). Provider selection is explicit configuration
  (`MODEL_PROVIDER`), never an automatic fallback a user didn't ask for.
  `modelProviderNameSchema` only lists providers that are actually
  implemented — do not add `'anthropic'`/`'bedrock'` to it before the
  corresponding provider file exists.
- `packages/model-gateway` never contains a route, an arbitrary-prompt API,
  or agent-specific prompts. The one API surface that triggers a real
  generation (`POST /api/v1/model/diagnostics`) accepts no client-supplied
  prompt, model, base URL, tools, or provider options — every parameter is
  server-defined. Do not loosen that into a general-purpose inference proxy.
- The Ollama base URL always comes from validated `packages/config` output
  (`OLLAMA_BASE_URL`), never from a request field — that's the SSRF
  boundary for this provider. Keep it that way for future HTTP-based
  providers too.

## Demo system (`demo-system/`)

- `demo-system/` is a fixture — a realistic distributed e-commerce system
  that later milestones (analyzer, graph, blast radius, migration planning,
  failure injection) will analyze and migrate. It is not part of the
  product itself. See `demo-system/README.md` for full details.
- Each service owns its own PostgreSQL database and least-privilege role.
  No cross-service foreign keys, no service reading another service's
  tables. Cross-service references (`customerId`, `orderId`) are plain
  columns validated at the application layer, never enforced by the
  database.
- `demo-system/shared` (`@demo/shared`) holds only generic distributed-
  systems infrastructure (event envelope, outbox, inbox, JetStream
  helpers, HTTP client, retry, health) — never domain/business logic.
  Domain logic lives in each service's own `src/domain/`.
- Every event crosses the common envelope
  (`demo-system/shared/src/envelope.ts`) and is validated against its
  versioned JSON Schema (`demo-system/contracts/events/`) on both publish
  and consume. A malformed event is rejected (`term()`'d) and logged —
  never allowed to crash a consumer loop.
- Business-row writes and their outbox row must be inserted in the same
  Postgres transaction (`insertOutboxEvent`, same `client`). Never publish
  to NATS directly from a route handler or event consumer — always through
  the outbox.
- Consumers must go through `startConsumerLoop`/`withIdempotentConsumption`
  (the inbox pattern) — never ack a message before the local transaction
  that recorded it as processed has committed.
- This system is at-least-once, not exactly-once, by design — do not "fix"
  duplicate delivery by trying to make publish+ack atomic across Postgres
  and NATS. Fix it by keeping consumers idempotent.
- `customerId` (not `accountId`) is used deliberately throughout the demo
  system — this is intentional scaffolding for a future migration
  milestone, not a naming mistake to "clean up".
- No chaos/failure-injection code belongs in this milestone's scope — only
  the seams (bounded redelivery, nak/term, readiness, retry-with-backoff)
  a later milestone will drive.

## Analysis and generation

- Use deterministic analysis (static parsing, graph traversal, rule-based
  checks) for anything that is a provable fact about the code — API routes,
  schema usage, event contracts, call graphs. Reserve LLM calls for
  genuinely semantic or generative work (summarization, plan narration,
  ambiguous classification) where a deterministic answer isn't possible.
- Validate all model output with Zod before it is trusted or persisted.
  Never assume an LLM response matches the expected shape.

## Verification before claiming completion

- Run the relevant verification (typecheck, lint, tests, build, and — when
  available — actually starting the affected process) before reporting a
  task as complete.
- Never claim a command passed unless you actually executed it and saw it
  succeed. If a check is blocked (e.g. Docker isn't installed), say so
  explicitly rather than describing it as passing.

## Conventions established in this repo

- `process.env` is read only through `packages/config` (Zod-validated) or a
  documented application-specific adapter — never scattered through app
  code. See `docs/architecture.md` for the exact boundary.
- Workspace packages never import from applications. There are no circular
  workspace dependencies.
- Route handlers and React components stay thin; business logic lives in
  `services/`/`dependencies/` modules that are unit-testable without a
  network call, using dependency injection (see `apps/api/src/app.ts`).
- HTTP responses never include raw error messages, stack traces, or
  connection strings. Log full detail through `packages/observability`;
  return sanitized, stable error shapes to clients.
