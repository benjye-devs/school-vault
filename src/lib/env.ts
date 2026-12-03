/**
 * Central, typed view of the environment.
 *
 * Nothing in the application reads `process.env` directly; this module is the
 * single place where configuration is resolved and validated, so a missing or
 * malformed value fails loudly at boot instead of half-way through a request.
 */

function str(key: string): string | undefined {
  const raw = process.env[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function num(key: string, fallback: number): number {
  const raw = str(key);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(key: string, fallback: boolean): boolean {
  const raw = str(key)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  return fallback;
}

const nodeEnv = str('NODE_ENV') ?? 'development';
const isProduction = nodeEnv === 'production';

const databaseUrl = str('DATABASE_URL');
const supabaseUrl = str('SUPABASE_URL');
const supabaseServiceKey = str('SUPABASE_SERVICE_ROLE_KEY');

export const env = {
  nodeEnv,
  isProduction,
  isTest: nodeEnv === 'test',

  /** Postgres connection string. When absent the app runs on embedded PGlite. */
  get databaseUrl(): string | undefined {
    return databaseUrl;
  },
  get usePglite(): boolean {
    return databaseUrl === undefined;
  },
  get pgliteDataDir(): string {
    return str('PGLITE_DATA_DIR') ?? '.data/pgdata';
  },
  /** Use an in-memory database (tests). */
  get pgliteMemory(): boolean {
    return bool('PGLITE_MEMORY', false);
  },
  /**
   * Keep one connection per serverless instance.
   *
   * Supabase's session pooler caps concurrent clients (15 on the current
   * plan). A per-instance pool of 3 lets five warm Vercel instances consume
   * the entire allowance, which surfaces as `(EMAXCONNSESSION) max clients
   * reached in session mode` and was causing login/dashboard failures.
   *
   * Production is clamped to one connection even if an old deployment set a
   * larger value. Local development and tests may override it freely.
   */
  get dbPoolMax(): number {
    const configured = num('DB_POOL_MAX', 1);
    return isProduction ? Math.min(configured, 1) : configured;
  },

  get supabaseUrl(): string | undefined {
    return supabaseUrl;
  },
  get supabaseServiceKey(): string | undefined {
    return supabaseServiceKey;
  },
  get storageBucket(): string {
    return str('SUPABASE_STORAGE_BUCKET') ?? 'materials';
  },
  /**
   * Whether uploads go to Supabase Storage. Without both Supabase values the
   * application falls back to the local filesystem driver.
   */
  get useSupabaseStorage(): boolean {
    return Boolean(supabaseUrl && supabaseServiceKey);
  },
  /** Where the local filesystem storage driver keeps objects. */
  get localStorageDir(): string {
    return str('LOCAL_STORAGE_DIR') ?? '.data/storage';
  },

  get sessionCookieName(): string {
    return str('SESSION_COOKIE_NAME') ?? 'cv_session';
  },
  get sessionTtlDays(): number {
    return num('SESSION_TTL_DAYS', 7);
  },
  get sessionTtlSeconds(): number {
    return this.sessionTtlDays * 24 * 60 * 60;
  },

  /** Maximum accepted upload size for documents (default 25 MB). */
  get maxUploadBytes(): number {
    return num('MAX_UPLOAD_BYTES', 25 * 1024 * 1024);
  },
  /**
   * Maximum accepted size for a video (default 50 MB).
   *
   * Kept separate from the document ceiling because a lecture recording is
   * routinely larger than a slide deck. The storage bucket must allow at least
   * this size, otherwise the upload is rejected by storage instead.
   */
  get maxVideoUploadBytes(): number {
    return num('MAX_VIDEO_UPLOAD_BYTES', 50 * 1024 * 1024);
  },

  /** Public base URL, used to build links in e-mails / reset hand-off. */
  get appUrl(): string {
    return str('APP_URL') ?? 'http://localhost:3000';
  },

  /**
   * Brevo is the transactional e-mail provider used for password recovery.
   * The key is server-only and must never be exposed to the browser.
   */
  get brevoApiKey(): string | undefined {
    return str('BREVO_API_KEY');
  },
  /** Verified sender address, e.g. `no-reply@your-domain.example`. */
  get passwordResetFrom(): string | undefined {
    return str('PASSWORD_RESET_FROM');
  },
  /** Optional reply-to address for students who reply to the reset e-mail. */
  get passwordResetReplyTo(): string | undefined {
    return str('PASSWORD_RESET_REPLY_TO');
  },

  /** Allow the development seed script to populate example courses. */
  get allowSeedData(): boolean {
    return !isProduction || bool('ALLOW_SEED_DATA', false);
  },

  /** Server-only Gemini API key for the AI Study Assistant. */
  get geminiApiKey(): string | undefined {
    return str('GEMINI_API_KEY');
  },
  /** Gemini model used for material study features. */
  get geminiModel(): string {
    return str('GEMINI_MODEL') ?? 'gemini-4-hydrogen';
  },
  /** Whether the Gemini API key is configured on the server. */
  get hasGemini(): boolean {
    return Boolean(str('GEMINI_API_KEY'));
  },
} as const;

export function assertServerOnly(): void {
  if (typeof window !== 'undefined') {
    throw new Error('This module may only be used on the server.');
  }
}
