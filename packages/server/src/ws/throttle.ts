export interface MetricPoint {
  metric: string;
  value: number;
  timestamp: string;
  tags: Record<string, string>;
}

/**
 * Per-key throttle: the first point in a window is sent immediately (so a
 * single sparse update isn't delayed), further points arriving inside the
 * same window are coalesced and flushed once the window elapses. Matches
 * "at most once per second per metric" without ever waiting a full second
 * for the very first value.
 */
export class MetricThrottle {
  private cooldownUntil = new Map<string, number>();
  private pending = new Map<string, MetricPoint[]>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly intervalMs: number,
    private readonly onFlush: (key: string, points: MetricPoint[]) => void,
  ) {}

  push(key: string, point: MetricPoint): void {
    const now = Date.now();
    const cooldown = this.cooldownUntil.get(key) ?? 0;

    if (now >= cooldown) {
      this.onFlush(key, [point]);
      this.cooldownUntil.set(key, now + this.intervalMs);
      return;
    }

    const buffered = this.pending.get(key) ?? [];
    buffered.push(point);
    this.pending.set(key, buffered);

    if (!this.timers.has(key)) {
      const delay = cooldown - now;
      const timer = setTimeout(() => this.flush(key), delay);
      timer.unref?.();
      this.timers.set(key, timer);
    }
  }

  private flush(key: string): void {
    this.timers.delete(key);
    const buffered = this.pending.get(key);
    this.pending.delete(key);
    if (buffered && buffered.length > 0) {
      this.onFlush(key, buffered);
      this.cooldownUntil.set(key, Date.now() + this.intervalMs);
    }
  }

  clear(key: string): void {
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
    this.pending.delete(key);
    this.cooldownUntil.delete(key);
  }
}
