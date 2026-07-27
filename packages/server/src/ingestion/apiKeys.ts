import { createHash, randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex");
}

export function generateApiKey(): string {
  return `obs_${randomBytes(24).toString("hex")}`;
}

/** Registers a new service and returns the raw key — shown to the caller exactly once. */
export async function registerService(name: string): Promise<{ serviceName: string; apiKey: string }> {
  const apiKey = generateApiKey();
  await pool.query(
    `INSERT INTO services (name, api_key_hash) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET api_key_hash = EXCLUDED.api_key_hash`,
    [name, hashApiKey(apiKey)],
  );
  return { serviceName: name, apiKey };
}

const keyCache = new Map<string, { serviceName: string; expiresAt: number }>();
const CACHE_TTL_MS = 30_000;

/** Resolves a raw API key to its owning service name, or null if invalid. Cached briefly to avoid a DB round trip per ingest call. */
export async function resolveApiKey(rawKey: string): Promise<string | null> {
  const hash = hashApiKey(rawKey);
  const cached = keyCache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.serviceName;
  }

  const result = await pool.query<{ name: string }>(
    "SELECT name FROM services WHERE api_key_hash = $1",
    [hash],
  );
  if (result.rows.length === 0) return null;

  const serviceName = result.rows[0].name;
  keyCache.set(hash, { serviceName, expiresAt: Date.now() + CACHE_TTL_MS });
  return serviceName;
}
