# ClassVault AI Learning System — Implementation Summary

## What was built

The existing AI Study Assistant (summary / quiz / flashcards / ask on a lecture)
has been extended into a complete study workspace on the material page. Every
section is backed by real routes, real database tables and server-side AI provider
calls; there are no mock responses or dead buttons.

| Section | What a learner can do |
| --- | --- |
| **Simplify Slides** | Generate a topic/subtopic map from the lecture, then read beginner-English explanations with terminology, real-world examples, exam points, summaries and real slide/page references. Follow-up actions: simpler, another example, step-by-step, define term, why it matters, short summary. Mark topics studied. |
| **Topic Explorer** | Browse topics and subtopics with descriptions, learning objectives, difficulty and source references. Every topic and subtopic can be studied independently. |
| **Flashcards** | Preview a whole-lecture or topic deck with a chosen count and difficulty, then save it under a name. Multiple named decks per material. Flip-card revision with **Didn't know / Almost knew / Knew it**, edit and delete cards, rename/delete decks, and a per-deck revision history. Scheduling uses a bounded SM-2 variant. |
| **AI Study Chat** | Ask questions grounded in the lecture. Answers separate **what the lecture says** from **extra context**, cite only real slide/page references, and say explicitly when the material does not cover something. Conversation history is stored per learner. |
| **Practice Quizzes** | Generate MCQ, true/false and short-answer quizzes at a chosen difficulty. Answers and explanations are withheld until submission, then every question is scored instantly. Attempt history and averages feed progress. |
| **My Learning Progress** | Topics studied, cards reviewed/due, quiz attempts and average, plus recently viewed topics. |

The legacy `/api/materials/[id]/study` summary/quiz/flashcards/ask endpoint and
its component remain in place, so existing behaviour is unchanged.

## Architecture

### Database — `supabase/migrations/0023_ai_learning_system.sql`

New tables (all with `profile_id` ownership, foreign keys, indexes, CHECK
constraints, `updated_at` triggers and row-level security):

- `study_sessions` — one learner/session per (profile, material)
- `study_topics` — generated topics/subtopics with JSON source references
- `study_explanations` — cached explanations keyed by topic + kind
- `flashcard_decks`, `flashcards`, `flashcard_reviews`
- `quiz_attempts`, `quiz_attempt_questions`
- `study_chat_messages`
- `study_topic_progress`, `study_progress`
- `ai_study_cache` — shared generated payloads for readable material
- `ai_usage_events` — owner-insert / admin-read usage accounting

Security model:

- RLS is enabled on every table.
- A learner can only read/write rows whose `profile_id` is
  `public.current_user_id()`.
- Material-derived AI work is additionally gated on
  `public.can_view_material(material_id)` and `public.is_approved_user()`.
- `ai_study_cache` is readable only for material the learner may read, so two
  students on the same approved lecture share cached generations without
  seeing each other's private decks, quizzes or chat.
- `classvault_app` receives explicit `SELECT/INSERT/UPDATE/DELETE` grants.
- The browser never supplies a student id; routes derive it from the session.

`supabase/migrations/0022_whatsapp_material_submissions.sql` (from the earlier
WhatsApp work) is unchanged in intent: nullable file fields with a file CHECK,
private staging bucket, HMAC-verified webhook and a transaction-local
`app.whatsapp_webhook` policy for system writes.

### Document processing — `src/server/materials/text-extraction.ts`

- **PDF**: `pdf-parse` v2 `PDFParse` extracts text page by page, preserving the
  real page number as `Page N`. Text-less/scanned PDFs are handed to the AI provider as a document
  media block, which it rejects with an explanatory error (see Limitations).
- **PPTX / DOCX**: reuses the existing ZIP/XML reader in `office-preview.ts`,
  keeping real slide numbers and document sections.
- **XLSX**: ExcelJS reads each worksheet as `Sheet <name>`.
- **Images**: sent to the AI provider as `image_url` data URIs. **Video**: rejected with an explanatory message (chat-completions APIs cannot accept video).
- **Legacy `.ppt` / `.doc`**: rejected with a clear message asking for the
  modern format.
- Long documents are chunked (about 6,000 characters per chunk) and the total
  is capped by `AI_MAX_INPUT_CHARS`. Every chunk carries a source reference,
  and the model is told that only those references may be cited. References the
  model invents are stripped before storage/display.
- Extraction is cached in-process per material fingerprint
  (`id + updatedAt + fileSize + filename`), so an unchanged lecture is not
  re-parsed on every follow-up action.

