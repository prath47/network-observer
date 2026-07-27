import { Router } from "express";
import { pool } from "../db/pool.js";
import { pickTier, tierToTable } from "./tierRouter.js";

export const queryRouter = Router();

const RANGE_UNIT_MS: Record<string, number> = {
  m: 60_000,
  h: 60 * 60_000,
  d: 24 * 60 * 60_000,
};

function parseRange(range: string): number | null {
  const match = /^(\d+)(m|h|d)$/.exec(range);
  if (!match) return null;
  const [, amount, unit] = match;
  return Number(amount) * RANGE_UNIT_MS[unit];
}

queryRouter.get("/metrics/:name", async (req, res) => {
  const metricName = req.params.name;
  const range = String(req.query.range ?? "1h");
  const rangeMs = parseRange(range);

  if (rangeMs === null) {
    return res.status(400).json({ error: "Invalid range, expected e.g. 5m, 1h, 30d" });
  }

  const tier = pickTier(rangeMs);
  const table = tierToTable(tier);
  const timeColumn = tier === "raw" ? "time" : "bucket";
  const valueSelect = tier === "raw" ? "value" : "avg_value AS value, min_value, max_value, sample_count";

  const result = await pool.query(
    `SELECT ${timeColumn} AS time, ${valueSelect}
     FROM ${table}
     WHERE metric_name = $1 AND ${timeColumn} >= now() - $2::interval
     ORDER BY ${timeColumn} ASC`,
    [metricName, `${rangeMs} milliseconds`],
  );

  console.log(`[query] metric=${metricName} range=${range} tier=${tier} rows=${result.rowCount}`);

  res.json({
    metric: metricName,
    range,
    tier,
    points: result.rows,
  });
});
