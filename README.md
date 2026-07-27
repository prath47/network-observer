# network-observer

A lightweight observability/monitoring service: services import a small SDK to send
metrics and logs, data is stored efficiently as time series with tiered rollups, a
dashboard live-updates over WebSockets, and an alerting engine evaluates rules against
recent data with a flap-resistant state machine.

The core design tension this project answers: ingesting a lot of data cheaply while
still being able to query it fast at any time granularity, from "the last 5 minutes at
full resolution" to "the last 90 days at hourly resolution." See `packages/server/src/db/schema.sql`
for the tiered retention/rollup strategy (raw → 1-minute → 1-hour, via TimescaleDB
hypertables, continuous aggregates, and native retention policies).

## Packages

- `packages/sdk` — `@network-observer/observability-sdk`, the ingestion client apps import.
- `packages/server` — ingestion endpoint, BullMQ writer queue, query API with tier
  routing, WebSocket pub/sub broadcaster, and the alerting engine.
- `packages/dashboard` — React + Recharts dashboard: historical chart load + live updates.

## Running it locally

```bash
npm install
npm run db:up                                    # starts TimescaleDB + Redis
npm run migrate --workspace=@network-observer/server
npm run dev:server                                # http://localhost:8080
npm run dev:dashboard                             # http://localhost:5173 (proxies to :8080)
```

Then, in another terminal, seed some demo data:

```bash
npm run seed --workspace=@network-observer/server
```

Open the dashboard, add a chart for `checkout.duration_ms` or `checkout.error_rate`,
and watch it update live. The seed script also registers an alert rule
(`high-error-rate`) that will occasionally fire when the simulated error rate spikes.

## Build order this was built in

1. Ingestion path with direct Postgres writes (no queue) — data flowing end to end.
2. Swap in TimescaleDB — hypertable, continuous aggregates, retention policy.
3. Add the BullMQ queue between ingestion and the writer worker.
4. Query API with tier-routing logic (raw vs 1-min vs 1-hour by requested range).
5. WebSocket layer — subscribe/broadcast, then throttling.
6. Dashboard — historical chart on load, live-updating from the socket.
7. Alerting engine — depends on the query layer already existing.
8. Ingestion SDK packaged for npm publish (`packages/sdk`, `.github/workflows/publish-sdk.yml`).

## Publishing the SDK

```bash
cd packages/sdk
npm version patch   # or minor/major
git push --follow-tags
```

Pushing a `sdk-v*` tag triggers `.github/workflows/publish-sdk.yml`, which builds and
runs `npm publish --access public`, authenticated with an `NPM_TOKEN` repository secret.

See `packages/sdk/README.md` for the full API reference and manual publish steps
(`npm publish --dry-run` first, always).
