import { Router } from "express";
import { resolveApiKey } from "./apiKeys.js";
import { checkRateLimit } from "./rateLimit.js";
import { ingestBodySchema } from "./schema.js";
import { ingestQueue } from "../queue/queue.js";

export const ingestionRouter = Router();

ingestionRouter.post("/ingest", async (req, res) => {
  const authHeader = req.header("authorization");
  const rawKey = authHeader?.startsWith("Bearer ") ? authHeader.slice("Bearer ".length) : null;
  if (!rawKey) {
    return res.status(401).json({ error: "Missing API key" });
  }

  const serviceName = await resolveApiKey(rawKey);
  if (!serviceName) {
    return res.status(401).json({ error: "Invalid API key" });
  }

  const withinBudget = await checkRateLimit(serviceName);
  if (!withinBudget) {
    return res.status(429).json({ error: "Rate limit exceeded" });
  }

  const parsed = ingestBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Malformed payload", details: parsed.error.flatten() });
  }

  // Cheap validation already happened above, at the edge — nothing
  // malformed reaches the queue or the database from here on.
  await ingestQueue.add("write-batch", {
    serviceName,
    events: parsed.data.events,
  });

  res.status(202).json({ accepted: parsed.data.events.length });
});
