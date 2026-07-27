# network-observer

A lightweight observability/monitoring service — the kind of backend other services
import a small SDK to send metrics and logs to. It stores that data efficiently as time
series, serves a live-updating dashboard over WebSockets, and evaluates an alerting
rules engine (e.g. *"notify if error rate > 5% over 5 minutes"*).

Built as a systems-design portfolio project: the interesting part isn't ingesting data,
it's ingesting a **lot** of it cheaply while still answering "last 5 minutes at full
resolution" and "last 90 days at hourly resolution" from the same system. Everything
below is built around that tension.

## Contents

- [Why this project exists](#why-this-project-exists)
- [Architecture](#architecture)
- [The core design tension: storage & rollups](#the-core-design-tension-storage--rollups)
- [Packages](#packages)
- [Tech stack](#tech-stack)
- [Running it locally](#running-it-locally)
- [Trying it out](#trying-it-out)
- [Testing](#testing)
- [Design decisions worth asking about](#design-decisions-worth-asking-about)
- [Known gaps / what's next](#known-gaps--whats-next)
- [Publishing the SDK](#publishing-the-sdk)

## Why this project exists

For a real company you'd reach for Prometheus + Grafana, or Datadog, rather than build
this from scratch. This project exists to demonstrate the underlying systems-design
thinking those tools solve for you — tiered retention, write-heavy ingestion under load,
alert state machines that don't spam — in code that can actually be read end to end.

## Architecture

```mermaid
flowchart LR
    subgraph Host App
        SDK["Observability SDK<br/>(batches, bounded queue)"]
    end

    SDK -- "POST /ingest<br/>(API key)" --> Ingest["Ingestion endpoint<br/>(validate + rate limit)"]
    Ingest -- "enqueue" --> Queue["BullMQ / Redis"]
    Queue -- "consume" --> Writer["Writer worker"]
    Writer -- "batch insert" --> DB[("TimescaleDB<br/>raw hypertable")]
    Writer -- "publish point" --> PubSub["Redis pub/sub<br/>(per metric)"]

    DB -- "continuous aggregates" --> Rollup1m[("1-min rollup")]
    Rollup1m -- "continuous aggregate" --> Rollup1h[("1-hour rollup")]

    PubSub --> WS["WebSocket server<br/>(throttled per metric)"]
    Client["Dashboard client"] -- "subscribe(metric)" --> WS
    WS -- "≤1 push/sec/metric" --> Client
    Client -- "GET /metrics/:name?range=" --> Query["Query API<br/>(tier router)"]
    Query --> DB
    Query --> Rollup1m
    Query --> Rollup1h

    Alerting["Alerting engine<br/>(10s tick, state machine)"] --> DB
    Alerting -- "notify on transition only" --> Webhook["Notification channel"]
```

**Data flow, in words:** an app calls `client.track(...)`, the SDK batches it in memory
and flushes to `/ingest` on a timer or size threshold. The endpoint validates the API key
and payload shape, then pushes onto a Redis-backed queue rather than writing straight to
Postgres — a writer worker consumes that queue at whatever rate the database can sustain
and batch-inserts into a TimescaleDB hypertable. Every written point is also published on
a per-metric Redis channel, which the WebSocket layer relays (throttled to ≤1 push/sec
per metric) to any dashboard client currently subscribed to that metric. Meanwhile,
TimescaleDB's continuous aggregates roll raw data up into 1-minute and 1-hour tiers in
the background, and an alerting engine polls active rules every 10 seconds, walking a
state machine that only fires a notification on an actual state transition.

## The core design tension: storage & rollups

Keeping every raw point forever doesn't scale; throwing away detail too aggressively
makes the dashboard useless for debugging. The answer is a tiered retention strategy —
the same pattern Prometheus, InfluxDB, and Datadog all use internally:

| Tier | Resolution | Retention | Powers |
| --- | --- | --- | --- |
| Raw | every point | 48 hours | live dashboard, precise recent debugging |
| 1-minute rollup | min/max/avg/sum/count per minute | ~30 days | mid-range charts |
| 1-hour rollup | same aggregates, per hour | up to 1 year | long-range trend charts |

The query layer (`packages/server/src/query/tierRouter.ts`) picks a tier by comparing
the requested range against each tier's retention window, reading the coarsest tier that
still fully covers the range. TimescaleDB's hypertables, continuous aggregates, and
native retention policies (`packages/server/src/db/schema.sql`) get most of this "for
free" — no hand-written scheduled aggregation job, no manual pruning cron.

## Packages

| Package | What it is |
| --- | --- |
| [`packages/sdk`](packages/sdk) | `@prath/observability-sdk` — the ingestion client apps import. Published to npm. |
| [`packages/server`](packages/server) | Ingestion endpoint, BullMQ writer queue, query API with tier routing, WebSocket pub/sub broadcaster, and the alerting engine. |
| [`packages/dashboard`](packages/dashboard) | React + Recharts dashboard: historical chart load + live WebSocket updates. |

## Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| Backend runtime | Node.js + TypeScript | one language across SDK, server, and dashboard |
| Storage | TimescaleDB (Postgres extension) | hypertables, continuous aggregates, and retention policies cover most of the rollup design natively |
| Ingestion buffer | BullMQ (Redis-backed queue) | decouples ingestion rate from database write rate; absorbs bursts |
| Real-time delivery | `ws` (raw WebSocket) | simple, explainable sync layer; subscribe messages need a client→server channel |
| Alert scheduling | `node-cron` / interval loop | a rules engine at this scale doesn't need a heavyweight scheduler |
| Dashboard frontend | React + TypeScript, Recharts | the interesting problem here is backend systems design, not a hand-rolled charting layer |
| Ingestion SDK | Small standalone TS package (tsup, dual CJS/ESM) | importable by any Node service; minimal, dependency-light |

## Running it locally

Requires Docker (for TimescaleDB + Redis) and Node 20+.

```bash
npm install
npm run db:up                                    # starts TimescaleDB + Redis
npm run migrate --workspace=@network-observer/server
npm run dev:server                                # http://localhost:8080
npm run dev:dashboard                             # http://localhost:5173 (proxies to :8080)
```

## Trying it out

**Fastest path — seed script.** In a third terminal, generate a demo service, an alert
rule, and a steady stream of metrics:

```bash
npm run seed --workspace=@network-observer/server
```

Open `http://localhost:5173`, add a chart for `checkout.duration_ms` or
`checkout.error_rate`, and watch it update roughly once a second. The seed script's
error rate occasionally spikes — leave it running a few minutes and the `high-error-rate`
alert rule should walk `PENDING → FIRING → RESOLVED` (visible in the server logs and via
`GET /admin/alert-rules`).

**Manual path — exercise the API directly:**

```bash
# Register a service and get an API key
curl -X POST http://localhost:8080/admin/services \
  -H "Content-Type: application/json" -d '{"name":"my-service"}'

# Send a metric (replace <API_KEY>)
curl -X POST http://localhost:8080/ingest \
  -H "Content-Type: application/json" -H "Authorization: Bearer <API_KEY>" \
  -d '{"events":[{"type":"metric","name":"checkout.duration_ms","value":245,"timestamp":"'"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"'"}]}'

# Query it back — same metric, different tiers depending on range
curl "http://localhost:8080/metrics/checkout.duration_ms?range=5m"   # tier: raw
curl "http://localhost:8080/metrics/checkout.duration_ms?range=30d"  # tier: rollup_1m
```

Or install the published SDK into a real Node app:

```bash
npm install @prath/observability-sdk
```

```ts
import { ObservabilityClient } from "@prath/observability-sdk";

const client = new ObservabilityClient({
  apiKey: process.env.OBS_API_KEY!,
  endpoint: "http://localhost:8080/ingest",
});

client.track("checkout.duration_ms", 245, { region: "us-east" });
process.on("SIGTERM", () => client.flush());
```

## Testing

- `npm run typecheck` — typechecks every package.
- `npm run test --workspace=@network-observer/server` — server unit tests (rollup
  correctness, retention pruning, alert state machine transitions).
- Load test: point many concurrent SDK clients at `/ingest` and confirm the queue
  absorbs the burst without dropped data or the database falling behind.
- SDK resilience: point the SDK at a dead endpoint, confirm the host process's memory
  stays bounded, and confirm it recovers once the endpoint returns.

## Design decisions worth asking about

A few questions this project is specifically built to answer well — see each linked
file for the actual implementation:

- **Why a queue instead of writing directly with a connection pool?** A pool bounds
  concurrency, not throughput — a real spike still hits the database as a spike. See
  [`ingestion/routes.ts`](packages/server/src/ingestion/routes.ts) and
  [`workers/writer.worker.ts`](packages/server/src/workers/writer.worker.ts).
- **How does the query layer pick a storage tier?** See
  [`query/tierRouter.ts`](packages/server/src/query/tierRouter.ts) — range compared
  against each tier's retention window.
- **Why does the alert engine have a `PENDING` state?** So a single noisy spike doesn't
  fire and immediately resolve, and a sustained breach doesn't spam a notification every
  evaluation tick. Notifications only fire on state transitions. See
  [`alerting/engine.ts`](packages/server/src/alerting/engine.ts).
- **How do dashboard clients avoid getting flooded?** Updates are throttled to at most
  once per second per metric, and clients only receive updates for metrics they've
  explicitly subscribed to. See [`ws/server.ts`](packages/server/src/ws/server.ts) and
  [`ws/throttle.ts`](packages/server/src/ws/throttle.ts).
- **What happens if the ingesting app's observability backend goes down?** The SDK's
  queue is bounded and fire-and-forget with backoff — it drops the oldest events rather
  than growing unbounded or blocking the host app. See
  [`sdk/src/batcher.ts`](packages/sdk/src/batcher.ts).
- **How would the WebSocket layer scale across multiple server instances?** A Redis
  pub/sub relay — a metric ingested on one instance still reaches a dashboard client
  connected to another. See [`ws/server.ts`](packages/server/src/ws/server.ts).

## Known gaps / what's next

- No multi-tenancy — one flat namespace of services and metrics.
- Alerting is static-threshold, not anomaly/baseline-based.
- No cold storage tier (e.g. exporting year-old rollups to S3) once data ages out of
  TimescaleDB entirely.
- A real company would very likely use existing, mature tooling (Prometheus/Grafana,
  Datadog) rather than this from scratch — this project exists to demonstrate the
  underlying design thinking, not to replace them.

## Publishing the SDK

```bash
cd packages/sdk
npm version patch   # or minor/major
git push --follow-tags
```

Pushing a `sdk-v*` tag triggers [`.github/workflows/publish-sdk.yml`](.github/workflows/publish-sdk.yml),
which builds and runs `npm publish --access public`, authenticated with an `NPM_TOKEN`
repository secret. See [`packages/sdk/README.md`](packages/sdk/README.md) for the full
API reference and manual publish steps (`npm publish --dry-run` first, always).
