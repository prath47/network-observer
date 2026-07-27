import { connection } from "../queue/queue.js";
import { env } from "../env.js";

/** Fixed-window per-key rate limit backed by Redis, so it holds across
 * server instances. A misbehaving service can only ever consume its own
 * budget, independent of the queue's separate burst-absorption job. */
export async function checkRateLimit(serviceName: string): Promise<boolean> {
  const windowKey = `ratelimit:${serviceName}:${Math.floor(Date.now() / 60_000)}`;
  const count = await connection.incr(windowKey);
  if (count === 1) {
    await connection.expire(windowKey, 60);
  }
  return count <= env.RATE_LIMIT_PER_KEY_PER_MIN;
}
