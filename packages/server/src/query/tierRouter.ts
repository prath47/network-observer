import { env } from "../env.js";

export type StorageTier = "raw" | "rollup_1m" | "rollup_1h";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Picks which storage tier to read from for a requested time range, trading
 * resolution for query cost as the range grows. A request that fits inside
 * the raw retention window reads raw data; otherwise it reads the coarsest
 * rollup tier that still fully covers the requested range.
 */
export function pickTier(rangeMs: number): StorageTier {
  const rawRetentionMs = env.RAW_RETENTION_HOURS * HOUR_MS;
  const rollup1mRetentionMs = env.ROLLUP_1M_RETENTION_DAYS * 24 * HOUR_MS;

  if (rangeMs <= rawRetentionMs) return "raw";
  if (rangeMs <= rollup1mRetentionMs) return "rollup_1m";
  return "rollup_1h";
}

export function tierToTable(tier: StorageTier): string {
  switch (tier) {
    case "raw":
      return "metrics_raw";
    case "rollup_1m":
      return "metrics_rollup_1m";
    case "rollup_1h":
      return "metrics_rollup_1h";
  }
}
