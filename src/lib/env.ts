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
   * Database connections per serverless instance.
   *
   * Keep this small. Supabase session pooler caps concurrent clients (15 on the
   * plan that caused `(EMAXCONNSESSION) max clients reached...`), so production
   * is clamped to 1 connection per serverless instance to avoid exhausting the
   * pooler across warm instances. For real burst capacity (e.g. ~200 simultaneous
   * sign-ins), use Supabase's transaction pooler and revisit this cap only when
   * instances * DB_POOL_MAX stays below the pooler limit.
   */
  get dbPoolMax(): number {
    const configured = num('DB_POOL_MAX', 1);
    return isProduction ? 1 : configured;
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
  /** Upper bound for a single Gemini request, in milliseconds. */
  get geminiTimeoutMs(): number {
    return Math.min(Math.max(num('GEMINI_TIMEOUT_MS', 90_000), 5_000), 300_000);
  },
  /**
   * Upper bound for the lecture text sent to Gemini in one request. Longer
   * documents are chunked and each chunk is capped so a huge PDF cannot turn
   * into an unbounded token bill.
   */
  get geminiMaxInputChars(): number {
    return Math.min(Math.max(num('GEMINI_MAX_INPUT_CHARS', 120_000), 5_000), 500_000);
  },
  /** How long a generated topic map / explanation / card preview is reused. */
  get geminiCacheTtlHours(): number {
    return Math.min(Math.max(num('GEMINI_CACHE_TTL_HOURS', 24), 1), 168);
  },
  /** Whether the Gemini API key is configured on the server. */
  get hasGemini(): boolean {
    return Boolean(str('GEMINI_API_KEY'));
  },

  /* ---------------------------------------------------------------------- */
  /* OpenAI-compatible fallback provider (server-only)                       */
  /*                                                                         */
  /* When a fallback API key is set, any AI request that Gemini cannot     */
  /* serve (missing key, quota, timeout, provider error) is retried once   */
  /* against an OpenAI-compatible chat-completions endpoint. One config    */
  /* covers OpenAI itself, DeepSeek, Groq, Together, OpenRouter, Ollama    */
  /* and other compatible gateways — only the base URL, key and model      */
  /* differ. Base URL may be given with or without the trailing /v1.       */
  /* ---------------------------------------------------------------------- */

  /** API key for the OpenAI-compatible fallback provider. */
  get aiFallbackApiKey(): string | undefined {
    return str('AI_FALLBACK_API_KEY');
  },
  /** Base URL of the fallback endpoint (default: OpenAI). */
  get aiFallbackBaseUrl(): string {
    return str('AI_FALLBACK_BASE_URL') ?? 'https://api.openai.com/v1';
  },
  /** Model name on the fallback provider (e.g. gpt-4o-mini, deepseek-chat). */
  get aiFallbackModel(): string {
    return str('AI_FALLBACK_MODEL') ?? 'gpt-4o-mini';
  },
  /** Upper bound for a single fallback request, in milliseconds. */
  get aiFallbackTimeoutMs(): number {
    return Math.min(Math.max(num('AI_FALLBACK_TIMEOUT_MS', 90_000), 5_000), 300_000);
  },
  /** Whether the OpenAI-compatible fallback provider is configured. */
  get hasAiFallback(): boolean {
    return Boolean(str('AI_FALLBACK_API_KEY'));
  },
  /** Whether any AI provider (Gemini primary or compatible fallback) is set. */
  get hasAI(): boolean {
    return Boolean(str('GEMINI_API_KEY') || str('AI_FALLBACK_API_KEY'));
  },

  /* ---------------------------------------------------------------------- */
  /* WhatsApp Business Cloud API (server-only)                               */
  /* ---------------------------------------------------------------------- */

  /** Graph API version used for media downloads, e.g. `v21.0`. */
  get whatsappGraphApiVersion(): string {
    return str('WHATSAPP_GRAPH_API_VERSION') ?? 'v21.0';
  },
  /** Long-lived access token for the WhatsApp Business account. */
  get whatsappAccessToken(): string | undefined {
    return str('WHATSAPP_ACCESS_TOKEN');
  },
  /** Meta app secret used to verify the `X-Hub-Signature-256` header. */
  get whatsappAppSecret(): string | undefined {
    return str('WHATSAPP_APP_SECRET');
  },
  /** Token echoed back during Meta's webhook subscription handshake. */
  get whatsappVerifyToken(): string | undefined {
    return str('WHATSAPP_VERIFY_TOKEN');
  },
  /** Whether the webhook has the credentials it needs to run. */
  get hasWhatsApp(): boolean {
    return Boolean(str('WHATSAPP_ACCESS_TOKEN') && str('WHATSAPP_APP_SECRET'));
  },

  /* ---------------------------------------------------------------------- */
  /* Telegram Bot API (server-only)                                          */
  /* ---------------------------------------------------------------------- */

  /** Bot token used to call Telegram Bot API. */
  get telegramBotToken(): string | undefined {
    return str('TELEGRAM_BOT_TOKEN');
  },
  /** Secret token Telegram sends in X-Telegram-Bot-Api-Secret-Token header. */
  get telegramWebhookSecret(): string | undefined {
    return str('TELEGRAM_WEBHOOK_SECRET');
  },
  /** Optional bot username for UI/help text; not used for authorization. */
  get telegramBotUsername(): string {
    return str('TELEGRAM_BOT_USERNAME') ?? 'GCTU_ClassVaultBot';
  },
  /** Whether the Telegram webhook has the credentials it needs to run. */
  get hasTelegram(): boolean {
    return Boolean(str('TELEGRAM_BOT_TOKEN') && str('TELEGRAM_WEBHOOK_SECRET'));
  },

  // Upstash Redis (REST). Optional: when absent, rate limiting falls back to Postgres and caching is skipped.
  get upstashRedisRestUrl(): string | undefined {
    return str('UPSTASH_REDIS_REST_URL');
  },
  get upstashRedisRestToken(): string | undefined {
    return str('UPSTASH_REDIS_REST_TOKEN');
  },
  get hasUpstashRedis(): boolean {
    return Boolean(str('UPSTASH_REDIS_REST_URL') && str('UPSTASH_REDIS_REST_TOKEN'));
  },
} as const;

export function assertServerOnly(): void {
  if (typeof window !== 'undefined') {
    throw new Error('This module may only be used on the server.');
  }
}
