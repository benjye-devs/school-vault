-- ---------------------------------------------------------------------------
-- Multi-school tenancy foundation (backward compatible).
--
-- Adds a first-class school/tenant boundary and scopes core academic +
-- attendance data by school. Existing data is backfilled to the default
-- GCTU school so current records continue to work.
--
-- Notes:
-- - Tenant identity is derived from the authenticated profile's school_id.
-- - RLS and SECURITY DEFINER helpers enforce school isolation.
-- - Global index-number uniqueness is preserved for backward-compatible login;
--   approved-student lists are scoped per school.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  short_name text,
  abbreviation text,
  address text,
  email text,
  phone text,
  website text,
  country text,
  academic_year text,
  logo_path text,
  level_structure text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schools_slug_check CHECK (slug = lower(btrim(slug)) AND slug <> ''),
  CONSTRAINT schools_name_check CHECK (length(btrim(name)) > 0)
);

DROP TRIGGER IF EXISTS schools_touch_updated_at ON public.schools;
CREATE TRIGGER schools_touch_updated_at BEFORE UPDATE ON public.schools
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.school_programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT school_programmes_unique UNIQUE (school_id, name),
  CONSTRAINT school_programmes_name_check CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.school_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT school_departments_unique UNIQUE (school_id, name),
  CONSTRAINT school_departments_name_check CHECK (length(btrim(name)) > 0)
);

CREATE INDEX IF NOT EXISTS school_programmes_school_idx ON public.school_programmes (school_id, sort_order, name);
CREATE INDEX IF NOT EXISTS school_departments_school_idx ON public.school_departments (school_id, sort_order, name);

INSERT INTO public.schools (id, slug, name, short_name, abbreviation, country, academic_year, level_structure)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'gctu',
  'Ghana Communication Technology University',
  'GCTU',
  'GCTU',
  'Ghana',
  NULL,
  '100,200,300,400'
)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    short_name = COALESCE(public.schools.short_name, EXCLUDED.short_name),
    abbreviation = COALESCE(public.schools.abbreviation, EXCLUDED.abbreviation);

-- Tenant columns (nullable for backfill, then enforced).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.approved_students ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.course_representatives ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.course_enrollments ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.materials ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.material_folders ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.material_requests ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.material_questions ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.material_answers ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.timetables ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.student_timetable_uploads ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.student_timetable_entries ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.assignments ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.assignment_attachments ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.attendance_sessions ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.attendance_qr_tokens ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.download_events ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.material_views ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.bookmarks ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.whatsapp_material_submissions ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.telegram_account_links ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.telegram_link_codes ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.telegram_bot_states ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.study_sessions ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.study_topics ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.study_explanations ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.flashcard_decks ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.flashcard_reviews ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.quiz_attempts ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.quiz_attempt_questions ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.study_chat_messages ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.study_topic_progress ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.study_progress ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.ai_study_cache ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.ai_usage_events ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.independent_study_topics ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);

-- Backfill existing data to default GCTU school.
UPDATE public.profiles SET school_id = '00000000-0000-0000-0000-000000000001' WHERE school_id IS NULL;
UPDATE public.approved_students SET school_id = '00000000-0000-0000-0000-000000000001' WHERE school_id IS NULL;
UPDATE public.courses SET school_id = '00000000-0000-0000-0000-000000000001' WHERE school_id IS NULL;
UPDATE public.course_representatives cr SET school_id = c.school_id FROM public.courses c WHERE cr.course_id = c.id AND cr.school_id IS NULL;
UPDATE public.course_enrollments ce SET school_id = c.school_id FROM public.courses c WHERE ce.course_id = c.id AND ce.school_id IS NULL;
UPDATE public.materials m SET school_id = c.school_id FROM public.courses c WHERE m.course_id = c.id AND m.school_id IS NULL;
UPDATE public.material_folders mf SET school_id = c.school_id FROM public.courses c WHERE mf.course_id = c.id AND mf.school_id IS NULL;
UPDATE public.material_requests mr SET school_id = COALESCE(c.school_id, p.school_id, '00000000-0000-0000-0000-000000000001')
  FROM public.material_requests target
  LEFT JOIN public.profiles p ON p.id = target.requester_id
  LEFT JOIN public.courses c ON c.id = target.course_id
  WHERE target.id = mr.id AND mr.school_id IS NULL;