### AI provider — `src/server/ai/provider.ts`

- One shared client speaking the OpenAI-compatible chat-completions API
  with plain `fetch` (no SDK dependency). It defaults to Arena
  (`https://api.arena.ai/v1`, model `arena-auto`, key from `env.aiApiKey`);
  any compatible gateway works via `AI_BASE_URL` / `AI_MODEL`. Legacy
  `AI_FALLBACK_*` names are accepted as aliases.
- Every request has a hard timeout (`AI_TIMEOUT_MS`, default 90 s).
- Concurrent identical requests are collapsed by a dedupe key within an
  instance, so a double click does not bill twice.
- Structured JSON output is parsed and schema-validated; malformed responses
  become a safe 503 rather than an exception trace.
- Usage (`operation`, model, input/output sizes, duration, success) is written
  to `ai_usage_events` without logging the lecture text or the API key.
- All feature prompts and validators live in
  `src/server/services/study-ai.ts`; persistence and scoring live in
  `src/server/services/study-workspace.ts`.
- Follow-up conversation turns are sent statelessly as `history`
  messages; there is no server-side provider conversation state.
- Text and image inputs translate directly (images become `image_url`
  data URIs); video and document blocks fail with an actionable message.
  Each attempt is recorded in `ai_usage_events` under the configured model.

### Spaced repetition

`scheduleReview` is a bounded SM-2 variant:

- **Didn't know**: relearn in 10 minutes, ease −0.20, repetitions reset, interval 0.
- **Almost knew**: interval × 1.2, ease −0.05, repetitions kept.
- **Knew it**: 1 day, then 3 days, then interval × ease; ease +0.10.
- Ease is clamped to 1.30–3.00 and the interval is capped.

Every grade is written to `flashcard_reviews`, so the deck shows a real revision
history.

### Quiz scoring

- One point per question; the maximum is the number of questions.
- MCQ and true/false compare the option index.
- Short answers are normalised (lowercase, punctuation → spaces, whitespace
  collapsed) and matched against each accepted answer (exact or containment).
- Correct answers and explanations are never sent to the browser until the
  attempt is submitted; submitting twice is rejected.

### Authorisation and rate limiting

- Every route calls `requireActor()`; material access goes through the existing
  `authoriseMaterialRead` rules (approved material, owner, or administrator).
- Pending/rejected material is invisible to students (404).
- Decks, quiz attempts and chat are scoped to the signed-in profile in both
  application queries and RLS.
- All AI-backed routes share the `ai_study:<profile>` bucket
  (30 requests / hour). Saving a previewed deck and card review are database
  actions and do not spend the AI allowance.

## Files

### Created

- `supabase/migrations/0023_ai_learning_system.sql`
- `src/server/ai/provider.ts`
- `src/server/materials/text-extraction.ts`
- `src/server/services/study-ai.ts`
- `src/server/services/study-workspace.ts`
- `src/server/study-guard.ts`
- `src/components/study-workspace.tsx`
- API routes under `src/app/api/materials/[id]/study/`:
  `workspace`, `topics`, `topics/[topicId]`,
  `topics/[topicId]/explanations`, `decks`, `decks/preview`,
  `decks/[deckId]`, `decks/[deckId]/cards/[cardId]`,
  `decks/[deckId]/cards/[cardId]/review`, `quizzes`, `quizzes/[attemptId]`,
  `chat`, `progress`
- `tests/ai-learning.test.ts`
- `tests/text-extraction.test.ts`

### Modified

- `src/app/(app)/materials/[id]/page.tsx` — renders `StudyWorkspace`
- `src/lib/types.ts` — study domain types
- `src/lib/env.ts` — AI and WhatsApp configuration
- `src/lib/client.ts` — added `apiGet`
- `src/server/logging.ts` — structured error fields
- `.env.example` — AI and WhatsApp variables

The earlier WhatsApp work (service, webhook route, migration `0022`, env getters)
is also part of the uncommitted tree and remains build-valid.

## Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `AI_API_KEY` | for AI features | — | Server-only AI provider key (Arena by default). Without it the UI shows a clear "not configured" notice and routes return 503. |
| `AI_BASE_URL` | no | `https://api.arena.ai/v1` | OpenAI-compatible endpoint base URL (trailing `/v1` optional). Works with Arena, OpenAI, DeepSeek, Groq, Ollama, etc. |
| `AI_MODEL` | no | `arena-auto` | Model used for study features. |
| `AI_TIMEOUT_MS` | no | `90000` | Per-request timeout, clamped 5 s–300 s. |
| `AI_MAX_INPUT_CHARS` | no | `120000` | Lecture text cap, clamped 5k–500k. |
| `AI_CACHE_TTL_HOURS` | no | `24` | Reuse window for generated payloads, clamped 1–168 h. |
| `AI_FALLBACK_*` | no | — | Legacy aliases for `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL` / `AI_TIMEOUT_MS`, still accepted. |
| `WHATSAPP_VERIFY_TOKEN` | for WhatsApp | — | Meta webhook verification token. |
| `WHATSAPP_APP_SECRET` | for WhatsApp | — | Used to verify `X-Hub-Signature-256` (HMAC-SHA256). |
| `WHATSAPP_ACCESS_TOKEN` | for WhatsApp | — | Long-lived Graph API token for media download/replies. |
| `WHATSAPP_GRAPH_API_VERSION` | no | `v21.0` | Graph API version. |

No key is exposed with `NEXT_PUBLIC_*`; no key is committed (`.env.local` is
gitignored).

## Tests

New coverage:

- `tests/text-extraction.test.ts` — PPTX slide numbering, DOCX sections, XLSX
  sheets, scanned-PDF media fallback, image/video classification, legacy Office
  rejection, source-reference sanitisation and prompt formatting.
- `tests/ai-learning.test.ts` — authentication, pending-material denial,
  workspace loading, topic generation/reuse/refresh, explanation caching and
  follow-ups, topic completion, deck preview/save/rename/edit/delete,
  spaced-repetition scheduling and history, all three question types and
  scoring, answer withholding, quiz history/progress, cross-user isolation,
  RLS enforcement at the SQL level, chat grounding and history, missing-key
  503, SDK failure handling, unreadable output handling and usage accounting.

Existing suites are unchanged and continue to run against the same in-memory
PGlite database with every migration applied.

Final verification run:

- `node node_modules\vitest\vitest.mjs run` — **32 test files, 268 tests, all
  passing** (including 29 new AI Learning System tests and 9 text-extraction
  tests).
- `node node_modules\typescript\bin\tsc --noEmit` — no errors.
- `node node_modules\next\dist\bin\next build` — production build succeeds with
  all new routes present.

## Deployment (requires credentials and explicit approval)

Nothing has been pushed or applied to production.

1. **Back up** the production database (Supabase dashboard → Database → Backups,
   or `pg_dump`).
2. **Apply migrations in order** with the Supabase SQL editor, `psql` against
   the direct (port 5432) connection, or `supabase db push`:
   - `supabase/migrations/0022_whatsapp_material_submissions.sql`
   - `supabase/migrations/0023_ai_learning_system.sql`
3. **Create the private staging bucket** used by WhatsApp (if enabling it) and
   confirm the `materials` bucket policies are unchanged.
4. **Set server secrets** in the hosting environment (Vercel → Settings →
   Environment Variables), never as `NEXT_PUBLIC_*`:
   `AI_API_KEY`; optionally `AI_BASE_URL`, `AI_MODEL`, `AI_TIMEOUT_MS`,
   `AI_MAX_INPUT_CHARS`, `AI_CACHE_TTL_HOURS`; WhatsApp variables only
   if enabling that integration.
5. **Deploy** the application commit.
6. **Verify**: open an approved material as a student, generate topics, save a
   deck, review a card, take a quiz, ask a chat question, and confirm a second
   student cannot see the first student's decks/attempts. Check
   `ai_usage_events` has rows and that no lecture text is present in logs.

## Outstanding issues / limitations

- **WhatsApp live testing is blocked**: there are no Meta credentials or
  business account, so the webhook and media download are covered by unit
  tests and type/build checks only.
- **Production migrations are not applied**: `0022` and `0023` are prepared and
  verified in PGlite but require the deployment step above.
- **Legacy `.ppt`/`.doc`** are intentionally rejected; they must be re-saved as
  `.pptx`/`.docx`.
- **Scanned PDFs and videos** cannot be read by the AI provider directly
  (chat-completions APIs accept text and images), so those materials return
  an explanatory error asking for a text-based document or page images.
  There is no local OCR fallback in this feature.
- **Extraction cache is per server instance**; a cold instance re-parses the
  file once. Generated payloads also live in `ai_study_cache`, so users do not
  pay that cost repeatedly.
- **Quiz/explanation quality** depends on the lecture text and model; every
  response is validated and only real source references are kept.
