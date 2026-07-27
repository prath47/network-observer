import { pool } from "../db/pool.js";
import { notify } from "./notifier.js";

type Condition = "gt" | "lt" | "gte" | "lte";
type Aggregation = "avg" | "min" | "max" | "sum" | "count";
type RuleState = "OK" | "PENDING" | "FIRING" | "RESOLVED";

interface AlertRule {
  id: number;
  name: string;
  metric_name: string;
  condition: Condition;
  threshold: number;
  window_seconds: number;
  aggregation: Aggregation;
  notify_channel: string;
  renotify_seconds: number | null;
}

interface RuleStateRow {
  rule_id: number;
  state: RuleState;
  pending_since: Date | null;
  firing_since: Date | null;
  last_notified_at: Date | null;
}

function breaches(value: number, condition: Condition, threshold: number): boolean {
  switch (condition) {
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
  }
}

async function queryAggregate(rule: AlertRule): Promise<number | null> {
  const result = await pool.query<{ agg: number | null }>(
    `SELECT ${rule.aggregation}(value) AS agg
     FROM metrics_raw
     WHERE metric_name = $1 AND time >= now() - $2::interval`,
    [rule.metric_name, `${rule.window_seconds} seconds`],
  );
  const agg = result.rows[0]?.agg;
  return agg === null || agg === undefined ? null : Number(agg);
}

async function evaluateRule(rule: AlertRule): Promise<void> {
  const aggregateValue = await queryAggregate(rule);
  if (aggregateValue === null) return; // no data in window yet

  await pool.query(
    `INSERT INTO alert_rule_state (rule_id, state) VALUES ($1, 'OK') ON CONFLICT (rule_id) DO NOTHING`,
    [rule.id],
  );
  const stateResult = await pool.query<RuleStateRow>(
    `SELECT * FROM alert_rule_state WHERE rule_id = $1`,
    [rule.id],
  );
  const current = stateResult.rows[0];
  const isBreaching = breaches(aggregateValue, rule.condition, rule.threshold);
  const now = new Date();

  let nextState: RuleState = current.state;
  let pendingSince = current.pending_since;
  let firingSince = current.firing_since;
  let lastNotifiedAt = current.last_notified_at;

  switch (current.state) {
    case "OK":
      if (isBreaching) {
        nextState = "PENDING";
        pendingSince = now;
      }
      break;

    case "PENDING":
      if (!isBreaching) {
        nextState = "OK";
        pendingSince = null;
      } else {
        const heldMs = now.getTime() - (pendingSince?.getTime() ?? now.getTime());
        if (heldMs >= rule.window_seconds * 1000) {
          nextState = "FIRING";
          firingSince = now;
          await notify(rule.notify_channel, {
            ruleName: rule.name,
            metricName: rule.metric_name,
            transition: "FIRING",
            aggregateValue,
            threshold: rule.threshold,
          });
          lastNotifiedAt = now;
        }
      }
      break;

    case "FIRING":
      if (!isBreaching) {
        nextState = "RESOLVED";
        await notify(rule.notify_channel, {
          ruleName: rule.name,
          metricName: rule.metric_name,
          transition: "RESOLVED",
          aggregateValue,
          threshold: rule.threshold,
        });
        lastNotifiedAt = now;
      } else if (
        rule.renotify_seconds &&
        lastNotifiedAt &&
        now.getTime() - lastNotifiedAt.getTime() >= rule.renotify_seconds * 1000
      ) {
        // Long-running incident: re-fire without spamming on every tick.
        await notify(rule.notify_channel, {
          ruleName: rule.name,
          metricName: rule.metric_name,
          transition: "FIRING",
          aggregateValue,
          threshold: rule.threshold,
        });
        lastNotifiedAt = now;
      }
      break;

    case "RESOLVED":
      // Transient — the RESOLVED notification already fired above the
      // cycle it happened. Settle back to OK (or straight to PENDING if
      // already breaching again) so the next tick starts clean.
      nextState = isBreaching ? "PENDING" : "OK";
      pendingSince = isBreaching ? now : null;
      firingSince = null;
      break;
  }

  await pool.query(
    `UPDATE alert_rule_state
     SET state = $2, pending_since = $3, firing_since = $4, last_notified_at = $5, updated_at = now()
     WHERE rule_id = $1`,
    [rule.id, nextState, pendingSince, firingSince, lastNotifiedAt],
  );
}

export function startAlertEvaluator(intervalMs: number): ReturnType<typeof setInterval> {
  const timer = setInterval(async () => {
    try {
      const rules = await pool.query<AlertRule>("SELECT * FROM alert_rules WHERE active = TRUE");
      await Promise.all(rules.rows.map((rule) => evaluateRule(rule).catch((err) => {
        console.error(`Alert rule "${rule.name}" evaluation failed:`, err);
      })));
    } catch (err) {
      console.error("Alert evaluation cycle failed:", err);
    }
  }, intervalMs);
  timer.unref?.();
  return timer;
}