UPDATE public.material_questions q SET school_id = m.school_id FROM public.materials m WHERE q.material_id = m.id AND q.school_id IS NULL;
UPDATE public.material_answers a SET school_id = q.school_id FROM public.material_questions q WHERE a.question_id = q.id AND a.school_id IS NULL;
UPDATE public.timetables t SET school_id = COALESCE(p.school_id, '00000000-0000-0000-0000-000000000001') FROM public.profiles p WHERE t.uploaded_by = p.id AND t.school_id IS NULL;
UPDATE public.student_timetable_uploads u SET school_id = p.school_id FROM public.profiles p WHERE u.profile_id = p.id AND u.school_id IS NULL;
UPDATE public.student_timetable_entries e SET school_id = p.school_id FROM public.profiles p WHERE e.profile_id = p.id AND e.school_id IS NULL;
UPDATE public.assignments a SET school_id = c.school_id FROM public.courses c WHERE a.course_id = c.id AND a.school_id IS NULL;
UPDATE public.assignment_attachments aa SET school_id = a.school_id FROM public.assignments a WHERE aa.assignment_id = a.id AND aa.school_id IS NULL;
UPDATE public.attendance_sessions s SET school_id = c.school_id FROM public.courses c WHERE s.course_id = c.id AND s.school_id IS NULL;
UPDATE public.attendance_records r SET school_id = s.school_id FROM public.attendance_sessions s WHERE r.session_id = s.id AND r.school_id IS NULL;
UPDATE public.attendance_qr_tokens t SET school_id = s.school_id FROM public.attendance_sessions s WHERE t.session_id = s.id AND t.school_id IS NULL;
UPDATE public.audit_logs al SET school_id = p.school_id FROM public.profiles p WHERE al.actor_id = p.id AND al.school_id IS NULL;
UPDATE public.audit_logs SET school_id = '00000000-0000-0000-0000-000000000001' WHERE school_id IS NULL;
UPDATE public.notifications n SET school_id = p.school_id FROM public.profiles p WHERE n.recipient_id = p.id AND n.school_id IS NULL;
UPDATE public.download_events d SET school_id = m.school_id FROM public.materials m WHERE d.material_id = m.id AND d.school_id IS NULL;
UPDATE public.material_views v SET school_id = m.school_id FROM public.materials m WHERE v.material_id = m.id AND v.school_id IS NULL;
UPDATE public.bookmarks b SET school_id = m.school_id FROM public.materials m WHERE b.material_id = m.id AND b.school_id IS NULL;
UPDATE public.whatsapp_material_submissions w SET school_id = c.school_id FROM public.courses c WHERE COALESCE(w.approved_course_id, w.proposed_course_id) = c.id AND w.school_id IS NULL;
UPDATE public.telegram_account_links t SET school_id = p.school_id FROM public.profiles p WHERE t.profile_id = p.id AND t.school_id IS NULL;
UPDATE public.telegram_link_codes t SET school_id = p.school_id FROM public.profiles p WHERE t.profile_id = p.id AND t.school_id IS NULL;
UPDATE public.telegram_bot_states t SET school_id = p.school_id FROM public.profiles p WHERE t.profile_id = p.id AND t.school_id IS NULL;
UPDATE public.study_sessions s SET school_id = p.school_id FROM public.profiles p WHERE s.profile_id = p.id AND s.school_id IS NULL;
UPDATE public.study_topics t SET school_id = s.school_id FROM public.study_sessions s WHERE t.session_id = s.id AND t.school_id IS NULL;
UPDATE public.study_explanations e SET school_id = t.school_id FROM public.study_topics t WHERE e.topic_id = t.id AND e.school_id IS NULL;
UPDATE public.flashcard_decks d SET school_id = s.school_id FROM public.study_sessions s WHERE d.session_id = s.id AND d.school_id IS NULL;
UPDATE public.flashcards f SET school_id = d.school_id FROM public.flashcard_decks d WHERE f.deck_id = d.id AND f.school_id IS NULL;
UPDATE public.flashcard_reviews r SET school_id = p.school_id FROM public.profiles p WHERE r.profile_id = p.id AND r.school_id IS NULL;
UPDATE public.quiz_attempts q SET school_id = s.school_id FROM public.study_sessions s WHERE q.session_id = s.id AND q.school_id IS NULL;
UPDATE public.quiz_attempt_questions q SET school_id = a.school_id FROM public.quiz_attempts a WHERE q.attempt_id = a.id AND q.school_id IS NULL;
UPDATE public.study_chat_messages m SET school_id = s.school_id FROM public.study_sessions s WHERE m.session_id = s.id AND m.school_id IS NULL;
UPDATE public.study_topic_progress pgr SET school_id = t.school_id FROM public.study_topics t WHERE pgr.topic_id = t.id AND pgr.school_id IS NULL;
UPDATE public.study_progress pgr SET school_id = p.school_id FROM public.profiles p WHERE pgr.profile_id = p.id AND pgr.school_id IS NULL;
UPDATE public.ai_study_cache c SET school_id = '00000000-0000-0000-0000-000000000001' WHERE c.school_id IS NULL;
UPDATE public.ai_usage_events e SET school_id = p.school_id FROM public.profiles p WHERE e.profile_id = p.id AND e.school_id IS NULL;
UPDATE public.independent_study_topics t SET school_id = p.school_id FROM public.profiles p WHERE t.profile_id = p.id AND t.school_id IS NULL;

-- Enforce NOT NULL on core tenant tables.
ALTER TABLE public.profiles ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.approved_students ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.courses ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.course_representatives ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.course_enrollments ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.materials ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.assignments ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.attendance_sessions ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.attendance_records ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.attendance_qr_tokens ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.audit_logs ALTER COLUMN school_id SET NOT NULL;

-- Helpful indexes.
CREATE INDEX IF NOT EXISTS profiles_school_idx ON public.profiles (school_id);
CREATE INDEX IF NOT EXISTS approved_students_school_idx ON public.approved_students (school_id, index_number);
CREATE INDEX IF NOT EXISTS courses_school_idx ON public.courses (school_id);
CREATE INDEX IF NOT EXISTS course_reps_school_idx ON public.course_representatives (school_id, course_id);
CREATE INDEX IF NOT EXISTS enrollments_school_idx ON public.course_enrollments (school_id, course_id);
CREATE INDEX IF NOT EXISTS materials_school_idx ON public.materials (school_id, course_id);
CREATE INDEX IF NOT EXISTS assignments_school_idx ON public.assignments (school_id, course_id);
CREATE INDEX IF NOT EXISTS attendance_sessions_school_idx ON public.attendance_sessions (school_id, course_id, session_date DESC);
CREATE INDEX IF NOT EXISTS attendance_records_school_idx ON public.attendance_records (school_id, session_id);
CREATE INDEX IF NOT EXISTS audit_logs_school_idx ON public.audit_logs (school_id, created_at DESC);

