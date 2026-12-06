-- ---------------------------------------------------------------------------
-- AI Study Hub — Independent Learning Support
--
-- Extends the AI Learning System (0023) to allow topic-based study sessions
-- without requiring an uploaded material. Students can now study any topic
-- within their enrolled courses using the same flashcard, quiz, and chat
-- infrastructure.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Make material_id nullable in study_sessions to support independent topics
-- Add topic and difficulty columns for independent sessions
-- Note: study_sessions_profile_material_key (UNIQUE (profile_id, material_id))
-- is preserved because PostgreSQL treats NULLs as distinct in UNIQUE
-- constraints, so multiple independent sessions (material_id IS NULL) are
-- allowed while ON CONFLICT (profile_id, material_id) continues to work.
-- ---------------------------------------------------------------------------
ALTER TABLE public.study_sessions
  ALTER COLUMN material_id DROP NOT NULL;

ALTER TABLE public.study_sessions
  ADD COLUMN IF NOT EXISTS topic text;

ALTER TABLE public.study_sessions
  ADD COLUMN IF NOT EXISTS difficulty text NOT NULL DEFAULT 'medium'
    CHECK (difficulty IN ('easy', 'medium', 'hard'));

CREATE UNIQUE INDEX IF NOT EXISTS study_sessions_profile_course_topic_norm_idx
  ON public.study_sessions (profile_id, course_id, btrim(lower(topic)))
  WHERE material_id IS NULL AND topic IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Independent study topics table
-- Tracks each topic a learner has studied independently (without a material)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.independent_study_topics (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  course_id             uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  topic                 text NOT NULL CHECK (length(btrim(topic)) > 0),
  difficulty            text NOT NULL DEFAULT 'medium'
                          CHECK (difficulty IN ('easy', 'medium', 'hard')),
  explanations_count    integer NOT NULL DEFAULT 0 CHECK (explanations_count >= 0),
  flashcard_decks_count integer NOT NULL DEFAULT 0 CHECK (flashcard_decks_count >= 0),
  quiz_attempts_count   integer NOT NULL DEFAULT 0 CHECK (quiz_attempts_count >= 0),
  last_studied_at       timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS independent_study_topics_profile_course_topic_norm_idx
  ON public.independent_study_topics (profile_id, course_id, btrim(lower(topic)));

CREATE INDEX IF NOT EXISTS independent_study_topics_profile_idx
  ON public.independent_study_topics (profile_id, last_studied_at DESC);
CREATE INDEX IF NOT EXISTS independent_study_topics_course_idx
  ON public.independent_study_topics (course_id);

-- ---------------------------------------------------------------------------
-- Function: can_access_course_for_study(profile_id, course_id)
-- Returns true if the profile is enrolled in the course (student),
-- is a representative assigned to the course, or is an admin.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_access_course_for_study(
  p_profile_id uuid,
  p_course_id uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.course_enrollments e
    WHERE e.course_id = p_course_id
      AND e.student_id = p_profile_id
      AND e.enrolled_on <= current_date
      AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= current_date)
  )
  OR EXISTS (
    SELECT 1 FROM public.course_representatives cr
    WHERE cr.course_id = p_course_id
      AND cr.profile_id = p_profile_id
      AND cr.revoked_at IS NULL
  )
  OR public.is_admin();
$function$;

-- ---------------------------------------------------------------------------
-- Row Level Security for independent_study_topics
-- ---------------------------------------------------------------------------
ALTER TABLE public.independent_study_topics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS independent_study_topics_owner ON public.independent_study_topics;
CREATE POLICY independent_study_topics_owner ON public.independent_study_topics
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (
    profile_id = public.current_user_id()
    AND public.is_approved_user()
    AND public.can_access_course_for_study(profile_id, course_id)
  );

