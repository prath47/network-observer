import type { ObservabilityEvent } from "./types.js";

/**
 * Bounded in-memory buffer with timer/size-triggered flush.
 * Never grows past maxQueueSize — the oldest events are dropped first,
 * because the monitoring client must never be the reason the host app
 * runs out of memory.
 */
export class EventBatcher {
  private buffer: ObservabilityEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly maxBatchSize: number,
    private readonly maxQueueSize: number,
    private readonly flushIntervalMs: number,
    private readonly onFlush: (events: ObservabilityEvent[]) => void,
    private readonly onDrop: (dropped: ObservabilityEvent[]) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.flush(), this.flushIntervalMs);
    // Don't let this timer keep a Node process alive on its own.
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  push(event: ObservabilityEvent): void {
    this.buffer.push(event);

    if (this.buffer.length > this.maxQueueSize) {
      const overflow = this.buffer.length - this.maxQueueSize;
      const dropped = this.buffer.splice(0, overflow);
      this.onDrop(dropped);
    }

    if (this.buffer.length >= this.maxBatchSize) {
      this.flush();
    }
  }

  flush(): void {
    if (this.buffer.length === 0) return;
    const batch = this.buffer;
    this.buffer = [];
    this.onFlush(batch);
  }

  /** Re-queue events after a failed flush, respecting the size bound. */
  requeueFront(events: ObservabilityEvent[]): void {
    this.buffer = [...events, ...this.buffer];
    if (this.buffer.length > this.maxQueueSize) {
      const overflow = this.buffer.length - this.maxQueueSize;
      const dropped = this.buffer.splice(0, overflow);
      this.onDrop(dropped);
    }
  }

  size(): number {
    return this.buffer.length;
  }
}