-- Scope approved-student identity by school (global profiles.index_number remains unique for login compatibility).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'approved_students_school_index_number_key') THEN
    ALTER TABLE public.approved_students ADD CONSTRAINT approved_students_school_index_number_key UNIQUE (school_id, index_number);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Tenant helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_school_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.school_id
    FROM public.profiles p
   WHERE p.id = public.current_user_id()
$$;

CREATE OR REPLACE FUNCTION public.same_school(p_school_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_school_id IS NOT NULL AND p_school_id = public.current_school_id()
$$;

-- Admin means school-admin (or legacy admin) within same school.
CREATE OR REPLACE FUNCTION public.is_school_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', false)
$$;

-- Keep name used across existing policies/functions.
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT public.is_school_admin()
$$;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_platform_admin boolean NOT NULL DEFAULT false;

-- Platform administrators are created only by the provisioning script and can
-- never be self-assigned through the web. School admins are not platform admins.
CREATE OR REPLACE FUNCTION public.is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(
    (SELECT p.is_platform_admin
       FROM public.profiles p
      WHERE p.id = public.current_user_id()),
    false
  )
$$;

CREATE OR REPLACE FUNCTION public.is_approved_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = public.current_user_id()
       AND p.school_id IS NOT NULL
       AND p.account_status = 'active'
       AND p.registration_status = 'approved'
  )
$$;

-- Replace representative check to enforce same school.
CREATE OR REPLACE FUNCTION public.is_representative_for(p_course_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.course_representatives cr
      JOIN public.courses c ON c.id = cr.course_id
     WHERE cr.profile_id = public.current_user_id()
       AND cr.course_id = p_course_id
       AND cr.revoked_at IS NULL
       AND c.school_id = public.current_school_id()
       AND cr.school_id = c.school_id
  )
$$;

CREATE OR REPLACE FUNCTION public.can_manage_course_attendance(p_course_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.courses c
     WHERE c.id = p_course_id
       AND c.school_id = public.current_school_id()
       AND (public.is_admin() OR (public.is_course_rep() AND public.is_representative_for(p_course_id)))
  )
$$;

CREATE OR REPLACE FUNCTION public.can_manage_attendance_record(p_session_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.attendance_sessions s
      JOIN public.courses c ON c.id = s.course_id
     WHERE s.id = p_session_id
       AND s.school_id = public.current_school_id()
       AND c.school_id = s.school_id
       AND (public.is_admin() OR (public.is_course_rep() AND public.is_representative_for(s.course_id)))
  )
$$;

-- Scoped directory views/functions.
CREATE OR REPLACE VIEW public.profile_directory AS
  SELECT p.id, p.display_name, p.role
    FROM public.profiles p
   WHERE p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND p.school_id = public.current_school_id();

CREATE OR REPLACE FUNCTION public.attendance_student_directory()
RETURNS TABLE (id uuid, index_number text, display_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.current_user_id() IS NULL THEN
    RAISE EXCEPTION 'the attendance directory requires a signed-in account'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT p.id, p.index_number, p.display_name
      FROM public.profiles p
     WHERE p.role = 'student'
       AND p.account_status = 'active'
       AND p.registration_status = 'approved'
       AND p.school_id = public.current_school_id()
       AND (
         public.is_admin()
         OR public.is_course_rep()
         OR p.id = public.current_user_id()
       )
     ORDER BY p.index_number ASC;
END $$;
GRANT EXECUTE ON FUNCTION public.attendance_student_directory() TO classvault_app;

CREATE OR REPLACE FUNCTION public.has_own_attendance_record(p_session_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.attendance_records r
      JOIN public.attendance_sessions s ON s.id = r.session_id
     WHERE r.session_id = p_session_id
       AND r.student_id = public.current_user_id()
       AND s.school_id = public.current_school_id()
  )
$$;
GRANT EXECUTE ON FUNCTION public.has_own_attendance_record(uuid) TO classvault_app;

CREATE OR REPLACE FUNCTION public.is_eligible_for_code_attendance(p_student_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = p_student_id
       AND p.role = 'student'
       AND p.account_status = 'active'
       AND p.registration_status = 'approved'
       AND p.school_id = public.current_school_id()
  )
$$;
GRANT EXECUTE ON FUNCTION public.is_eligible_for_code_attendance(uuid) TO classvault_app;

ALTER TABLE public.settings ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);

-- Backfill settings to GCTU school and make per-school unique.
UPDATE public.settings SET school_id = '00000000-0000-0000-0000-000000000001' WHERE school_id IS NULL;
ALTER TABLE public.settings ALTER COLUMN school_id SET NOT NULL;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_pkey') THEN
    ALTER TABLE public.settings DROP CONSTRAINT settings_pkey;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_school_key_unique') THEN
    ALTER TABLE public.settings ADD CONSTRAINT settings_school_key_unique UNIQUE (school_id, key);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS settings_school_idx ON public.settings (school_id);

-- School settings RLS
ALTER TABLE public.schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_programmes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_departments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS schools_select ON public.schools;
CREATE POLICY schools_select ON public.schools
  FOR SELECT USING (
    id = public.current_school_id()
    OR public.is_platform_admin()
    OR current_setting('app.allow_auth', true) = '1'
  );
DROP POLICY IF EXISTS schools_insert_platform ON public.schools;
CREATE POLICY schools_insert_platform ON public.schools FOR INSERT WITH CHECK (public.is_platform_admin() OR public.is_trusted_server());
DROP POLICY IF EXISTS schools_update_admin ON public.schools;
CREATE POLICY schools_update_admin ON public.schools FOR UPDATE
  USING (public.is_platform_admin() OR (public.is_admin() AND id = public.current_school_id()))
  WITH CHECK (public.is_platform_admin() OR (public.is_admin() AND id = public.current_school_id()));

