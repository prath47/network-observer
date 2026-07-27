import http from "node:http";
import express from "express";
import cors from "cors";
import { env } from "./env.js";
import { ingestionRouter } from "./ingestion/routes.js";
import { queryRouter } from "./query/routes.js";
import { adminRouter } from "./admin/routes.js";
import { startWriterWorker } from "./workers/writer.worker.js";
import { startRollupBackfillJob } from "./workers/rollup.worker.js";
import { startWebSocketServer } from "./ws/server.js";
import { startAlertEvaluator } from "./alerting/engine.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => res.json({ ok: true }));
app.use(ingestionRouter);
app.use(queryRouter);
app.use("/admin", adminRouter);

const httpServer = http.createServer(app);
startWebSocketServer(httpServer);

const writerWorker = startWriterWorker();
startRollupBackfillJob();
const alertTimer = startAlertEvaluator(env.ALERT_EVAL_INTERVAL_MS);

httpServer.listen(env.PORT, () => {
  console.log(`Observability server listening on :${env.PORT}`);
  console.log(`  REST/ingest: http://localhost:${env.PORT}`);
  console.log(`  WebSocket:   ws://localhost:${env.PORT}/ws`);
});

async function shutdown() {
  console.log("Shutting down...");
  clearInterval(alertTimer);
  await writerWorker.close();
  httpServer.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
