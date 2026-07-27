-- Observability service schema.
-- Requires the TimescaleDB extension (image: timescale/timescaledb:latest-pg16).

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- ── Services / API keys ─────────────────────────────────────────────
-- Each ingesting service authenticates with its own key. Attribution comes
-- from the authenticated key, never from a field the client sends.
CREATE TABLE IF NOT EXISTS services (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  api_key_hash  TEXT NOT NULL UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Raw metrics (hypertable) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS metrics_raw (
  time          TIMESTAMPTZ NOT NULL,
  service_name  TEXT NOT NULL,
  metric_name   TEXT NOT NULL,
  value         DOUBLE PRECISION NOT NULL,
  tags          JSONB NOT NULL DEFAULT '{}'::jsonb
);

SELECT create_hypertable('metrics_raw', 'time', if_not_exists => TRUE);

CREATE INDEX IF NOT EXISTS idx_metrics_raw_name_time
  ON metrics_raw (metric_name, time DESC);

-- Raw tier retention: 48 hours. Powers the live dashboard and precise
-- recent debugging; anything older is dropped since the rollup tiers
-- already cover it at coarser resolution.
SELECT add_retention_policy('metrics_raw', INTERVAL '48 hours', if_not_exists => TRUE);

-- ── Logs (hypertable, no rollups — logs aren't aggregated) ──────────
CREATE TABLE IF NOT EXISTS logs_raw (
  time          TIMESTAMPTZ NOT NULL,
  service_name  TEXT NOT NULL,
  level         TEXT NOT NULL,
  message       TEXT NOT NULL,
  meta          JSONB NOT NULL DEFAULT '{}'::jsonb
);

SELECT create_hypertable('logs_raw', 'time', if_not_exists => TRUE);
SELECT add_retention_policy('logs_raw', INTERVAL '14 days', if_not_exists => TRUE);

-- ── 1-minute rollup: continuous aggregate ───────────────────────────
-- TimescaleDB auto-maintains this instead of a hand-written scheduled
-- aggregation job. Kept for ~30 days.
CREATE MATERIALIZED VIEW IF NOT EXISTS metrics_rollup_1m
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 minute', time) AS bucket,
  service_name,
  metric_name,
  min(value)   AS min_value,
  max(value)   AS max_value,
  avg(value)   AS avg_value,
  sum(value)   AS sum_value,
  count(*)     AS sample_count
FROM metrics_raw
GROUP BY bucket, service_name, metric_name
WITH NO DATA;

SELECT add_continuous_aggregate_policy('metrics_rollup_1m',
  start_offset      => INTERVAL '3 hours',
  end_offset        => INTERVAL '1 minute',
  schedule_interval => INTERVAL '1 minute',
  if_not_exists     => TRUE);

SELECT add_retention_policy('metrics_rollup_1m', INTERVAL '30 days', if_not_exists => TRUE);

-- ── 1-hour rollup: continuous aggregate over the 1-minute rollup ────
-- Kept for up to a year.
CREATE MATERIALIZED VIEW IF NOT EXISTS metrics_rollup_1h
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 hour', bucket) AS bucket,
  service_name,
  metric_name,
  min(min_value)                       AS min_value,
  max(max_value)                       AS max_value,
  sum(avg_value * sample_count) / NULLIF(sum(sample_count), 0) AS avg_value,
  sum(sum_value)                       AS sum_value,
  sum(sample_count)                    AS sample_count
FROM metrics_rollup_1m
GROUP BY time_bucket('1 hour', bucket), service_name, metric_name
WITH NO DATA;

SELECT add_continuous_aggregate_policy('metrics_rollup_1h',
  start_offset      => INTERVAL '3 days',
  end_offset        => INTERVAL '1 hour',
  schedule_interval => INTERVAL '1 hour',
  if_not_exists     => TRUE);

SELECT add_retention_policy('metrics_rollup_1h', INTERVAL '365 days', if_not_exists => TRUE);

-- ── Alert rules & their state machine ───────────────────────────────
CREATE TABLE IF NOT EXISTS alert_rules (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  metric_name     TEXT NOT NULL,
  condition       TEXT NOT NULL CHECK (condition IN ('gt', 'lt', 'gte', 'lte')),
  threshold       DOUBLE PRECISION NOT NULL,
  window_seconds  INTEGER NOT NULL,
  aggregation     TEXT NOT NULL CHECK (aggregation IN ('avg', 'min', 'max', 'sum', 'count')),
  notify_channel  TEXT NOT NULL,
  renotify_seconds INTEGER,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alert_rule_state (
  rule_id             INTEGER PRIMARY KEY REFERENCES alert_rules(id) ON DELETE CASCADE,
  state               TEXT NOT NULL DEFAULT 'OK' CHECK (state IN ('OK', 'PENDING', 'FIRING', 'RESOLVED')),
  pending_since       TIMESTAMPTZ,
  firing_since        TIMESTAMPTZ,
  last_notified_at    TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