DROP POLICY IF EXISTS school_programmes_select ON public.school_programmes;
CREATE POLICY school_programmes_select ON public.school_programmes FOR SELECT
  USING (school_id = public.current_school_id() OR public.is_platform_admin() OR current_setting('app.allow_auth', true) = '1');
DROP POLICY IF EXISTS school_programmes_write ON public.school_programmes;
CREATE POLICY school_programmes_write ON public.school_programmes FOR ALL
  USING (public.is_platform_admin() OR (public.is_admin() AND school_id = public.current_school_id()))
  WITH CHECK (public.is_platform_admin() OR (public.is_admin() AND school_id = public.current_school_id()));

DROP POLICY IF EXISTS school_departments_select ON public.school_departments;
CREATE POLICY school_departments_select ON public.school_departments FOR SELECT
  USING (school_id = public.current_school_id() OR public.is_platform_admin() OR current_setting('app.allow_auth', true) = '1');
DROP POLICY IF EXISTS school_departments_write ON public.school_departments;
CREATE POLICY school_departments_write ON public.school_departments FOR ALL
  USING (public.is_platform_admin() OR (public.is_admin() AND school_id = public.current_school_id()))
  WITH CHECK (public.is_platform_admin() OR (public.is_admin() AND school_id = public.current_school_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.schools TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_programmes TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_departments TO classvault_app;

-- ---------------------------------------------------------------------------
-- Auth functions (school-aware)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.resolve_session(text);
CREATE FUNCTION public.resolve_session(p_token_hash text)
RETURNS TABLE (
  profile_id            uuid,
  index_number          text,
  display_name          text,
  role                  public.profile_role,
  account_status        public.account_status,
  registration_status   public.registration_status,
  rejection_reason      text,
  must_change_password  boolean,
  school_id             uuid,
  school_name           text,
  school_short_name     text,
  school_abbreviation   text,
  school_logo_path      text,
  expires_at            timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.index_number, p.display_name, p.role, p.account_status,
         p.registration_status, p.rejection_reason, p.must_change_password,
         p.school_id, s.name, s.short_name, s.abbreviation, s.logo_path,
         sess.expires_at
    FROM public.sessions sess
    JOIN public.profiles p ON p.id = sess.profile_id
    JOIN public.schools s ON s.id = p.school_id
   WHERE sess.token_hash = p_token_hash
     AND sess.expires_at > now()
     AND p.account_status = 'active'
     AND s.is_active = true
$$;

DROP FUNCTION IF EXISTS public.fetch_login_record(text);
CREATE FUNCTION public.fetch_login_record(p_index_number text)
RETURNS TABLE (
  profile_id            uuid,
  index_number          text,
  display_name          text,
  password_hash         text,
  role                  public.profile_role,
  account_status        public.account_status,
  registration_status   public.registration_status,
  rejection_reason      text,
  must_change_password  boolean,
  school_id             uuid,
  school_name           text,
  school_short_name     text,
  school_abbreviation   text,
  school_logo_path      text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'authentication lookup not permitted' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT p.id, p.index_number, p.display_name, p.password_hash, p.role,
         p.account_status, p.registration_status, p.rejection_reason,
         p.must_change_password, p.school_id, s.name, s.short_name,
         s.abbreviation, s.logo_path
    FROM public.profiles p
    JOIN public.schools s ON s.id = p.school_id
   WHERE p.index_number = upper(btrim(p_index_number));
END $$;

-- Registration now requires a school. Existing GCTU default is used when omitted for backward compat.
DROP FUNCTION IF EXISTS public.register_student(text, text, text, text, text, text);
CREATE FUNCTION public.register_student(
  p_index_number text,
  p_password_hash text,
  p_display_name text,
  p_email text,
  p_programme text DEFAULT NULL,
  p_level text DEFAULT NULL,
  p_school_id uuid DEFAULT NULL
)
RETURNS TABLE (profile_id uuid, registration_status public.registration_status)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_approved public.approved_students%ROWTYPE;
  v_has_approval boolean := false;
  v_profile_id uuid;
  v_registration_status public.registration_status := 'pending'::public.registration_status;
  v_index_number text := upper(btrim(coalesce(p_index_number, '')));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_constraint text;
  v_school_id uuid := COALESCE(p_school_id, '00000000-0000-0000-0000-000000000001'::uuid);
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'registration not permitted' USING ERRCODE = '42501';
  END IF;
  IF v_email = '' THEN
    RAISE EXCEPTION 'EMAIL_REQUIRED' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.schools s WHERE s.id = v_school_id AND s.is_active = true) THEN
    RAISE EXCEPTION 'SCHOOL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_approved
    FROM public.approved_students
   WHERE index_number = v_index_number AND school_id = v_school_id
   FOR UPDATE;
  v_has_approval := FOUND;

  IF v_has_approval THEN
    IF NOT v_approved.approved THEN RAISE EXCEPTION 'APPROVAL_REVOKED' USING ERRCODE = 'P0002'; END IF;
    IF v_approved.claimed_at IS NOT NULL THEN RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002'; END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE index_number = v_index_number) THEN
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION 'EMAIL_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END IF;

  BEGIN
    INSERT INTO public.profiles (
      index_number, display_name, email, programme, level,
      role, registration_status, password_hash, approved_student_id, school_id
    ) VALUES (
      v_index_number,
      coalesce(nullif(btrim(p_display_name), ''), v_approved.full_name, v_index_number),
      v_email,
      nullif(btrim(coalesce(p_programme, '')), ''),
      nullif(btrim(coalesce(p_level, '')), ''),
      'student',
      v_registration_status,
      p_password_hash,
      CASE WHEN v_has_approval THEN v_approved.id ELSE NULL END,
      v_school_id
    ) RETURNING id INTO v_profile_id;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint LIKE '%email%' THEN RAISE EXCEPTION 'EMAIL_ALREADY_REGISTERED' USING ERRCODE = 'P0002'; END IF;
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END;

  IF v_has_approval THEN
    UPDATE public.approved_students SET claimed_at = now() WHERE id = v_approved.id;
  END IF;
  RETURN QUERY SELECT v_profile_id, v_registration_status;
END $$;

GRANT EXECUTE ON FUNCTION public.resolve_session(text) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.fetch_login_record(text) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.register_student(text, text, text, text, text, text, uuid) TO classvault_app;
-- Backward-compatible signature
CREATE OR REPLACE FUNCTION public.register_student(
  p_index_number text, p_password_hash text, p_display_name text, p_email text,
  p_programme text DEFAULT NULL, p_level text DEFAULT NULL
) RETURNS TABLE (profile_id uuid, registration_status public.registration_status)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT * FROM public.register_student($1,$2,$3,$4,$5,$6,'00000000-0000-0000-0000-000000000001'::uuid);
$$;
GRANT EXECUTE ON FUNCTION public.register_student(text, text, text, text, text, text) TO classvault_app;

-- ---------------------------------------------------------------------------
-- Tenant enforcement triggers (auto-fill school_id, prevent cross-school links)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_school_from_course() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_school uuid;
BEGIN
  SELECT school_id INTO v_school FROM public.courses WHERE id = NEW.course_id;
  IF v_school IS NULL THEN RAISE EXCEPTION 'course school not found' USING ERRCODE='P0002'; END IF;
  IF NEW.school_id IS NULL THEN NEW.school_id := v_school; END IF;
  IF NEW.school_id IS DISTINCT FROM v_school THEN RAISE EXCEPTION 'cross-school course reference' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.set_school_from_session() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_school uuid;
BEGIN
  SELECT school_id INTO v_school FROM public.attendance_sessions WHERE id = NEW.session_id;
  IF v_school IS NULL THEN RAISE EXCEPTION 'session school not found' USING ERRCODE='P0002'; END IF;
  IF NEW.school_id IS NULL THEN NEW.school_id := v_school; END IF;
  IF NEW.school_id IS DISTINCT FROM v_school THEN RAISE EXCEPTION 'cross-school session reference' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.set_school_from_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_school uuid;
BEGIN
  SELECT school_id INTO v_school FROM public.assignments WHERE id = NEW.assignment_id;
  IF v_school IS NULL THEN RAISE EXCEPTION 'assignment school not found' USING ERRCODE='P0002'; END IF;
  IF NEW.school_id IS NULL THEN NEW.school_id := v_school; END IF;
  IF NEW.school_id IS DISTINCT FROM v_school THEN RAISE EXCEPTION 'cross-school assignment reference' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='attendance_sessions_set_school') THEN
    CREATE TRIGGER attendance_sessions_set_school BEFORE INSERT OR UPDATE ON public.attendance_sessions
    FOR EACH ROW EXECUTE FUNCTION public.set_school_from_course();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='attendance_records_set_school') THEN
    CREATE TRIGGER attendance_records_set_school BEFORE INSERT OR UPDATE ON public.attendance_records
    FOR EACH ROW EXECUTE FUNCTION public.set_school_from_session();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='attendance_qr_tokens_set_school') THEN
    CREATE TRIGGER attendance_qr_tokens_set_school BEFORE INSERT OR UPDATE ON public.attendance_qr_tokens
    FOR EACH ROW EXECUTE FUNCTION public.set_school_from_session();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='assignments_set_school') THEN
    CREATE TRIGGER assignments_set_school BEFORE INSERT OR UPDATE ON public.assignments
    FOR EACH ROW EXECUTE FUNCTION public.set_school_from_course();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='assignment_attachments_set_school') THEN
    CREATE TRIGGER assignment_attachments_set_school BEFORE INSERT OR UPDATE ON public.assignment_attachments
    FOR EACH ROW EXECUTE FUNCTION public.set_school_from_assignment();
  END IF;
