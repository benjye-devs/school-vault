-- ---------------------------------------------------------------------------
-- Student self-registration with administrator approval, and assignment
-- notices.
--
-- Registration reuses `profiles`: a new account is created with
-- `registration_status = 'pending'` and is invisible to every row-level
-- security policy until an administrator approves it. Existing rows default to
-- `approved`, so no account is locked out by this migration.
--
-- Assignments are new. They are written by administrators and by the course
-- representatives assigned to the course, and read by approved users:
-- only published assignments on active courses are visible to students.
--
-- There is deliberately no submission/grading model: students may read an
-- assignment and its reference attachments, nothing more.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Enumerated types
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.registration_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.assignment_status AS ENUM ('draft', 'published', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Registration columns on profiles
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS programme text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS level text;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS registration_status public.registration_status NOT NULL DEFAULT 'approved';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS registration_reviewed_by uuid;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS registration_reviewed_at timestamptz;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS rejection_reason text;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_registration_reviewed_by_fkey;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_registration_reviewed_by_fkey
  FOREIGN KEY (registration_reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_email_format_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_email_format_check CHECK (
    email IS NULL OR email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  );

-- One account per e-mail address, case-insensitively. Existing administrators
-- and representatives have no address recorded, which is why the index is
-- partial.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_lower_key
  ON public.profiles (lower(email))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS profiles_registration_status_idx
  ON public.profiles (registration_status, created_at DESC);

-- ---------------------------------------------------------------------------
-- Assignment tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id     uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  title         text NOT NULL,
  instructions  text NOT NULL,
  assigned_on   date NOT NULL DEFAULT current_date,
  due_on        date NOT NULL,
  status        public.assignment_status NOT NULL DEFAULT 'draft',
  created_by    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  published_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at  timestamptz,
  archived_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignments_title_check
    CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  CONSTRAINT assignments_instructions_check
    CHECK (length(btrim(instructions)) BETWEEN 1 AND 10000),
  CONSTRAINT assignments_dates_check CHECK (due_on >= assigned_on),
  CONSTRAINT assignments_status_check CHECK (
    (status = 'draft' AND published_at IS NULL AND archived_at IS NULL)
    OR (status = 'published' AND published_at IS NOT NULL AND archived_at IS NULL)
    OR (status = 'archived' AND archived_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.assignment_attachments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id      uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  storage_path       text NOT NULL,
  original_filename  text NOT NULL,
  file_type          text NOT NULL,
  file_size          bigint NOT NULL,
  uploaded_by        uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignment_attachments_storage_path_key UNIQUE (storage_path),
  CONSTRAINT assignment_attachments_filename_check
    CHECK (length(btrim(original_filename)) > 0),
  CONSTRAINT assignment_attachments_file_size_check CHECK (file_size > 0)
);

CREATE INDEX IF NOT EXISTS assignments_course_idx
  ON public.assignments (course_id, due_on DESC);
CREATE INDEX IF NOT EXISTS assignments_status_idx
  ON public.assignments (status, due_on);
CREATE INDEX IF NOT EXISTS assignments_creator_idx
  ON public.assignments (created_by);
CREATE INDEX IF NOT EXISTS assignments_due_idx
  ON public.assignments (due_on DESC, id DESC);

CREATE INDEX IF NOT EXISTS assignment_attachments_assignment_idx
  ON public.assignment_attachments (assignment_id, created_at ASC);

DROP TRIGGER IF EXISTS assignments_touch_updated_at ON public.assignments;
CREATE TRIGGER assignments_touch_updated_at
  BEFORE UPDATE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Approval helpers
-- ---------------------------------------------------------------------------

-- An approved account with an active status. Every protected policy asks this
-- question, so a pending or rejected registration can sign in to the status
-- page but can read nothing else.
CREATE OR REPLACE FUNCTION public.is_approved_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.current_user_role() IS NOT NULL
$$;

-- `current_user_role()` already requires an active account; it now also
-- requires registration approval, which is what makes pending accounts
-- invisible to every existing policy that calls it.
CREATE OR REPLACE FUNCTION public.current_user_role() RETURNS public.profile_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.role
    FROM public.profiles p
   WHERE p.id = public.current_user_id()
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
$$;

-- A course representative may manage assignments for a course they currently
-- represent; administrators may manage any course.
CREATE OR REPLACE FUNCTION public.can_manage_course_assignments(p_course_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(p_course_id))
$$;

-- May the caller see this assignment? Administrators see everything;
-- representatives see every status for their own courses (plus published
-- assignments elsewhere); students see only published assignments on active
-- courses. Pending/rejected accounts are excluded by `is_approved_user()`.
CREATE OR REPLACE FUNCTION public.can_view_assignment(p_assignment_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_approved_user()
     AND EXISTS (
       SELECT 1
         FROM public.assignments a
         JOIN public.courses c ON c.id = a.course_id
        WHERE a.id = p_assignment_id
          AND (
               public.is_admin()
            OR (public.is_course_rep() AND public.is_representative_for(a.course_id))
            OR (a.status = 'published' AND c.status = 'active')
          )
     )
$$;

CREATE OR REPLACE FUNCTION public.can_manage_assignment(p_assignment_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.assignments a
     WHERE a.id = p_assignment_id
       AND public.can_manage_course_assignments(a.course_id)
  )
$$;

-- ---------------------------------------------------------------------------
-- Guard triggers for assignments
-- ---------------------------------------------------------------------------

-- Keep authorship and publication metadata honest, and stop a representative
-- from moving an assignment into a course they do not manage. The web service
-- enforces the same rules; this is the data-layer backstop.
CREATE OR REPLACE FUNCTION public.guard_assignment_write() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NULL THEN
      NEW.created_by := public.current_user_id();
    END IF;

    IF NOT public.is_trusted_server() THEN
      IF NEW.created_by IS DISTINCT FROM public.current_user_id() THEN
        RAISE EXCEPTION 'an assignment must be created by its author'
          USING ERRCODE = '42501';
      END IF;
      IF NOT public.can_manage_course_assignments(NEW.course_id) THEN
        RAISE EXCEPTION 'you cannot manage assignments for that course'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.status = 'published' THEN
      NEW.published_at := now();
      NEW.published_by := public.current_user_id();
      NEW.archived_at := NULL;
    ELSE
      NEW.published_at := NULL;
      NEW.published_by := NULL;
      NEW.archived_at := CASE WHEN NEW.status = 'archived' THEN now() ELSE NULL END;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'the assignment author cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.course_id IS DISTINCT FROM OLD.course_id
     AND NOT public.is_trusted_server()
     AND NOT public.can_manage_course_assignments(NEW.course_id) THEN
    RAISE EXCEPTION 'you cannot move an assignment to that course'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'published' THEN
      NEW.published_at := now();
      NEW.published_by := public.current_user_id();
      NEW.archived_at := NULL;
    ELSIF NEW.status = 'draft' THEN
      NEW.published_at := NULL;
      NEW.published_by := NULL;
      NEW.archived_at := NULL;
    ELSE -- archived
      NEW.archived_at := now();
      IF OLD.published_at IS NULL THEN
        NEW.published_at := NULL;
        NEW.published_by := NULL;
      ELSE
        NEW.published_at := OLD.published_at;
        NEW.published_by := OLD.published_by;
      END IF;
    END IF;
  ELSE
    NEW.published_at := OLD.published_at;
    NEW.published_by := OLD.published_by;
    NEW.archived_at := OLD.archived_at;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS assignments_guard_write ON public.assignments;
CREATE TRIGGER assignments_guard_write
  BEFORE INSERT OR UPDATE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_assignment_write();

-- ---------------------------------------------------------------------------
-- Profile guard: registration fields are not self-service
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.role IS DISTINCT FROM OLD.role
   OR NEW.account_status IS DISTINCT FROM OLD.account_status
   OR NEW.index_number IS DISTINCT FROM OLD.index_number
   OR NEW.approved_student_id IS DISTINCT FROM OLD.approved_student_id
   OR NEW.registration_status IS DISTINCT FROM OLD.registration_status
   OR NEW.registration_reviewed_by IS DISTINCT FROM OLD.registration_reviewed_by
   OR NEW.registration_reviewed_at IS DISTINCT FROM OLD.registration_reviewed_at
   OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason)
  THEN
    IF NOT (public.is_admin() OR public.is_trusted_server()) THEN
      RAISE EXCEPTION 'privileged profile fields may only be changed by an administrator'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
    IF NOT (public.is_admin() OR OLD.id = public.current_user_id() OR public.is_trusted_server()) THEN
      RAISE EXCEPTION 'passwords may only be changed by the account owner or an administrator'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- Trusted authentication functions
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
  expires_at            timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.index_number, p.display_name, p.role, p.account_status,
         p.registration_status, p.rejection_reason, p.must_change_password,
         s.expires_at
    FROM public.sessions s
    JOIN public.profiles p ON p.id = s.profile_id
   WHERE s.token_hash = p_token_hash
     AND s.expires_at > now()
     AND p.account_status = 'active'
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
  must_change_password  boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'authentication lookup not permitted' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT p.id, p.index_number, p.display_name, p.password_hash, p.role,
         p.account_status, p.registration_status, p.rejection_reason,
         p.must_change_password
    FROM public.profiles p
   WHERE p.index_number = upper(btrim(p_index_number));
END $$;

-- Open self-registration. Any valid, unused index number may register; the
-- account always starts pending and can do nothing until an administrator
-- approves it. A matching `approved_students` row is optional pre-registration
-- metadata and is linked when present, but is not required.
DROP FUNCTION IF EXISTS public.register_student(text, text, text);
DROP FUNCTION IF EXISTS public.register_student(text, text, text, text, text, text);
CREATE FUNCTION public.register_student(
  p_index_number text,
  p_password_hash text,
  p_display_name text,
  p_email text,
  p_programme text DEFAULT NULL,
  p_level text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_approved public.approved_students%ROWTYPE;
  v_has_approval boolean := false;
  v_profile_id uuid;
  v_index_number text := upper(btrim(coalesce(p_index_number, '')));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_constraint text;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'registration not permitted' USING ERRCODE = '42501';
  END IF;

  IF v_email = '' THEN
    RAISE EXCEPTION 'EMAIL_REQUIRED' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_approved
    FROM public.approved_students
   WHERE index_number = v_index_number
   FOR UPDATE;
  v_has_approval := FOUND;

  IF v_has_approval THEN
    IF NOT v_approved.approved THEN
      RAISE EXCEPTION 'APPROVAL_REVOKED' USING ERRCODE = 'P0002';
    END IF;
    IF v_approved.claimed_at IS NOT NULL THEN
      RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
    END IF;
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
      role, registration_status, password_hash, approved_student_id
    )
    VALUES (
      v_index_number,
      coalesce(nullif(btrim(p_display_name), ''), v_approved.full_name, v_index_number),
      v_email,
      nullif(btrim(coalesce(p_programme, '')), ''),
      nullif(btrim(coalesce(p_level, '')), ''),
      'student',
      'pending',
      p_password_hash,
      CASE WHEN v_has_approval THEN v_approved.id ELSE NULL END
    )
    RETURNING id INTO v_profile_id;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint LIKE '%email%' THEN
      RAISE EXCEPTION 'EMAIL_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
    END IF;
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END;

  IF v_has_approval THEN
    UPDATE public.approved_students
       SET claimed_at = now()
     WHERE id = v_approved.id;
  END IF;

  RETURN v_profile_id;
END $$;

-- The public uploader directory only lists approved accounts, so pending
-- applicants never appear beside a material or attachment.
CREATE OR REPLACE VIEW public.profile_directory AS
  SELECT p.id, p.display_name, p.role
    FROM public.profiles p
   WHERE p.account_status = 'active'
     AND p.registration_status = 'approved';

-- ---------------------------------------------------------------------------
-- Row Level Security: registration-aware library access
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS courses_select_authenticated ON public.courses;
CREATE POLICY courses_select_authenticated ON public.courses
  FOR SELECT USING (public.is_approved_user());

DROP POLICY IF EXISTS materials_select ON public.materials;
CREATE POLICY materials_select ON public.materials
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      status = 'approved'
      OR uploaded_by = public.current_user_id()
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS settings_select_authenticated ON public.settings;
CREATE POLICY settings_select_authenticated ON public.settings
  FOR SELECT USING (public.is_approved_user());

-- Timetables were readable by any signed-in account in 0004. They are part of
-- the library, so a pending or rejected registration must not read them.
DROP POLICY IF EXISTS timetables_select ON public.timetables;
CREATE POLICY timetables_select ON public.timetables
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      status IN ('active', 'superseded')
      OR uploaded_by = public.current_user_id()
      OR public.is_admin()
    )
  );

-- `can_view_material()` is used by questions, answers and bookmarks. It must
-- ask the same approved-account question as the material policy itself.
CREATE OR REPLACE FUNCTION public.can_view_material(p_material_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_approved_user()
     AND EXISTS (
       SELECT 1
         FROM public.materials m
        WHERE m.id = p_material_id
          AND (
               m.status = 'approved'
            OR m.uploaded_by = public.current_user_id()
            OR public.is_admin()
          )
     )
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: assignments
-- ---------------------------------------------------------------------------
ALTER TABLE public.assignments            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_attachments ENABLE ROW LEVEL SECURITY;

-- The predicate is written against the row's own columns rather than calling
-- `can_view_assignment(id)`. PostgreSQL also applies the SELECT policy to the
-- rows produced by `INSERT ... RETURNING`, and a policy that re-queries
-- `assignments` cannot see the row being inserted in the same statement
-- snapshot, so every insert would fail its own check.
DROP POLICY IF EXISTS assignments_select ON public.assignments;
CREATE POLICY assignments_select ON public.assignments
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(course_id))
      OR (
        status = 'published'
        AND EXISTS (
          SELECT 1 FROM public.courses c
           WHERE c.id = course_id AND c.status = 'active'
        )
      )
    )
  );

