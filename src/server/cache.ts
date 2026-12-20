/**
 * Small Redis cache helpers (Upstash REST).
 *
 * Optional: when Redis is not configured, cache calls are no-ops/misses.
 * Values must be JSON-serializable.
 */
import { getRedis } from '@/server/redis';

export async function cacheGetJson<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    const value = await redis.get<T>(key);
    return (value as T | null) ?? null;
  } catch {
    return null;
  }
}

export async function cacheSetJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch {
    // Cache failures must not break requests.
  }
}

export async function cacheDel(...keys: string[]): Promise<void> {
  const redis = getRedis();
  if (!redis || keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch {
    // ignore
  }
}

export async function cachedJson<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<T> {
  const cached = await cacheGetJson<T>(key);
  if (cached !== null) return cached;
  const value = await load();
  // Avoid caching null/undefined sentinel confusion; callers use objects/arrays.
  if (value !== null && value !== undefined) {
    await cacheSetJson(key, value, ttlSeconds);
  }
  return value;
}
