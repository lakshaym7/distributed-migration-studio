# Distributed Migration Studio

An AI-assisted developer platform that analyzes TypeScript microservice
systems, builds an architectural knowledge graph, predicts the blast radius
of API, database, and event-contract changes, generates zero-downtime
migration plans, and verifies those migrations under distributed-system
conditions — version skew, duplicate events, delayed delivery, timeouts,
partial failures, and service restarts.

Model providers (Ollama for local dev, Anthropic's API, Claude via Amazon
Bedrock) sit behind a provider-neutral Model Gateway so agent and workflow
code never depends on a specific vendor SDK.

## Current milestone status

**Milestone 2 — Provider-Independent Model Gateway and Ollama
Integration.** See [`docs/milestones.md`](docs/milestones.md) for the full
sequence and [`docs/architecture.md`](docs/architecture.md) for how the
pieces fit together.

This milestone adds, on top of Milestone 1's foundation:

- A real `ModelGateway` service (`packages/model-gateway`) — provider
  registration, capability checks, structured-output validation, correlated
  logging, sanitized typed errors, no automatic fallback to a paid
  provider.
- `OllamaProvider`, the first real `ModelProvider` implementation, talking
  to a local Ollama instance over its native HTTP API (no SDK dependency).
  Supports chat generation, streaming, tool definitions and normalized tool
  calls, structured JSON output validated against a Zod schema, a
  documented timeout/cancellation contract, and installed-model discovery.
- Model status folded into `GET /api/v1/system/status`, and a bounded,
  single-flight-guarded `POST /api/v1/model/diagnostics` endpoint — a fixed,
  harmless diagnostic request, never an arbitrary-prompt proxy.
- A "Model Diagnostics" panel in the web dashboard.
- Validated model configuration in `packages/config`
  (`MODEL_PROVIDER`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `MODEL_TIMEOUT_MS`,
  `MODEL_MAX_OUTPUT_TOKENS`).
- `pnpm model:check` / `pnpm model:smoke` / `pnpm model:test:integration`.

**No paid model API is used or required.** `MODEL_PROVIDER` defaults to
`ollama` (free, local) and only `FakeModelProvider` (network-free) and
`OllamaProvider` are implemented — nothing in this repository imports an
Anthropic or AWS SDK, and nothing makes a network call to a paid provider.

## Prerequisites

