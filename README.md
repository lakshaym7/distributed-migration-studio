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

**Milestone 1 — Repository Foundation and Local Infrastructure.** See
[`docs/milestones.md`](docs/milestones.md) for the full sequence and
[`docs/architecture.md`](docs/architecture.md) for how the pieces fit
together.

This milestone ships:

- A pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `apps/worker`,
  `packages/*`) with strict TypeScript throughout.
- A Fastify API with `/health/live`, `/health/ready`, and
  `/api/v1/system/status`.
- A background worker that connects to PostgreSQL, Redis, and NATS, and
  shuts down cleanly.
- A minimal Next.js dashboard displaying live system status.
- Zod-validated configuration (`packages/config`) and shared API contracts
  (`packages/shared-types`).
- Provider-neutral Model Gateway contracts and a deterministic
  `FakeModelProvider` (`packages/model-gateway`) — **no real LLM provider is
  implemented yet.**
- Docker Compose infrastructure: PostgreSQL, Redis, NATS (JetStream
  enabled), and Jaeger as a local OTLP-compatible trace viewer.

**No paid model API is used or required in Milestone 1.** Nothing in this
milestone makes a network call to Anthropic, AWS, OpenAI, or any other
model provider.

## Prerequisites

- [Node.js](https://nodejs.org/) 20 or later
- [pnpm](https://pnpm.io/) 9 or later (`corepack enable` or
  `npm install -g pnpm` if you don't have it)
- [Docker](https://www.docker.com/) with Docker Compose, for local
  infrastructure (PostgreSQL, Redis, NATS, Jaeger). Not required to read or
  typecheck the code, but required to run the API/worker against real
  dependencies or to run integration tests.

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
pnpm test              # unit tests only — no Docker, no network required
pnpm test:integration  # requires `pnpm infra:up` first
```

Unit tests use fakes (a fake `DependencyChecker`, a fake NATS/Redis/Postgres
never touched) and never require Docker, paid services, or internet access.
Integration tests are named `*.integration.test.ts`, excluded from `pnpm
test`, and only run via `pnpm test:integration` against real infrastructure.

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
| Jaeger UI | http://localhost:16686 |
| NATS monitoring | http://localhost:8222 |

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