END $$;

-- Core table policies are adjusted selectively below (attendance/settings) to avoid breaking unknown legacy policy names.

-- ---------------------------------------------------------------------------
-- School-aware attendance code functions (replace definitions)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_attendance_session_students(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_inserted integer;
  v_course_id uuid;
  v_session_date date;
  v_school_id uuid;
BEGIN
  SELECT s.course_id, s.session_date, s.school_id
    INTO v_course_id, v_session_date, v_school_id
    FROM public.attendance_sessions s
   WHERE s.id = p_session_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002'; END IF;
  IF v_school_id IS DISTINCT FROM public.current_school_id() AND NOT public.is_trusted_server() THEN
    RAISE EXCEPTION 'cross-school attendance session' USING ERRCODE='42501';
  END IF;
  IF NOT public.can_manage_course_attendance(v_course_id) THEN
    RAISE EXCEPTION 'you cannot manage attendance for that course' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.attendance_records (session_id, student_id, status, school_id)
  SELECT p_session_id, e.student_id, 'pending', v_school_id
    FROM public.course_enrollments e
    JOIN public.profiles p ON p.id = e.student_id
   WHERE e.course_id = v_course_id
     AND e.school_id = v_school_id
     AND e.enrolled_on <= v_session_date
     AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
     AND p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND p.school_id = v_school_id
  ON CONFLICT (session_id, student_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;
GRANT EXECUTE ON FUNCTION public.sync_attendance_session_students(uuid) TO classvault_app;

-- finalize: keep logic but enforce school match via session/course checks and write school_id.
CREATE OR REPLACE FUNCTION public.finalize_attendance_session(p_session_id uuid)
RETURNS TABLE (
  already_finalized boolean,
  total_enrolled integer,
  present_count integer,
  late_count integer,
  absent_count integer,
  auto_absent_count integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor_id uuid;
  v_course_id uuid;
  v_session_date date;
  v_status text;
  v_school_id uuid;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_total integer := 0;
  v_present integer := 0;
  v_late integer := 0;
  v_absent integer := 0;
BEGIN
  v_actor_id := public.current_user_id();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication required to finalize attendance' USING ERRCODE = '42501';
  END IF;

  SELECT s.course_id, s.session_date, s.status, s.school_id
    INTO v_course_id, v_session_date, v_status, v_school_id
    FROM public.attendance_sessions s
   WHERE s.id = p_session_id
     FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002'; END IF;
  IF v_school_id IS DISTINCT FROM public.current_school_id() THEN
    RAISE EXCEPTION 'cross-school attendance session' USING ERRCODE='42501';
  END IF;
  IF NOT public.can_manage_course_attendance(v_course_id) THEN
    RAISE EXCEPTION 'you cannot manage attendance for that course' USING ERRCODE = '42501';
  END IF;

  IF v_status = 'finalized' THEN
    SELECT count(*)::int,
           count(*) FILTER (WHERE r.status = 'present')::int,
           count(*) FILTER (WHERE r.status = 'late')::int,
           count(*) FILTER (WHERE r.status = 'absent')::int
      INTO v_total, v_present, v_late, v_absent
      FROM public.attendance_records r
     WHERE r.session_id = p_session_id;
    RETURN QUERY SELECT true, v_total, v_present, v_late, v_absent, 0;
    RETURN;
  END IF;

  INSERT INTO public.attendance_records (session_id, student_id, status, marked_by, marked_at, school_id)
  SELECT p_session_id, e.student_id, 'absent', v_actor_id, clock_timestamp(), v_school_id
    FROM public.course_enrollments e
    JOIN public.profiles p ON p.id = e.student_id
   WHERE e.course_id = v_course_id
     AND e.school_id = v_school_id
     AND e.enrolled_on <= v_session_date
     AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
     AND p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND p.school_id = v_school_id
     AND NOT EXISTS (
       SELECT 1 FROM public.attendance_records r
        WHERE r.session_id = p_session_id AND r.student_id = e.student_id
     )
  ON CONFLICT (session_id, student_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  UPDATE public.attendance_records
     SET status = 'absent', marked_by = v_actor_id, marked_at = clock_timestamp(), school_id = v_school_id
   WHERE session_id = p_session_id AND status = 'pending';
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  UPDATE public.attendance_sessions SET status = 'finalized' WHERE id = p_session_id;

  SELECT count(*)::int,
         count(*) FILTER (WHERE r.status = 'present')::int,
         count(*) FILTER (WHERE r.status = 'late')::int,
         count(*) FILTER (WHERE r.status = 'absent')::int
    INTO v_total, v_present, v_late, v_absent
    FROM public.attendance_records r
   WHERE r.session_id = p_session_id;

  RETURN QUERY SELECT false, v_total, v_present, v_late, v_absent, (v_inserted + v_updated);
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_attendance_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_attendance_session(uuid) TO classvault_app;

-- Add end_time for attendance sessions (required by official register; nullable for backward compat).
ALTER TABLE public.attendance_sessions ADD COLUMN IF NOT EXISTS end_time time;

-- Fix write_audit to include school_id (audit_logs.school_id is NOT NULL).
CREATE OR REPLACE FUNCTION public.write_audit(
  p_action text,
  p_entity_type text DEFAULT NULL,
  p_entity_id text DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb,
  p_actor_id uuid DEFAULT NULL,
  p_ip text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := coalesce(p_actor_id, public.current_user_id());
  v_role public.profile_role;
  v_id uuid;
  v_school_id uuid;
BEGIN
  SELECT role, school_id INTO v_role, v_school_id FROM public.profiles WHERE id = v_actor;
  IF v_school_id IS NULL THEN
    v_school_id := '00000000-0000-0000-0000-000000000001'::uuid;
  END IF;
  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, details, ip_address, school_id)
  VALUES (v_actor, v_role, p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb), left(coalesce(p_ip, ''), 64), v_school_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Minimal school-scope policy updates for key remaining tables.
DROP POLICY IF EXISTS materials_select ON public.materials;
CREATE POLICY materials_select ON public.materials FOR SELECT USING (
  public.is_approved_user() AND school_id = public.current_school_id() AND (
    status = 'approved' OR uploaded_by = public.current_user_id() OR public.is_admin()
  )
);
DROP POLICY IF EXISTS materials_insert ON public.materials;
CREATE POLICY materials_insert ON public.materials FOR INSERT WITH CHECK (public.is_approved_user() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS materials_update ON public.materials;
CREATE POLICY materials_update ON public.materials FOR UPDATE USING (school_id = public.current_school_id() AND (uploaded_by = public.current_user_id() OR public.is_admin()))
  WITH CHECK (school_id = public.current_school_id());
DROP POLICY IF EXISTS materials_delete ON public.materials;
CREATE POLICY materials_delete ON public.materials FOR DELETE USING (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS assignments_select ON public.assignments;
CREATE POLICY assignments_select ON public.assignments FOR SELECT USING (
  public.is_approved_user() AND school_id = public.current_school_id() AND (
    status = 'published' OR public.is_admin() OR (public.is_course_rep() AND public.is_representative_for(course_id))
  )
);
DROP POLICY IF EXISTS assignments_insert ON public.assignments;
CREATE POLICY assignments_insert ON public.assignments FOR INSERT WITH CHECK (school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id));
DROP POLICY IF EXISTS assignments_update ON public.assignments;
CREATE POLICY assignments_update ON public.assignments FOR UPDATE USING (school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id)) WITH CHECK (school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id));
DROP POLICY IF EXISTS assignments_delete ON public.assignments;
CREATE POLICY assignments_delete ON public.assignments FOR DELETE USING (school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id));

DROP POLICY IF EXISTS timetables_select ON public.timetables;
CREATE POLICY timetables_select ON public.timetables FOR SELECT USING (
  public.is_approved_user() AND school_id = public.current_school_id() AND (
    status IN ('active','superseded') OR uploaded_by = public.current_user_id() OR public.is_admin()
  )
);
DROP POLICY IF EXISTS material_requests_select ON public.material_requests;
CREATE POLICY material_requests_select ON public.material_requests FOR SELECT USING (public.is_approved_user() AND school_id = public.current_school_id() AND (requester_id = public.current_user_id() OR public.is_admin() OR public.is_course_rep()));
DROP POLICY IF EXISTS material_requests_insert ON public.material_requests;
CREATE POLICY material_requests_insert ON public.material_requests FOR INSERT WITH CHECK (public.is_approved_user() AND school_id = public.current_school_id() AND requester_id = public.current_user_id());
DROP POLICY IF EXISTS material_requests_update ON public.material_requests;
CREATE POLICY material_requests_update ON public.material_requests FOR UPDATE USING (public.is_admin() AND school_id = public.current_school_id()) WITH CHECK (public.is_admin() AND school_id = public.current_school_id());

-- Notifications/bookmarks/views/downloads: scope by school_id when present.
DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own ON public.notifications FOR SELECT USING (recipient_id = public.current_user_id() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own ON public.notifications FOR UPDATE USING (recipient_id = public.current_user_id() AND school_id = public.current_school_id()) WITH CHECK (recipient_id = public.current_user_id() AND school_id = public.current_school_id());

-- Generic school_id filler for tables that have school_id and actor context.
CREATE OR REPLACE FUNCTION public.fill_school_id_from_actor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_school uuid;
BEGIN
  IF NEW.school_id IS NOT NULL THEN RETURN NEW; END IF;
  v_school := public.current_school_id();
  IF v_school IS NULL THEN
    -- Trusted provisioning/owner flows that do not supply a school are
    -- backfilled to the legacy GCTU tenant for compatibility.
    v_school := '00000000-0000-0000-0000-000000000001'::uuid;
  END IF;
  NEW.school_id := v_school;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'materials','material_folders','material_requests','material_questions','material_answers',
    'timetables','student_timetable_uploads','student_timetable_entries','notifications','download_events',
    'material_views','bookmarks','audit_logs','whatsapp_material_submissions','telegram_account_links',
    'telegram_link_codes','telegram_bot_states','study_sessions','study_topics','study_explanations',
    'flashcard_decks','flashcards','flashcard_reviews','quiz_attempts','quiz_attempt_questions',
    'study_chat_messages','study_topic_progress','study_progress','ai_usage_events','independent_study_topics',
    'course_enrollments','course_representatives','approved_students','profiles','courses'
  ] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='school_id') THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I_fill_school_id ON public.%I', t, t);
      EXECUTE format('CREATE TRIGGER %I_fill_school_id BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fill_school_id_from_actor()', t, t);
    END IF;
  END LOOP;
END $$;

-- Ensure public.read_setting is school-aware (settings table now keyed by school).
CREATE OR REPLACE FUNCTION public.read_setting(p_key text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT value FROM public.settings WHERE school_id = public.current_school_id() AND key = p_key
$$;
GRANT EXECUTE ON FUNCTION public.read_setting(text) TO classvault_app;

-- ---------------------------------------------------------------------------
-- Tenant-scoped replacements for the core RLS policies.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT USING (
    id = public.current_user_id()
    OR (public.is_admin() AND school_id = public.current_school_id())
    OR (public.is_course_rep() AND school_id = public.current_school_id() AND role = 'student' AND account_status = 'active' AND registration_status = 'approved')
  );
DROP POLICY IF EXISTS profiles_update_self_or_admin ON public.profiles;
CREATE POLICY profiles_update_self_or_admin ON public.profiles
  FOR UPDATE USING (id = public.current_user_id() OR (public.is_admin() AND school_id = public.current_school_id()))
  WITH CHECK (id = public.current_user_id() OR (public.is_admin() AND school_id = public.current_school_id()));
DROP POLICY IF EXISTS profiles_insert_admin ON public.profiles;
CREATE POLICY profiles_insert_admin ON public.profiles
  FOR INSERT WITH CHECK (public.is_admin() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS profiles_delete_admin ON public.profiles;
CREATE POLICY profiles_delete_admin ON public.profiles
  FOR DELETE USING (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS approved_students_select_admin ON public.approved_students;
CREATE POLICY approved_students_select_admin ON public.approved_students
  FOR SELECT USING (public.is_admin() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS approved_students_write_admin ON public.approved_students;
CREATE POLICY approved_students_write_admin ON public.approved_students
  FOR ALL USING (public.is_admin() AND school_id = public.current_school_id())
  WITH CHECK (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS courses_select_authenticated ON public.courses;
CREATE POLICY courses_select_authenticated ON public.courses
  FOR SELECT USING (public.is_approved_user() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS courses_write_admin ON public.courses;
CREATE POLICY courses_write_admin ON public.courses
  FOR ALL USING (public.is_admin() AND school_id = public.current_school_id())
  WITH CHECK (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS course_reps_select ON public.course_representatives;
CREATE POLICY course_reps_select ON public.course_representatives
  FOR SELECT USING (public.is_approved_user() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS course_reps_write_admin ON public.course_representatives;
CREATE POLICY course_reps_write_admin ON public.course_representatives
  FOR ALL USING (public.is_admin() AND school_id = public.current_school_id())
  WITH CHECK (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS course_enrollments_select ON public.course_enrollments;
CREATE POLICY course_enrollments_select ON public.course_enrollments FOR SELECT USING (
  school_id = public.current_school_id() AND (
    public.is_admin() OR (public.is_course_rep() AND public.is_representative_for(course_id)) OR student_id = public.current_user_id()
  )
);
DROP POLICY IF EXISTS course_enrollments_insert_admin ON public.course_enrollments;
CREATE POLICY course_enrollments_insert_admin ON public.course_enrollments FOR INSERT WITH CHECK (public.is_admin() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS course_enrollments_update_admin ON public.course_enrollments;
CREATE POLICY course_enrollments_update_admin ON public.course_enrollments FOR UPDATE USING (public.is_admin() AND school_id = public.current_school_id()) WITH CHECK (public.is_admin() AND school_id = public.current_school_id());
DROP POLICY IF EXISTS course_enrollments_delete_admin ON public.course_enrollments;
CREATE POLICY course_enrollments_delete_admin ON public.course_enrollments FOR DELETE USING (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS attendance_sessions_select ON public.attendance_sessions;
CREATE POLICY attendance_sessions_select ON public.attendance_sessions FOR SELECT USING (
  public.is_approved_user() AND school_id = public.current_school_id() AND (
    public.is_admin() OR (public.is_course_rep() AND public.is_representative_for(course_id)) OR public.has_own_attendance_record(id)
  )
);
DROP POLICY IF EXISTS attendance_sessions_insert ON public.attendance_sessions;
CREATE POLICY attendance_sessions_insert ON public.attendance_sessions FOR INSERT WITH CHECK (
  public.current_user_id() IS NOT NULL AND school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id)
);
DROP POLICY IF EXISTS attendance_sessions_update ON public.attendance_sessions;
CREATE POLICY attendance_sessions_update ON public.attendance_sessions FOR UPDATE USING (school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id)) WITH CHECK (school_id = public.current_school_id() AND public.can_manage_course_attendance(course_id));
DROP POLICY IF EXISTS attendance_sessions_delete ON public.attendance_sessions;
CREATE POLICY attendance_sessions_delete ON public.attendance_sessions FOR DELETE USING (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS attendance_records_select ON public.attendance_records;
CREATE POLICY attendance_records_select ON public.attendance_records FOR SELECT USING (
  public.is_approved_user() AND school_id = public.current_school_id() AND (
    public.is_admin() OR student_id = public.current_user_id() OR public.can_manage_attendance_record(session_id)
  )
);
DROP POLICY IF EXISTS attendance_records_insert ON public.attendance_records;
CREATE POLICY attendance_records_insert ON public.attendance_records FOR INSERT WITH CHECK (
  public.current_user_id() IS NOT NULL AND school_id = public.current_school_id() AND public.can_manage_attendance_record(session_id)
);
DROP POLICY IF EXISTS attendance_records_update ON public.attendance_records;
CREATE POLICY attendance_records_update ON public.attendance_records FOR UPDATE USING (school_id = public.current_school_id() AND public.can_manage_attendance_record(session_id)) WITH CHECK (school_id = public.current_school_id() AND public.can_manage_attendance_record(session_id));
DROP POLICY IF EXISTS attendance_records_delete ON public.attendance_records;
CREATE POLICY attendance_records_delete ON public.attendance_records FOR DELETE USING (public.is_admin() AND school_id = public.current_school_id());

DROP POLICY IF EXISTS attendance_qr_tokens_select ON public.attendance_qr_tokens;
CREATE POLICY attendance_qr_tokens_select ON public.attendance_qr_tokens FOR SELECT USING (
  public.is_approved_user() AND school_id = public.current_school_id() AND (
    public.is_admin() OR (public.is_course_rep() AND public.is_representative_for((SELECT course_id FROM public.attendance_sessions WHERE id = session_id)))
  )
);
DROP POLICY IF EXISTS attendance_qr_tokens_insert ON public.attendance_qr_tokens;
CREATE POLICY attendance_qr_tokens_insert ON public.attendance_qr_tokens FOR INSERT WITH CHECK (
  public.current_user_id() IS NOT NULL AND school_id = public.current_school_id() AND (
    public.is_admin() OR (public.is_course_rep() AND public.is_representative_for((SELECT course_id FROM public.attendance_sessions WHERE id = session_id)))
  )
);
DROP POLICY IF EXISTS attendance_qr_tokens_delete ON public.attendance_qr_tokens;
CREATE POLICY attendance_qr_tokens_delete ON public.attendance_qr_tokens FOR DELETE USING (
  public.current_user_id() IS NOT NULL AND school_id = public.current_school_id() AND (
    public.is_admin() OR (public.is_course_rep() AND public.is_representative_for((SELECT course_id FROM public.attendance_sessions WHERE id = session_id)))
  )
);

DROP POLICY IF EXISTS settings_select_authenticated ON public.settings;
CREATE POLICY settings_select_authenticated ON public.settings FOR SELECT USING (school_id = public.current_school_id() AND public.is_approved_user());
DROP POLICY IF EXISTS settings_write_admin ON public.settings;
CREATE POLICY settings_write_admin ON public.settings FOR ALL USING (public.is_admin() AND school_id = public.current_school_id()) WITH CHECK (public.is_admin() AND school_id = public.current_school_id());
