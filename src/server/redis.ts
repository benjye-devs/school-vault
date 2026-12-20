/**
 * Shared Upstash Redis client (REST).
 *
 * Optional: when UPSTASH_REDIS_REST_URL/TOKEN are not configured, callers
 * should fall back to the Postgres-based behavior.
 */
import { Redis } from '@upstash/redis';
import { env } from '@/lib/env';

let client: Redis | null | undefined;

export function getRedis(): Redis | null {
  if (client !== undefined) return client;
  if (!env.hasUpstashRedis) {
    client = null;
    return client;
  }
  client = new Redis({
    url: env.upstashRedisRestUrl!,
    token: env.upstashRedisRestToken!,
  });
  return client;
}

export function hasRedis(): boolean {
  return getRedis() !== null;
}
