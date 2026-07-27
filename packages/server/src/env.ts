import "dotenv/config";

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

export const env = {
  PORT: Number(process.env.PORT ?? 8080),
  DATABASE_URL: required(
    "DATABASE_URL",
    "postgres://observer:observer@localhost:5432/observability",
  ),
  REDIS_URL: required("REDIS_URL", "redis://localhost:6379"),
  PG_POOL_MAX: Number(process.env.PG_POOL_MAX ?? 10),

  // Ingestion guardrails
  RATE_LIMIT_PER_KEY_PER_MIN: Number(process.env.RATE_LIMIT_PER_KEY_PER_MIN ?? 6000),

  // Rollup / retention (informational — the source of truth is schema.sql's
  // TimescaleDB policies; these mirror the same numbers for the query router).
  RAW_RETENTION_HOURS: Number(process.env.RAW_RETENTION_HOURS ?? 48),
  ROLLUP_1M_RETENTION_DAYS: Number(process.env.ROLLUP_1M_RETENTION_DAYS ?? 30),

  // WebSocket live-update throttle.
  WS_THROTTLE_MS: Number(process.env.WS_THROTTLE_MS ?? 1000),

  // Alert evaluation cadence.
  ALERT_EVAL_INTERVAL_MS: Number(process.env.ALERT_EVAL_INTERVAL_MS ?? 10_000),
};
