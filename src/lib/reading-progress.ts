/**
 * On-device reading progress for slide-based materials.
 *
 * Progress is kept in localStorage (per browser/device) so the dashboard can
 * offer a "Continue reading" shortcut back to the exact slide. It is a
 * convenience only — the server never sees or depends on it.
 */

export interface ReadingProgress {
  materialId: string;
  title: string;
  /** 1-based page/slide the reader last stopped on. */
  page: number;
  /** Total pages/slides when known (0 = unknown). */
  total: number;
  unit: 'Slide' | 'Page';
  updatedAt: number;
}

const STORAGE_KEY = 'cv-reading-progress';
const MAX_ENTRIES = 10;

type ProgressMap = Record<string, ReadingProgress>;

function readMap(): ProgressMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as ProgressMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveReadingProgress(entry: Omit<ReadingProgress, 'updatedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    const map = readMap();
    map[entry.materialId] = { ...entry, updatedAt: Date.now() };
    const entries = Object.values(map)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_ENTRIES);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries.map((e) => [e.materialId, e]))),
    );
  } catch {
    // storage full or unavailable — progress is best-effort
  }
}

export function getReadingProgress(materialId: string): ReadingProgress | null {
  if (typeof window === 'undefined') return null;
  return readMap()[materialId] ?? null;
}

export function getLatestReadingProgress(): ReadingProgress | null {
  if (typeof window === 'undefined') return null;
  const entries = Object.values(readMap()).sort((a, b) => b.updatedAt - a.updatedAt);
  return entries[0] ?? null;
}
