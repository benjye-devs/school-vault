/**
 * Value normalisation helpers.
 *
 * `pg` returns `timestamptz` as a `Date` and `bigint` as a string, while
 * PGlite returns ISO strings and numbers. These helpers normalise both.
 */
export function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return String(value);
}

export function toIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const iso = toIso(value);
  return iso.length > 0 ? iso : null;
}

export function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value === 'true' || value === 't' || value === '1';
  return false;
}
