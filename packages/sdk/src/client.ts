import { EventBatcher } from "./batcher.js";
import type {
  LogEvent,
  LogLevel,
  MetricEvent,
  ObservabilityClientOptions,
  ObservabilityEvent,
} from "./types.js";

const DEFAULTS = {
  flushIntervalMs: 5000,
  maxBatchSize: 100,
  maxQueueSize: 1000,
  maxRetries: 3,
  retryBaseDelayMs: 500,
} as const;

/**
 * Client SDK for the network-observer ingestion endpoint.
 *
 * Every network call is fire-and-forget from the host app's perspective:
 * flush() never throws and never blocks the caller. On sustained failure,
 * the oldest buffered events are dropped rather than growing the queue
 * without bound.
 */
export class ObservabilityClient {
  private readonly batcher: EventBatcher;
  private readonly fetchImpl: typeof fetch;
  private inFlight = false;

  constructor(private readonly options: ObservabilityClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.batcher = new EventBatcher(
      options.maxBatchSize ?? DEFAULTS.maxBatchSize,
      options.maxQueueSize ?? DEFAULTS.maxQueueSize,
      options.flushIntervalMs ?? DEFAULTS.flushIntervalMs,
      (events) => this.sendBatch(events),
      (dropped) => this.options.onDrop?.(dropped, "queue-full"),
    );
    this.batcher.start();
  }

  track(metricName: string, value: number, tags?: Record<string, string>): void {
    const event: MetricEvent = {
      type: "metric",
      name: metricName,
      value,
      tags,
      timestamp: new Date().toISOString(),
    };
    this.batcher.push(event);
  }

  log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    const event: LogEvent = {
      type: "log",
      level,
      message,
      meta,
      timestamp: new Date().toISOString(),
    };
    this.batcher.push(event);
  }

  /** Force an immediate flush — call on process shutdown (SIGTERM/beforeExit). */
  async flush(): Promise<void> {
    this.batcher.flush();
    // Give the in-flight send a moment to land during shutdown.
    for (let i = 0; i < 20 && this.inFlight; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  stop(): void {
    this.batcher.stop();
  }

  private async sendBatch(events: ObservabilityEvent[]): Promise<void> {
    this.inFlight = true;
    const maxRetries = this.options.maxRetries ?? DEFAULTS.maxRetries;
    const baseDelay = this.options.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs;

    try {
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const res = await this.fetchImpl(this.options.endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${this.options.apiKey}`,
            },
            body: JSON.stringify({ events }),
          });
          if (res.ok) return;
          if (res.status >= 400 && res.status < 500) {
            // Not retryable — bad key or malformed payload.
            this.options.onDrop?.(events, "flush-failed");
            return;
          }
        } catch (err) {
          if (attempt === maxRetries) {
            this.options.onError?.(err);
          }
        }
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, baseDelay * 2 ** attempt));
        }
      }
      // Exhausted retries: drop this batch rather than requeueing it forever.
      this.options.onDrop?.(events, "flush-failed");
    } finally {
      this.inFlight = false;
    }
  }
}
