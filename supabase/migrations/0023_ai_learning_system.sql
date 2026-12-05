-- ---------------------------------------------------------------------------
-- AI Learning System
--
-- One study workspace per learner and material, plus the artefacts generated
-- inside it: topics, simplified explanations, flashcard decks and cards,
-- spaced-repetition reviews, quiz attempts and questions, chat history,
-- per-topic progress and a rolled-up progress row.
--
-- Authorization model
-- -------------------
-- Every row carries `profile_id` (or is reached through a row that does) and
-- the RLS policy compares it with `public.current_user_id()`. The browser
-- never supplies a profile id: the server sets the verified principal in the
-- transaction, exactly like the rest of ClassVault. Material visibility is
-- additionally checked by `public.can_view_material()` so a learner can never
-- build a study workspace around a pending or rejected upload.
--
-- New tables are granted to `classvault_app` explicitly because the blanket
-- grant in 0001 only covered the tables that existed at the time.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Study sessions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_sessions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id           uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  course_id             uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'archived')),
  source_fingerprint    text,
  topics_generated_at   timestamptz,
  last_activity_at      timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT study_sessions_profile_material_key UNIQUE (profile_id, material_id)
);

CREATE INDEX IF NOT EXISTS study_sessions_profile_idx
  ON public.study_sessions (profile_id, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS study_sessions_material_idx
  ON public.study_sessions (material_id);

-- ---------------------------------------------------------------------------
-- Extracted topics and subtopics
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_topics (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id            uuid NOT NULL REFERENCES public.study_sessions(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  position              integer NOT NULL CHECK (position >= 0),
  title                 text NOT NULL CHECK (length(btrim(title)) > 0),
  description           text NOT NULL DEFAULT '',
  difficulty            text NOT NULL DEFAULT 'medium'
                          CHECK (difficulty IN ('easy', 'medium', 'hard')),
  learning_objectives   jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtopics             jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_refs           jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT study_topics_session_position_key UNIQUE (session_id, position)
);

CREATE INDEX IF NOT EXISTS study_topics_session_idx
  ON public.study_topics (session_id, position);
CREATE INDEX IF NOT EXISTS study_topics_profile_idx
  ON public.study_topics (profile_id);

-- ---------------------------------------------------------------------------
-- Simplified explanations, one per topic and style
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_explanations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id              uuid NOT NULL REFERENCES public.study_topics(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind                  text NOT NULL DEFAULT 'overview'
                          CHECK (kind IN ('overview', 'simpler', 'example', 'steps',
                                          'define', 'why', 'summary')),
  content               text NOT NULL,
  terminology           jsonb NOT NULL DEFAULT '[]'::jsonb,
  real_world_examples   jsonb NOT NULL DEFAULT '[]'::jsonb,
  exam_points           jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary               text,
  source_refs           jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT study_explanations_topic_profile_kind_key
    UNIQUE (topic_id, profile_id, kind)
);

CREATE INDEX IF NOT EXISTS study_explanations_topic_idx
  ON public.study_explanations (topic_id, kind);
CREATE INDEX IF NOT EXISTS study_explanations_profile_idx
  ON public.study_explanations (profile_id);

-- ---------------------------------------------------------------------------
-- Flashcard decks
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id            uuid NOT NULL REFERENCES public.study_sessions(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id           uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  topic_id              uuid REFERENCES public.study_topics(id) ON DELETE SET NULL,
  name                  text NOT NULL CHECK (length(btrim(name)) > 0),
  difficulty            text NOT NULL DEFAULT 'medium'
                          CHECK (difficulty IN ('easy', 'medium', 'hard')),
  card_count            integer NOT NULL DEFAULT 0 CHECK (card_count >= 0),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS flashcard_decks_profile_idx
  ON public.flashcard_decks (profile_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS flashcard_decks_session_idx
  ON public.flashcard_decks (session_id);

CREATE TABLE IF NOT EXISTS public.flashcards (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id               uuid NOT NULL REFERENCES public.flashcard_decks(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  position              integer NOT NULL CHECK (position >= 0),
  front                 text NOT NULL CHECK (length(btrim(front)) > 0),
  back                  text NOT NULL CHECK (length(btrim(back)) > 0),
  example               text,
  source_ref            text,
  ease                  numeric(5, 2) NOT NULL DEFAULT 2.50 CHECK (ease >= 1.30 AND ease <= 3.00),
  interval_days         integer NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  repetitions           integer NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  due_at                timestamptz NOT NULL DEFAULT now(),
  times_seen            integer NOT NULL DEFAULT 0 CHECK (times_seen >= 0),
  times_correct         integer NOT NULL DEFAULT 0 CHECK (times_correct >= 0),
  last_result           text CHECK (last_result IN ('didnt_know', 'almost', 'knew')),
  last_reviewed_at      timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT flashcards_deck_position_key UNIQUE (deck_id, position)
);

CREATE INDEX IF NOT EXISTS flashcards_deck_idx
  ON public.flashcards (deck_id, position);
CREATE INDEX IF NOT EXISTS flashcards_profile_due_idx
  ON public.flashcards (profile_id, due_at);

CREATE TABLE IF NOT EXISTS public.flashcard_reviews (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id               uuid NOT NULL REFERENCES public.flashcards(id) ON DELETE CASCADE,
  deck_id               uuid NOT NULL REFERENCES public.flashcard_decks(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  result                text NOT NULL CHECK (result IN ('didnt_know', 'almost', 'knew')),
  previous_interval_days integer NOT NULL DEFAULT 0,
  new_interval_days     integer NOT NULL DEFAULT 0,
  reviewed_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS flashcard_reviews_profile_idx
  ON public.flashcard_reviews (profile_id, reviewed_at DESC);
CREATE INDEX IF NOT EXISTS flashcard_reviews_card_idx
  ON public.flashcard_reviews (card_id, reviewed_at DESC);

-- ---------------------------------------------------------------------------
-- Quiz attempts and questions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quiz_attempts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id            uuid NOT NULL REFERENCES public.study_sessions(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id           uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  topic_id              uuid REFERENCES public.study_topics(id) ON DELETE SET NULL,
  difficulty            text NOT NULL DEFAULT 'medium'
                          CHECK (difficulty IN ('easy', 'medium', 'hard')),
  question_types        jsonb NOT NULL DEFAULT '["mcq"]'::jsonb,
  question_count        integer NOT NULL CHECK (question_count > 0),
  score                 integer CHECK (score IS NULL OR score >= 0),
  max_score             integer NOT NULL CHECK (max_score > 0),
  status                text NOT NULL DEFAULT 'in_progress'
                          CHECK (status IN ('in_progress', 'submitted')),
  started_at            timestamptz NOT NULL DEFAULT now(),
  completed_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS quiz_attempts_profile_idx
  ON public.quiz_attempts (profile_id, started_at DESC);
CREATE INDEX IF NOT EXISTS quiz_attempts_session_idx
  ON public.quiz_attempts (session_id);

CREATE TABLE IF NOT EXISTS public.quiz_attempt_questions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id            uuid NOT NULL REFERENCES public.quiz_attempts(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  position              integer NOT NULL CHECK (position >= 0),
  kind                  text NOT NULL CHECK (kind IN ('mcq', 'true_false', 'short_answer')),
  question              text NOT NULL CHECK (length(btrim(question)) > 0),
  options               jsonb NOT NULL DEFAULT '[]'::jsonb,
  correct_answer        jsonb NOT NULL,
  explanation           text NOT NULL DEFAULT '',
  source_ref            text,
  student_answer        jsonb,
  is_correct            boolean,
  answered_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quiz_attempt_questions_attempt_position_key UNIQUE (attempt_id, position)
);

CREATE INDEX IF NOT EXISTS quiz_attempt_questions_attempt_idx
  ON public.quiz_attempt_questions (attempt_id, position);
CREATE INDEX IF NOT EXISTS quiz_attempt_questions_profile_idx
  ON public.quiz_attempt_questions (profile_id);

-- ---------------------------------------------------------------------------
-- Chat history
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_chat_messages (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id            uuid NOT NULL REFERENCES public.study_sessions(id) ON DELETE CASCADE,
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role                  text NOT NULL CHECK (role IN ('user', 'assistant')),
  content               text NOT NULL,
  lecture_content       text,
  extra_context         text,
  source_refs           jsonb NOT NULL DEFAULT '[]'::jsonb,
  interaction_id        text,
  -- The question and its answer are inserted in one transaction. `now()` would
  -- give both the same timestamp, so use the wall clock to keep the transcript
  -- in the order the learner actually saw it.
  created_at            timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS study_chat_messages_session_idx
  ON public.study_chat_messages (session_id, created_at ASC);
CREATE INDEX IF NOT EXISTS study_chat_messages_profile_idx
  ON public.study_chat_messages (profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Progress
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_topic_progress (
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  topic_id              uuid NOT NULL REFERENCES public.study_topics(id) ON DELETE CASCADE,
  completed             boolean NOT NULL DEFAULT false,
  last_viewed_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT study_topic_progress_pkey PRIMARY KEY (profile_id, topic_id)
);

CREATE INDEX IF NOT EXISTS study_topic_progress_topic_idx
  ON public.study_topic_progress (topic_id);

CREATE TABLE IF NOT EXISTS public.study_progress (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id           uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  session_id            uuid NOT NULL REFERENCES public.study_sessions(id) ON DELETE CASCADE,
  topics_studied        integer NOT NULL DEFAULT 0 CHECK (topics_studied >= 0),
  flashcards_reviewed   integer NOT NULL DEFAULT 0 CHECK (flashcards_reviewed >= 0),
  quizzes_taken         integer NOT NULL DEFAULT 0 CHECK (quizzes_taken >= 0),
  quiz_average          numeric(5, 2) NOT NULL DEFAULT 0
                          CHECK (quiz_average >= 0 AND quiz_average <= 100),
  last_studied_at       timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT study_progress_profile_material_key UNIQUE (profile_id, material_id)
);

CREATE INDEX IF NOT EXISTS study_progress_profile_idx
  ON public.study_progress (profile_id, last_studied_at DESC);

-- ---------------------------------------------------------------------------
-- AI response cache and usage accounting
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_study_cache (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id           uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  cache_key             text NOT NULL,
  payload               jsonb NOT NULL,
  expires_at            timestamptz NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_study_cache_key_key UNIQUE (cache_key)
);

CREATE INDEX IF NOT EXISTS ai_study_cache_material_idx
  ON public.ai_study_cache (material_id, expires_at);

CREATE TABLE IF NOT EXISTS public.ai_usage_events (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id           uuid REFERENCES public.materials(id) ON DELETE SET NULL,
  operation             text NOT NULL,
  model                 text NOT NULL,
  input_chars           integer NOT NULL DEFAULT 0 CHECK (input_chars >= 0),
  output_chars          integer NOT NULL DEFAULT 0 CHECK (output_chars >= 0),
  duration_ms           integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  success               boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_usage_events_profile_idx
  ON public.ai_usage_events (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_events_material_idx
  ON public.ai_usage_events (material_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS study_sessions_touch_updated_at ON public.study_sessions;
CREATE TRIGGER study_sessions_touch_updated_at BEFORE UPDATE ON public.study_sessions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS flashcard_decks_touch_updated_at ON public.flashcard_decks;
CREATE TRIGGER flashcard_decks_touch_updated_at BEFORE UPDATE ON public.flashcard_decks
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS flashcards_touch_updated_at ON public.flashcards;
CREATE TRIGGER flashcards_touch_updated_at BEFORE UPDATE ON public.flashcards
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS study_progress_touch_updated_at ON public.study_progress;
CREATE TRIGGER study_progress_touch_updated_at BEFORE UPDATE ON public.study_progress
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE public.study_sessions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_topics            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_explanations      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_reviews       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempt_questions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_chat_messages     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_topic_progress    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_progress          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_study_cache          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_events         ENABLE ROW LEVEL SECURITY;

-- Study sessions: the owner only, and only for material they may read.
DROP POLICY IF EXISTS study_sessions_owner ON public.study_sessions;
CREATE POLICY study_sessions_owner ON public.study_sessions
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (
    profile_id = public.current_user_id()
    AND public.is_approved_user()
    AND public.can_view_material(material_id)
  );

-- Topics and explanations: the owner only.
DROP POLICY IF EXISTS study_topics_owner ON public.study_topics;
CREATE POLICY study_topics_owner ON public.study_topics
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS study_explanations_owner ON public.study_explanations;
CREATE POLICY study_explanations_owner ON public.study_explanations
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Flashcard decks, cards and reviews: the owner only.
DROP POLICY IF EXISTS flashcard_decks_owner ON public.flashcard_decks;
CREATE POLICY flashcard_decks_owner ON public.flashcard_decks
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS flashcards_owner ON public.flashcards;
CREATE POLICY flashcards_owner ON public.flashcards
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS flashcard_reviews_owner ON public.flashcard_reviews;
CREATE POLICY flashcard_reviews_owner ON public.flashcard_reviews
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Quiz attempts and questions: the owner only. Answers are never exposed by
-- the service before submission, but the policy still prevents cross-user reads.
DROP POLICY IF EXISTS quiz_attempts_owner ON public.quiz_attempts;
CREATE POLICY quiz_attempts_owner ON public.quiz_attempts
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS quiz_attempt_questions_owner ON public.quiz_attempt_questions;
CREATE POLICY quiz_attempt_questions_owner ON public.quiz_attempt_questions
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Chat history: the owner only.
DROP POLICY IF EXISTS study_chat_messages_owner ON public.study_chat_messages;
CREATE POLICY study_chat_messages_owner ON public.study_chat_messages
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Progress: the owner only.
DROP POLICY IF EXISTS study_topic_progress_owner ON public.study_topic_progress;
CREATE POLICY study_topic_progress_owner ON public.study_topic_progress
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS study_progress_owner ON public.study_progress;
CREATE POLICY study_progress_owner ON public.study_progress
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Cache entries are shared between learners who may read the same material.
-- Reading again still goes through the service, which authorises the material
-- first; this policy is the data-layer backstop.
DROP POLICY IF EXISTS ai_study_cache_visible ON public.ai_study_cache;
CREATE POLICY ai_study_cache_visible ON public.ai_study_cache
  FOR SELECT USING (public.current_user_id() IS NOT NULL
                    AND public.can_view_material(material_id));

DROP POLICY IF EXISTS ai_study_cache_write ON public.ai_study_cache;
CREATE POLICY ai_study_cache_write ON public.ai_study_cache
  FOR INSERT WITH CHECK (public.current_user_id() IS NOT NULL
                         AND public.can_view_material(material_id));

DROP POLICY IF EXISTS ai_study_cache_update ON public.ai_study_cache;
CREATE POLICY ai_study_cache_update ON public.ai_study_cache
  FOR UPDATE USING (public.current_user_id() IS NOT NULL)
  WITH CHECK (public.current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS ai_study_cache_delete ON public.ai_study_cache;
CREATE POLICY ai_study_cache_delete ON public.ai_study_cache
  FOR DELETE USING (public.current_user_id() IS NOT NULL);

-- Usage events: the owner may append; administrators may read the audit.
DROP POLICY IF EXISTS ai_usage_events_insert_own ON public.ai_usage_events;
CREATE POLICY ai_usage_events_insert_own ON public.ai_usage_events
  FOR INSERT WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS ai_usage_events_select_admin ON public.ai_usage_events;
CREATE POLICY ai_usage_events_select_admin ON public.ai_usage_events
  FOR SELECT USING (profile_id = public.current_user_id() OR public.is_admin());

-- ---------------------------------------------------------------------------
-- Grants for the application role
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_sessions         TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_topics           TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_explanations     TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.flashcard_decks        TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.flashcards             TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.flashcard_reviews      TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quiz_attempts          TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quiz_attempt_questions TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_chat_messages    TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_topic_progress   TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_progress         TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_study_cache         TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_usage_events        TO classvault_app;
