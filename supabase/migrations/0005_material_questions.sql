-- ---------------------------------------------------------------------------
-- Material questions and answers
--
-- Students may ask a question on an approved material. Course representatives
-- (for the material's course) and administrators answer it, and can mark the
-- question resolved. Authors and administrators can remove content.
--
-- The service layer enforces the workflow; these policies are the database
-- backstop and are written in terms of the existing material visibility helpers.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.material_questions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id  uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  author_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body         text NOT NULL,
  is_resolved  boolean NOT NULL DEFAULT false,
  resolved_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT material_questions_body_check
    CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  CONSTRAINT material_questions_resolved_check
    CHECK (
      (is_resolved = false AND resolved_by IS NULL AND resolved_at IS NULL)
      OR (is_resolved = true AND resolved_at IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.material_answers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id  uuid NOT NULL REFERENCES public.material_questions(id) ON DELETE CASCADE,
  author_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT material_answers_body_check
    CHECK (length(btrim(body)) BETWEEN 1 AND 4000)
);

CREATE INDEX IF NOT EXISTS material_questions_material_idx
  ON public.material_questions (material_id, created_at DESC);
CREATE INDEX IF NOT EXISTS material_questions_author_idx
  ON public.material_questions (author_id);
CREATE INDEX IF NOT EXISTS material_questions_unresolved_idx
  ON public.material_questions (material_id) WHERE is_resolved = false;

CREATE INDEX IF NOT EXISTS material_answers_question_idx
  ON public.material_answers (question_id, created_at ASC);
CREATE INDEX IF NOT EXISTS material_answers_author_idx
  ON public.material_answers (author_id);

DROP TRIGGER IF EXISTS material_questions_touch_updated_at ON public.material_questions;
CREATE TRIGGER material_questions_touch_updated_at
  BEFORE UPDATE ON public.material_questions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS material_answers_touch_updated_at ON public.material_answers;
CREATE TRIGGER material_answers_touch_updated_at
  BEFORE UPDATE ON public.material_answers
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- May the caller manage questions on this material? Administrators manage any
-- material; a representative only manages the courses they currently represent.
CREATE OR REPLACE FUNCTION public.can_manage_material_questions(p_material_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_admin()
      OR (
        public.is_course_rep()
        AND EXISTS (
          SELECT 1
            FROM public.materials m
           WHERE m.id = p_material_id
             AND public.is_representative_for(m.course_id)
        )
      )
$$;

-- Questions inherit the visibility of their material. This helper is used by
-- the answers policy so it does not need to repeat the nested predicates.
CREATE OR REPLACE FUNCTION public.can_view_question(p_question_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.material_questions q
     WHERE q.id = p_question_id
       AND public.can_view_material(q.material_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.can_manage_question(p_question_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.material_questions q
     WHERE q.id = p_question_id
       AND public.can_manage_material_questions(q.material_id)
  )
$$;

ALTER TABLE public.material_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_answers ENABLE ROW LEVEL SECURITY;

-- Anyone who can see the material can read its questions. Questions are only
-- attached to approved materials, so pending submissions stay private.
DROP POLICY IF EXISTS material_questions_select ON public.material_questions;
CREATE POLICY material_questions_select ON public.material_questions
  FOR SELECT USING (public.can_view_material(material_id));

-- A signed-in user may ask a question on an approved material they can see.
DROP POLICY IF EXISTS material_questions_insert ON public.material_questions;
CREATE POLICY material_questions_insert ON public.material_questions
  FOR INSERT WITH CHECK (
    author_id = public.current_user_id()
    AND public.current_user_id() IS NOT NULL
    AND public.can_view_material(material_id)
    AND EXISTS (
      SELECT 1
        FROM public.materials m
       WHERE m.id = material_id
         AND m.status = 'approved'
    )
  );

-- Only an administrator, or a representative for the material's course, may
-- mark a question resolved or reopen it.
DROP POLICY IF EXISTS material_questions_update_manage ON public.material_questions;
CREATE POLICY material_questions_update_manage ON public.material_questions
  FOR UPDATE USING (public.can_manage_question(id))
  WITH CHECK (public.can_manage_question(id));

-- The person who asked may remove their own question. Administrators may
-- remove any question. Answers are removed by the foreign key cascade.
DROP POLICY IF EXISTS material_questions_delete_author_or_admin ON public.material_questions;
CREATE POLICY material_questions_delete_author_or_admin ON public.material_questions
  FOR DELETE USING (
    author_id = public.current_user_id() OR public.is_admin()
  );

-- Answers follow the question's visibility.
DROP POLICY IF EXISTS material_answers_select ON public.material_answers;
CREATE POLICY material_answers_select ON public.material_answers
  FOR SELECT USING (public.can_view_question(question_id));

-- Only a representative for the course, or an administrator, may answer.
DROP POLICY IF EXISTS material_answers_insert ON public.material_answers;
CREATE POLICY material_answers_insert ON public.material_answers
  FOR INSERT WITH CHECK (
    author_id = public.current_user_id()
    AND public.current_user_id() IS NOT NULL
    AND public.can_manage_question(question_id)
  );

-- The answer author may remove their own answer; administrators may remove any.
DROP POLICY IF EXISTS material_answers_delete_author_or_admin ON public.material_answers;
CREATE POLICY material_answers_delete_author_or_admin ON public.material_answers
  FOR DELETE USING (
    author_id = public.current_user_id() OR public.is_admin()
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.material_questions TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.material_answers TO classvault_app;
GRANT EXECUTE ON FUNCTION public.can_manage_material_questions(uuid) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.can_view_question(uuid) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.can_manage_question(uuid) TO classvault_app;
