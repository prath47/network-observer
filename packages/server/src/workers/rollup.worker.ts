import cron from "node-cron";
import { pool } from "../db/pool.js";

/**
 * TimescaleDB's continuous aggregate policies (see schema.sql) already
 * maintain metrics_rollup_1m and metrics_rollup_1h on their own schedule,
 * and its retention policies already prune expired raw/rollup data — so
 * there's no hand-written aggregation loop here.
 *
 * What this does do: a periodic backfill safety net. If the background
 * policy scheduler ever falls behind (a Timescale worker restart, a stuck
 * job), this forces a manual refresh over the recent window so the rollup
 * tables don't silently drift stale. This is exactly the "what happens if
 * the rollup job fails to run" answer made real — it only works while the
 * underlying raw data is still inside its own retention window.
 */
export function startRollupBackfillJob(): void {
  cron.schedule("*/5 * * * *", async () => {
    try {
      await pool.query(
        `CALL refresh_continuous_aggregate('metrics_rollup_1m', now() - INTERVAL '3 hours', now() - INTERVAL '1 minute')`,
      );
      await pool.query(
        `CALL refresh_continuous_aggregate('metrics_rollup_1h', now() - INTERVAL '3 days', now() - INTERVAL '1 hour')`,
      );
    } catch (err) {
      console.error("Rollup backfill refresh failed:", err);
    }
  });
}