- [Node.js](https://nodejs.org/) 20 or later
- [pnpm](https://pnpm.io/) 9 or later (`corepack enable` or
  `npm install -g pnpm` if you don't have it)
- [Docker](https://www.docker.com/) with Docker Compose, for local
  infrastructure (PostgreSQL, Redis, NATS, Jaeger). Not required to read or
  typecheck the code, but required to run the API/worker against real
  dependencies or to run integration tests.
- [Ollama](https://ollama.com/) — for running the Model Gateway against a
  real local model. Not required to read, typecheck, or unit-test the code
  (unit tests use `FakeModelProvider`); required for `model:check`,
  `model:smoke`, `model:test:integration`, and for the API's
  `/api/v1/model/diagnostics` endpoint and system-status model field to
  report anything other than "unavailable".

## Installation

```bash
pnpm install
```

## Environment setup

Copy the example environment file and adjust as needed:

```bash
cp .env.example .env
```

All variables are validated at startup via `packages/config` (Zod-based) —
an invalid or missing required value fails fast with a readable error
instead of an obscure runtime crash. See `.env.example` for every variable,
its default, and what it controls.

`apps/api` and `apps/worker` load the repo-root `.env` explicitly at
startup (Node doesn't do this automatically). `apps/web` loads it in
`next.config.ts` before Next.js inlines `NEXT_PUBLIC_*` variables into the
client bundle — there is a single `.env`, not one per app.

## Starting infrastructure

```bash
pnpm infra:up      # docker compose up -d — Postgres, Redis, NATS, Jaeger
pnpm infra:down    # docker compose down
pnpm infra:logs    # tail logs from all infra containers
```

Ports are overridable via environment variables (see `.env.example`);
defaults are chosen to avoid the most common local conflicts
(`POSTGRES_PORT=5433` rather than the default 5432).

## Running Ollama

1. **Install Ollama** from [ollama.com](https://ollama.com/) (or your
   platform's package manager). Once installed, it normally runs as a
   background service and listens on `http://localhost:11434` — the
   default `OLLAMA_BASE_URL` in `.env.example`.
2. **(Optional but recommended) redirect model storage before pulling
   anything**, if your OS drive is short on space — models are several
   gigabytes each and Ollama's default storage location is under your user
   profile. Set the `OLLAMA_MODELS` **environment variable** (this is an
   Ollama setting, not one of this project's `.env` variables) to a
   directory on a drive with room, then restart Ollama so it picks up the
   new location:

   ```powershell
   # Windows (PowerShell) — pick a path on whichever drive has space; this
   # example uses D: because that's what happened to have room on the
   # machine this was developed on. Use your own drive/path.
   [Environment]::SetEnvironmentVariable("OLLAMA_MODELS", "D:\ollama-models", "User")
   ```

   ```bash
   # macOS/Linux
   export OLLAMA_MODELS=/path/with/space/ollama-models
   ```

3. **Pull the configured model**:

   ```bash
   ollama pull qwen2.5-coder:3b
   ```

4. **Verify**:

   ```bash
   ollama list                # confirms qwen2.5-coder:3b is installed
   pnpm model:check            # confirms this project can reach it
   ```

`pnpm model:check` never generates text — it only checks that Ollama is
reachable and that `OLLAMA_MODEL` is installed. This project **never pulls
a model automatically**; if the configured model isn't installed, every
command above reports that clearly instead of silently downloading one.

## Running the apps

Each app can run directly on the host (infrastructure runs in Docker, apps
do not, in this milestone):

```bash
pnpm dev           # runs every app's dev script in parallel via Turborepo
```

Or individually:

```bash
pnpm --filter @dms/api dev      # Fastify API on http://localhost:4000
pnpm --filter @dms/worker dev   # background worker (no HTTP port)
pnpm --filter @dms/web dev      # Next.js dashboard on http://localhost:3000
```

`pnpm dev` builds every workspace package once first (so `apps/*` can
resolve `@dms/*` imports), then starts all watch/dev processes.

## Running tests

```bash
pnpm test                     # unit tests only — no Docker, no Ollama, no network required
pnpm test:integration         # requires `pnpm infra:up` first (Postgres/Redis/NATS)
pnpm model:check              # requires Ollama running + OLLAMA_MODEL installed; checks only, no generation
pnpm model:smoke              # requires Ollama; makes one small structured generation request
pnpm model:test:integration   # requires Ollama; live generation, structured output, streaming, tool-call behavior
```

Unit tests use fakes (a fake `DependencyChecker`, a fake NATS/Redis/Postgres,
`FakeModelProvider`, and an injected fake `fetch` for `OllamaProvider`) and
never require Docker, Ollama, paid services, or internet access. Integration
tests are named `*.integration.test.ts`, excluded from `pnpm test`, and only
run via `pnpm test:integration` against real infrastructure.

`model:check`/`model:smoke`/`model:test:integration` are separate from
`test`/`test:integration` on purpose — they need a real, possibly slow local
model, are never Turborepo-cached, and are invoked directly via
`pnpm --filter` rather than `turbo run` so they can never be accidentally
swept into the Docker-only `pnpm test:integration`. Within
`model:test:integration`, tool-*selection* behavior (whether the small
local model actually chooses to call a tool) is reported as a separate
model-behavior evaluation, not conflated with adapter correctness — see
`packages/model-gateway/src/providers/ollama-tool-calling.evaluation.test.ts`.

## Other quality commands

```bash
pnpm build          # turbo run build — packages first, then apps
pnpm typecheck       # turbo run typecheck
pnpm lint            # eslint . --max-warnings=0
pnpm format:check    # prettier --check .
pnpm format          # prettier --write .
pnpm clean           # removes dist/.next/.turbo/node_modules build output
```

## Useful local URLs

| Service | URL |
| --- | --- |
| Web dashboard | http://localhost:3000 |
| API | http://localhost:4000 |
| API liveness | http://localhost:4000/health/live |
| API readiness | http://localhost:4000/health/ready |
| System status | http://localhost:4000/api/v1/system/status |
| Model diagnostics (`POST`) | http://localhost:4000/api/v1/model/diagnostics |
| Jaeger UI | http://localhost:16686 |
| NATS monitoring | http://localhost:8222 |
| Ollama | http://localhost:11434 |

## Troubleshooting

- **`pnpm dev` / `pnpm build` fails resolving `@dms/*` packages** — packages
  publish compiled `dist/` output consumed via `main`/`types` in their
  `package.json`. Run `pnpm build` (or let `pnpm dev`'s `^build` dependency
  do it) before starting an app in isolation with a tool that skips that
  step.
- **API reports a dependency as `unavailable` instead of `unhealthy`** —
  `unavailable` means the health check itself timed out (see
  `HEALTH_CHECK_TIMEOUT_MS`); `unhealthy` means it ran and got a real
  failure response. Check `docker compose ps` and container health first.
- **Worker exits immediately with a "failed to connect" error** — the
  worker fails fast at startup if it cannot reach PostgreSQL, Redis, or NATS
  (by design, so a broken environment is obvious immediately). Confirm
  `pnpm infra:up` succeeded and the ports in `.env` match
  `docker-compose.yml`.
- **Config errors on startup** — `ConfigValidationError` lists every invalid
  or missing environment variable by name; fix `.env` accordingly.
- **Port already in use** — every port in `docker-compose.yml` is
  overridable via an environment variable (see `.env.example`); change it
  if something else on your machine already uses the default.
- **Docker isn't installed** — you can still install dependencies, lint,
  typecheck, run unit tests, and build. Anything that needs real
  PostgreSQL/Redis/NATS (integration tests, `pnpm infra:up`, manually
  verifying the API/worker against live dependencies) is blocked until
  Docker is available.
- **System status / diagnostics report the model as `unavailable`** — run
  `pnpm model:check` for a precise reason. The two most common causes:
  Ollama isn't running (start it, or reinstall from
  [ollama.com](https://ollama.com/)), or `OLLAMA_MODEL` isn't installed
  (`ollama pull qwen2.5-coder:3b`, or whatever `OLLAMA_MODEL` is set to).
  This project never pulls a model automatically.
- **`ollama pull` fails or fills your disk** — set `OLLAMA_MODELS` to a
  directory on a drive with more room *before* pulling (see **Running
  Ollama** above), then restart Ollama.
- **`/api/v1/model/diagnostics` returns `502`** — the response body's
  `error.code` names the failure category (`timeout`, `model_not_found`,
  `provider_unavailable`, etc.); `pnpm model:check` and `pnpm model:smoke`
  give more detail than the API response does (which is deliberately
  sanitized — no raw connection errors).
- **A generation request times out** — `MODEL_TIMEOUT_MS` (default
  120000ms) is generous on purpose for a small local model on modest
  hardware, especially on a cold model load. If it's still too short,
  increase it in `.env`.