-- Only administrators and representatives for the target course may write.
-- There is no student insert policy at all.
DROP POLICY IF EXISTS assignments_insert ON public.assignments;
CREATE POLICY assignments_insert ON public.assignments
  FOR INSERT WITH CHECK (
    public.current_user_id() IS NOT NULL
    AND created_by = public.current_user_id()
    AND public.can_manage_course_assignments(course_id)
  );

DROP POLICY IF EXISTS assignments_update ON public.assignments;
CREATE POLICY assignments_update ON public.assignments
  FOR UPDATE USING (public.can_manage_assignment(id))
  WITH CHECK (public.can_manage_assignment(id));

-- Archiving is the normal removal path; deletion stays with administrators.
DROP POLICY IF EXISTS assignments_delete_admin ON public.assignments;
CREATE POLICY assignments_delete_admin ON public.assignments
  FOR DELETE USING (public.is_admin());

-- Attachments are readable exactly when their parent assignment is readable.
DROP POLICY IF EXISTS assignment_attachments_select ON public.assignment_attachments;
CREATE POLICY assignment_attachments_select ON public.assignment_attachments
  FOR SELECT USING (public.can_view_assignment(assignment_id));

DROP POLICY IF EXISTS assignment_attachments_insert ON public.assignment_attachments;
CREATE POLICY assignment_attachments_insert ON public.assignment_attachments
  FOR INSERT WITH CHECK (
    public.current_user_id() IS NOT NULL
    AND uploaded_by = public.current_user_id()
    AND public.can_manage_assignment(assignment_id)
  );

DROP POLICY IF EXISTS assignment_attachments_delete ON public.assignment_attachments;
CREATE POLICY assignment_attachments_delete ON public.assignment_attachments
  FOR DELETE USING (public.can_manage_assignment(assignment_id));

-- ---------------------------------------------------------------------------
-- Grants for the application role
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assignments TO classvault_app;
GRANT SELECT, INSERT, DELETE ON public.assignment_attachments TO classvault_app;

GRANT EXECUTE ON FUNCTION public.is_approved_user() TO classvault_app;
GRANT EXECUTE ON FUNCTION public.can_manage_course_assignments(uuid) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.can_view_assignment(uuid) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.can_manage_assignment(uuid) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.guard_assignment_write() TO classvault_app;
GRANT EXECUTE ON FUNCTION public.resolve_session(text) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.fetch_login_record(text) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.register_student(text, text, text, text, text, text) TO classvault_app;