-- ---------------------------------------------------------------------------
-- Grant for application role
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.independent_study_topics TO classvault_app;

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS independent_study_topics_touch_updated_at ON public.independent_study_topics;
CREATE TRIGGER independent_study_topics_touch_updated_at
  BEFORE UPDATE ON public.independent_study_topics
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Extend flashcard_decks, quiz_attempts, and study_progress for independent sessions
-- ---------------------------------------------------------------------------
ALTER TABLE public.flashcard_decks
  ALTER COLUMN material_id DROP NOT NULL;

ALTER TABLE public.quiz_attempts
  ALTER COLUMN material_id DROP NOT NULL;

ALTER TABLE public.study_progress
  ALTER COLUMN material_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS study_progress_profile_session_key
  ON public.study_progress (profile_id, session_id);

-- ---------------------------------------------------------------------------
-- RLS policy update for study_sessions to allow independent sessions
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS study_sessions_owner ON public.study_sessions;
CREATE POLICY study_sessions_owner ON public.study_sessions
  FOR ALL USING (
    profile_id = public.current_user_id()
    AND (
      (material_id IS NOT NULL AND public.can_view_material(material_id))
      OR
      (material_id IS NULL AND public.can_access_course_for_study(profile_id, course_id))
    )
  )
  WITH CHECK (
    profile_id = public.current_user_id()
    AND public.is_approved_user()
    AND (
      (material_id IS NOT NULL AND public.can_view_material(material_id))
      OR
      (material_id IS NULL AND topic IS NOT NULL AND btrim(topic) <> ''
       AND public.can_access_course_for_study(profile_id, course_id))
    )
  );

-- ---------------------------------------------------------------------------
-- RLS policy for flashcard_decks - allow independent sessions via session_id
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS flashcard_decks_owner ON public.flashcard_decks;
CREATE POLICY flashcard_decks_owner ON public.flashcard_decks
  FOR ALL USING (
    profile_id = public.current_user_id()
    AND (
      (material_id IS NOT NULL AND public.can_view_material(material_id))
      OR
      (material_id IS NULL AND EXISTS (
        SELECT 1 FROM public.study_sessions s
        WHERE s.id = session_id
          AND s.profile_id = public.current_user_id()
          AND s.material_id IS NULL
          AND public.can_access_course_for_study(s.profile_id, s.course_id)
      ))
    )
  )
  WITH CHECK (
    profile_id = public.current_user_id()
    AND (
      (material_id IS NOT NULL AND public.can_view_material(material_id))
      OR
      (material_id IS NULL AND EXISTS (
        SELECT 1 FROM public.study_sessions s
        WHERE s.id = session_id
          AND s.profile_id = public.current_user_id()
          AND s.material_id IS NULL
          AND public.can_access_course_for_study(s.profile_id, s.course_id)
      ))
    )
  );

-- ---------------------------------------------------------------------------
-- RLS policy for quiz_attempts - allow independent sessions via session_id
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS quiz_attempts_owner ON public.quiz_attempts;
CREATE POLICY quiz_attempts_owner ON public.quiz_attempts
  FOR ALL USING (
    profile_id = public.current_user_id()
    AND (
      (material_id IS NOT NULL AND public.can_view_material(material_id))
      OR
      (material_id IS NULL AND EXISTS (
        SELECT 1 FROM public.study_sessions s
        WHERE s.id = session_id
          AND s.profile_id = public.current_user_id()
          AND s.material_id IS NULL
          AND public.can_access_course_for_study(s.profile_id, s.course_id)
      ))
    )
  )
  WITH CHECK (
    profile_id = public.current_user_id()
    AND (
      (material_id IS NOT NULL AND public.can_view_material(material_id))
      OR
      (material_id IS NULL AND EXISTS (
        SELECT 1 FROM public.study_sessions s
        WHERE s.id = session_id
          AND s.profile_id = public.current_user_id()
          AND s.material_id IS NULL
          AND public.can_access_course_for_study(s.profile_id, s.course_id)
      ))
    )
  );
