import { Worker } from "bullmq";
import { pool } from "../db/pool.js";
import { connection, INGEST_QUEUE_NAME, metricChannel, type IngestJobData } from "../queue/queue.js";

/** Consumes the ingest queue and batch-inserts into the raw hypertables.
 * Runs at whatever concurrency the database can sustain, independent of
 * the (possibly bursty) rate jobs arrive at. */
export function startWriterWorker(): Worker<IngestJobData> {
  const worker = new Worker<IngestJobData>(
    INGEST_QUEUE_NAME,
    async (job) => {
      const { serviceName, events } = job.data;
      const metricRows: unknown[] = [];
      const logRows: unknown[] = [];

      for (const event of events) {
        if (event.type === "metric") {
          metricRows.push(event);
        } else {
          logRows.push(event);
        }
      }

      if (metricRows.length > 0) {
        await insertMetrics(serviceName, metricRows as Array<{ name: string; value: number; tags?: Record<string, string>; timestamp: string }>);
      }
      if (logRows.length > 0) {
        await insertLogs(serviceName, logRows as Array<{ level: string; message: string; meta?: Record<string, unknown>; timestamp: string }>);
      }
    },
    { connection, concurrency: 5 },
  );

  worker.on("failed", (job, err) => {
    console.error(`Writer job ${job?.id} failed:`, err);
  });

  return worker;
}

async function insertMetrics(
  serviceName: string,
  metrics: Array<{ name: string; value: number; tags?: Record<string, string>; timestamp: string }>,
) {
  const values: string[] = [];
  const params: unknown[] = [];
  let i = 1;

  for (const m of metrics) {
    values.push(`($${i++}, $${i++}, $${i++}, $${i++}, $${i++})`);
    params.push(m.timestamp, serviceName, m.name, m.value, JSON.stringify(m.tags ?? {}));
  }

  await pool.query(
    `INSERT INTO metrics_raw (time, service_name, metric_name, value, tags) VALUES ${values.join(", ")}`,
    params,
  );

  // Publish each point for the WebSocket broadcaster to pick up, keyed by
  // metric name so it can scope fan-out to that metric's subscribers only.
  await Promise.all(
    metrics.map((m) =>
      connection.publish(
        metricChannel(m.name),
        JSON.stringify({ metric: m.name, value: m.value, timestamp: m.timestamp, tags: m.tags ?? {} }),
      ),
    ),
  );
}

async function insertLogs(
  serviceName: string,
  logs: Array<{ level: string; message: string; meta?: Record<string, unknown>; timestamp: string }>,
) {
  const values: string[] = [];
  const params: unknown[] = [];
  let i = 1;

  for (const l of logs) {
    values.push(`($${i++}, $${i++}, $${i++}, $${i++}, $${i++})`);
    params.push(l.timestamp, serviceName, l.level, l.message, JSON.stringify(l.meta ?? {}));
  }

  await pool.query(
    `INSERT INTO logs_raw (time, service_name, level, message, meta) VALUES ${values.join(", ")}`,
    params,
  );
}
