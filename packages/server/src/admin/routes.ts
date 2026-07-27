import { Router } from "express";
import { pool } from "../db/pool.js";
import { registerService } from "../ingestion/apiKeys.js";

export const adminRouter = Router();

/** Registers a new ingesting service and returns its API key exactly once. */
adminRouter.post("/services", async (req, res) => {
  const name = String(req.body?.name ?? "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });
  const result = await registerService(name);
  res.status(201).json(result);
});

/** Creates or updates an alert rule. */
adminRouter.post("/alert-rules", async (req, res) => {
  const {
    name,
    metricName,
    condition,
    threshold,
    windowSeconds,
    aggregation,
    notifyChannel,
    renotifySeconds,
  } = req.body ?? {};

  if (!name || !metricName || !condition || threshold === undefined || !windowSeconds || !aggregation || !notifyChannel) {
    return res.status(400).json({ error: "Missing required alert rule fields" });
  }

  const result = await pool.query(
    `INSERT INTO alert_rules (name, metric_name, condition, threshold, window_seconds, aggregation, notify_channel, renotify_seconds)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (name) DO UPDATE SET
       metric_name = EXCLUDED.metric_name,
       condition = EXCLUDED.condition,
       threshold = EXCLUDED.threshold,
       window_seconds = EXCLUDED.window_seconds,
       aggregation = EXCLUDED.aggregation,
       notify_channel = EXCLUDED.notify_channel,
       renotify_seconds = EXCLUDED.renotify_seconds
     RETURNING *`,
    [name, metricName, condition, threshold, windowSeconds, aggregation, notifyChannel, renotifySeconds ?? null],
  );

  res.status(201).json(result.rows[0]);
});

adminRouter.get("/alert-rules", async (_req, res) => {
  const rules = await pool.query(
    `SELECT r.*, s.state, s.pending_since, s.firing_since, s.last_notified_at
     FROM alert_rules r
     LEFT JOIN alert_rule_state s ON s.rule_id = r.id
     ORDER BY r.id`,
  );
  res.json(rules.rows);
});
