# Milestones

Status reflects what has actually been built and verified, not what is
planned. A milestone is only marked complete once its verification steps
have run successfully.

## Milestone 1 — Repository Foundation and Local Infrastructure

**Status: complete for everything verifiable without Docker; blocked on
Docker-dependent verification (see below) because this development machine
has no Docker installation.** Install, build, typecheck, lint, format,
and the full unit test suite all pass. The API, worker, and web dashboard
were each started and manually verified — including the full
web-to-API vertical flow over real HTTP with CORS — with real
PostgreSQL/Redis/NATS connections substituted by their absence (verifying
graceful degradation, since that's the only reachable state here). What
remains unverified: container health under Docker Compose, and the
integration test suite that requires it. See the delivery report for the
exact commands run and their results.

Scope: pnpm/Turborepo monorepo, strict TypeScript, Fastify API with
liveness/readiness/system-status endpoints, a background worker that
connects to and gracefully disconnects from PostgreSQL/Redis/NATS, a
minimal Next.js dashboard rendering system status, Zod-validated
configuration, provider-neutral Model Gateway contracts plus a deterministic
`FakeModelProvider`, structured logging, Docker Compose infrastructure
(PostgreSQL, Redis, NATS JetStream, Jaeger), and unit/integration test
scaffolding. No real LLM calls, no authentication, no graph database, no
agent framework.

## Milestone 2 — Demo Microservice System (planned)

A small set of intentionally realistic TypeScript microservices (e.g.
orders, inventory, notifications) with their own APIs, database schemas,
and event contracts — the fixture system that later milestones analyze,
graph, and migrate. Not started.

## Milestone 3 — Repository Analyzer (planned)

Deterministic static analysis of a TypeScript microservice system: parsing
API routes, database schema usage, event producers/consumers, and
inter-service calls into structured facts. No LLM involvement — this is
provable, mechanical analysis. Not started.

## Milestone 4 — Architectural Knowledge Graph (planned)

A graph representation built from the analyzer's output, capturing
services, endpoints, database tables/columns, event topics, and the edges
between them. Not started.

## Milestone 5 — Model Gateway: Real Providers (planned)

Real `ModelProvider` implementations behind the Milestone 1 contracts:
Ollama for local development, Anthropic's API, and Claude via Amazon
Bedrock, selected by explicit configuration — never a silent fallback from
a free local model to a paid one. Not started.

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
Zod-validated structured output. Not started.

## Milestone 9 — Failure Injection and Migration Verification (planned)

A harness that exercises generated migration plans under distributed-system
conditions: version skew, duplicate events, delayed delivery, timeouts,
partial failures, and service restarts, verifying the plan holds up before
it's trusted. Not started.

## Milestone 10 — Production Dashboard and Polish (planned)

The full product UI — graph visualization, blast-radius reports, migration
plan review/approval, verification run results — replacing the Milestone 1
placeholder dashboard. Not started.
