import { z } from "zod";

const metricEventSchema = z.object({
  type: z.literal("metric"),
  name: z.string().min(1).max(200),
  value: z.number().finite(),
  tags: z.record(z.string()).optional(),
  timestamp: z.string().datetime(),
});

const logEventSchema = z.object({
  type: z.literal("log"),
  level: z.enum(["debug", "info", "warn", "error"]),
  message: z.string().min(1).max(4000),
  meta: z.record(z.unknown()).optional(),
  timestamp: z.string().datetime(),
});

export const ingestBodySchema = z.object({
  events: z.array(z.discriminatedUnion("type", [metricEventSchema, logEventSchema])).min(1).max(1000),
});

export type IngestBody = z.infer<typeof ingestBodySchema>;
