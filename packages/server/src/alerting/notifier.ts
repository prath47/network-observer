export interface NotificationPayload {
  ruleName: string;
  metricName: string;
  transition: "FIRING" | "RESOLVED";
  aggregateValue: number;
  threshold: number;
}

/** Sends exactly one notification per call — the state machine is what
 * guarantees this is only ever called on an actual state transition, never
 * once per evaluation tick while a breach is ongoing. */
export async function notify(channel: string, payload: NotificationPayload): Promise<void> {
  console.log(`[alert:${payload.transition}] ${payload.ruleName} -> ${channel}`, payload);

  if (channel.startsWith("http://") || channel.startsWith("https://")) {
    try {
      await fetch(channel, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      console.error(`Failed to deliver alert notification to ${channel}:`, err);
    }
  }
  // Non-URL channels (e.g. "console:ops") are treated as log-only sinks —
  // useful for local dev and demos without a real webhook receiver.
}
