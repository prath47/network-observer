import { Queue } from "bullmq";
import { Redis as IORedis } from "ioredis";
import { env } from "../env.js";

export const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });

export interface IngestJobData {
  serviceName: string;
  events: Array<
    | { type: "metric"; name: string; value: number; tags?: Record<string, string>; timestamp: string }
    | { type: "log"; level: string; message: string; meta?: Record<string, unknown>; timestamp: string }
  >;
}

export const INGEST_QUEUE_NAME = "ingest-writes";

export const ingestQueue = new Queue<IngestJobData>(INGEST_QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    removeOnComplete: 1000,
    removeOnFail: 5000,
    attempts: 3,
    backoff: { type: "exponential", delay: 500 },
  },
});

/** Channel name for the ingestion pub/sub relay, scoped per metric so WebSocket
 * broadcasters only fan out to subscribers of that specific metric. */
export function metricChannel(metricName: string): string {
  return `metric:${metricName}`;
}
