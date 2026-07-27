# @prath/observability-sdk

A minimal, dependency-light client for sending metrics and logs to a network-observer
ingestion endpoint. Batches events in memory and flushes them off your app's hot path —
this package is never the reason your service runs out of memory or slows down.

## Install

```bash
npm install @prath/observability-sdk
```

## Quick start

```ts
import { ObservabilityClient } from "@prath/observability-sdk";

const client = new ObservabilityClient({
  apiKey: process.env.OBS_API_KEY!,
  endpoint: "https://your-backend.com/ingest",
  flushIntervalMs: 5000,
  maxBatchSize: 100,
});

client.track("checkout.duration_ms", 245, { region: "us-east" });
client.log("error", "Payment failed", { orderId: "123" });

process.on("SIGTERM", () => client.flush());
```

## API reference

### `new ObservabilityClient(options)`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `apiKey` | `string` | required | Per-service API key sent as a bearer token. |
| `endpoint` | `string` | required | Ingestion endpoint URL, e.g. `https://host/ingest`. |
| `flushIntervalMs` | `number` | `5000` | Flush the batch on this interval regardless of size. |
| `maxBatchSize` | `number` | `100` | Flush immediately once this many events are buffered. |
| `maxQueueSize` | `number` | `1000` | Upper bound on buffered events; oldest are dropped past this. |
| `maxRetries` | `number` | `3` | Retry attempts per flush before dropping that batch. |
| `retryBaseDelayMs` | `number` | `500` | Base backoff delay between retries (doubles each attempt). |
| `onDrop` | `(dropped, reason) => void` | — | Called when events are dropped (`"queue-full"` or `"flush-failed"`). |
| `onError` | `(error) => void` | — | Called on unexpected flush errors. |

### `client.track(metricName, value, tags?)`

Records a numeric metric point, e.g. `client.track("checkout.duration_ms", 245, { region: "us-east" })`.

### `client.log(level, message, meta?)`

Records a log line. `level` is one of `"debug" | "info" | "warn" | "error"`.

### `client.flush(): Promise<void>`

Forces an immediate flush of buffered events. Call this on shutdown (e.g. `SIGTERM`) to
avoid losing the last partial batch.

### `client.stop()`

Stops the internal flush timer. Useful in tests.

## Why this exists

Instrumenting a service shouldn't require the instrumented service to take on network
latency, unbounded memory growth, or crash risk. This SDK batches and bounds everything
client-side so that if the ingestion endpoint is slow or down, the host app degrades not
at all — it just stops getting new data reflected on the dashboard until the endpoint
recovers.
