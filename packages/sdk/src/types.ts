export type LogLevel = "debug" | "info" | "warn" | "error";

export interface MetricEvent {
  type: "metric";
  name: string;
  value: number;
  tags?: Record<string, string>;
  timestamp: string;
}

export interface LogEvent {
  type: "log";
  level: LogLevel;
  message: string;
  meta?: Record<string, unknown>;
  timestamp: string;
}

export type ObservabilityEvent = MetricEvent | LogEvent;

export interface ObservabilityClientOptions {
  /** Per-service API key, sent as `Authorization: Bearer <apiKey>`. */
  apiKey: string;
  /** Base URL of the ingestion endpoint, e.g. https://your-backend.com/ingest */
  endpoint: string;
  /** Flush the batch on this interval, regardless of size. Default 5000ms. */
  flushIntervalMs?: number;
  /** Flush immediately once the batch reaches this many events. Default 100. */
  maxBatchSize?: number;
  /** Upper bound on events held in memory if the endpoint is unreachable. Oldest events are dropped past this. Default 1000. */
  maxQueueSize?: number;
  /** Max retry attempts per flush before giving up on that batch. Default 3. */
  maxRetries?: number;
  /** Base backoff delay in ms between retries (doubles each attempt). Default 500ms. */
  retryBaseDelayMs?: number;
  /** Called when events are dropped due to a full queue or exhausted retries. Never throws from inside the client. */
  onDrop?: (dropped: ObservabilityEvent[], reason: "queue-full" | "flush-failed") => void;
  /** Called on unexpected flush errors, for host-app diagnostics. */
  onError?: (error: unknown) => void;
  /** Injectable fetch implementation, mainly for testing. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}
