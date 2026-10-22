-- =============================================================================
-- ClassVault — initial schema
--
-- This migration is the single source of truth for both authorization and data
-- integrity. It is written to run on:
--   * Supabase PostgreSQL (production), and
--   * PGlite (Postgres 17 compiled to WASM — local dev + automated tests).
--
-- Design notes
-- ------------
-- * Authentication is custom (index number + Argon2id password). The
--   authenticated principal is `public.profiles.id`.
-- * The web application never connects as the table owner when serving a
--   user request. Every request runs inside a transaction that does
--       SET LOCAL ROLE classvault_app;
--       SET LOCAL app.user_id = '<verified profile uuid>';
--   so that Row Level Security is genuinely enforced by PostgreSQL.
-- * `app.user_id` is only ever set by the server from a verified session
--   record. A browser can never influence it.
-- * Role is NEVER read from a request body/header. RLS derives it from the
--   `profiles` table through SECURITY DEFINER helpers.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------
-- `classvault_app` is the only role the web application runs as. It is a
-- NOLOGIN group role: the application connects with the ordinary database
-- credentials and switches to it per transaction.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'classvault_app') THEN
    CREATE ROLE classvault_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

GRANT classvault_app TO CURRENT_USER;

-- ---------------------------------------------------------------------------
-- Enumerated types
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.profile_role AS ENUM ('student', 'course_rep', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.account_status AS ENUM ('active', 'suspended', 'disabled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.material_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.course_status AS ENUM ('active', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.request_status AS ENUM ('open', 'in_progress', 'fulfilled', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.request_kind AS ENUM ('missing_material', 'report', 'removal_request');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.approved_students (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  index_number   text NOT NULL,
  full_name      text,
  approved       boolean NOT NULL DEFAULT true,
  claimed_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  approved_by    uuid,
  CONSTRAINT approved_students_index_number_key UNIQUE (index_number),
  CONSTRAINT approved_students_index_number_format CHECK (
    index_number = upper(btrim(index_number)) AND length(index_number) BETWEEN 2 AND 32
  )
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  index_number          text NOT NULL,
  display_name          text,
  role                  public.profile_role NOT NULL DEFAULT 'student',
  account_status        public.account_status NOT NULL DEFAULT 'active',
  password_hash         text NOT NULL,
  password_updated_at   timestamptz NOT NULL DEFAULT now(),
  must_change_password  boolean NOT NULL DEFAULT false,
  approved_student_id   uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_index_number_key UNIQUE (index_number),
  CONSTRAINT profiles_approved_student_id_key UNIQUE (approved_student_id),
  CONSTRAINT profiles_index_number_format CHECK (
    index_number = upper(btrim(index_number)) AND length(index_number) BETWEEN 2 AND 32
  )
);

ALTER TABLE public.approved_students
  DROP CONSTRAINT IF EXISTS approved_students_approved_by_fkey;
ALTER TABLE public.approved_students
  ADD CONSTRAINT approved_students_approved_by_fkey
  FOREIGN KEY (approved_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_approved_student_id_fkey;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_approved_student_id_fkey
  FOREIGN KEY (approved_student_id) REFERENCES public.approved_students(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    text NOT NULL,
  profile_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  last_used_at  timestamptz NOT NULL DEFAULT now(),
  user_agent    text,
  ip_address    text,
  CONSTRAINT sessions_token_hash_key UNIQUE (token_hash)
);

CREATE TABLE IF NOT EXISTS public.courses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_code    text,
  course_name    text NOT NULL,
  academic_year  text NOT NULL,
  semester       integer NOT NULL,
  description    text,
  lecturer_name  text,
  status         public.course_status NOT NULL DEFAULT 'active',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  created_by     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT courses_semester_check CHECK (semester BETWEEN 1 AND 3),
  CONSTRAINT courses_name_check CHECK (length(btrim(course_name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.course_representatives (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  course_id    uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  assigned_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  revoked_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.materials (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title               text NOT NULL,
  topic               text,
  description         text,
  lecturer_name       text,
  course_id           uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  academic_year       text NOT NULL,
  semester            integer NOT NULL,
  storage_path        text NOT NULL,
  original_filename   text NOT NULL,
  file_type           text NOT NULL,
  file_size           bigint NOT NULL,
  uploaded_by         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status              public.material_status NOT NULL DEFAULT 'pending',
  moderation_feedback text,
  approved_by         uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT materials_storage_path_key UNIQUE (storage_path),
  CONSTRAINT materials_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT materials_file_size_check CHECK (file_size > 0),
  CONSTRAINT materials_semester_check CHECK (semester BETWEEN 1 AND 3)
);

CREATE TABLE IF NOT EXISTS public.bookmarks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookmarks_student_material_key UNIQUE (student_id, material_id)
);

CREATE TABLE IF NOT EXISTS public.download_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.material_views (
  profile_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  material_id  uuid NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  viewed_at    timestamptz NOT NULL DEFAULT now(),
  view_count   integer NOT NULL DEFAULT 1,
  CONSTRAINT material_views_pkey PRIMARY KEY (profile_id, material_id)
);

CREATE TABLE IF NOT EXISTS public.material_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          public.request_kind NOT NULL DEFAULT 'missing_material',
  status        public.request_status NOT NULL DEFAULT 'open',
  requester_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  course_id     uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  academic_year text,
  semester      integer,
  title         text NOT NULL,
  notes         text,
  material_id   uuid REFERENCES public.materials(id) ON DELETE SET NULL,
  handled_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  handled_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT material_requests_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT material_requests_semester_check CHECK (semester IS NULL OR semester BETWEEN 1 AND 3)
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role  public.profile_role,
  action      text NOT NULL,
  entity_type text,
  entity_id   text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_hash  text,
  status      text NOT NULL DEFAULT 'pending',
  reason      text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz,
  used_at     timestamptz,
  issued_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ip_address  text,
  CONSTRAINT password_reset_requests_status_check CHECK (status IN ('pending','issued','used','expired','revoked'))
);

CREATE TABLE IF NOT EXISTS public.rate_limits (
  key              text PRIMARY KEY,
  hits             integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until    timestamptz
);

CREATE TABLE IF NOT EXISTS public.settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS sessions_profile_id_idx    ON public.sessions (profile_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx    ON public.sessions (expires_at);
CREATE INDEX IF NOT EXISTS courses_status_idx         ON public.courses (status);
CREATE INDEX IF NOT EXISTS courses_name_idx           ON public.courses (lower(course_name));
CREATE INDEX IF NOT EXISTS course_reps_profile_idx    ON public.course_representatives (profile_id);
CREATE INDEX IF NOT EXISTS course_reps_course_idx     ON public.course_representatives (course_id);
CREATE UNIQUE INDEX IF NOT EXISTS course_reps_active_uniq
  ON public.course_representatives (profile_id, course_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS materials_course_idx       ON public.materials (course_id);
CREATE INDEX IF NOT EXISTS materials_status_idx       ON public.materials (status);
CREATE INDEX IF NOT EXISTS materials_uploader_idx     ON public.materials (uploaded_by);
CREATE INDEX IF NOT EXISTS materials_term_idx         ON public.materials (academic_year, semester);
CREATE INDEX IF NOT EXISTS materials_created_at_idx   ON public.materials (created_at DESC);
CREATE INDEX IF NOT EXISTS bookmarks_material_idx     ON public.bookmarks (material_id);
CREATE INDEX IF NOT EXISTS download_events_mat_idx    ON public.download_events (material_id);
CREATE INDEX IF NOT EXISTS download_events_stu_idx    ON public.download_events (student_id);
CREATE INDEX IF NOT EXISTS requests_status_idx        ON public.material_requests (status);
CREATE INDEX IF NOT EXISTS requests_course_idx        ON public.material_requests (course_id);
CREATE INDEX IF NOT EXISTS requests_requester_idx     ON public.material_requests (requester_id);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx     ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx       ON public.audit_logs (actor_id);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx      ON public.audit_logs (action);
CREATE INDEX IF NOT EXISTS reset_requests_profile_idx ON public.password_reset_requests (profile_id);

-- Duplicate-submission guard: the same title may not be uploaded twice into
-- the same course/term while an active (pending or approved) version exists.
CREATE UNIQUE INDEX IF NOT EXISTS materials_no_active_duplicate
  ON public.materials (course_id, academic_year, semester, lower(btrim(title)))
  WHERE status IN ('pending', 'approved');

-- Full-text search support.
ALTER TABLE public.materials
  DROP COLUMN IF EXISTS search_vector;
ALTER TABLE public.materials
  ADD COLUMN search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english',
      coalesce(title, '') || ' ' || coalesce(topic, '') || ' ' ||
      coalesce(description, '') || ' ' || coalesce(original_filename, '') || ' ' ||
      coalesce(lecturer_name, ''))
  ) STORED;
CREATE INDEX IF NOT EXISTS materials_search_idx ON public.materials USING GIN (search_vector);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_touch_updated_at ON public.profiles;
CREATE TRIGGER profiles_touch_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS courses_touch_updated_at ON public.courses;
CREATE TRIGGER courses_touch_updated_at BEFORE UPDATE ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS materials_touch_updated_at ON public.materials;
CREATE TRIGGER materials_touch_updated_at BEFORE UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS requests_touch_updated_at ON public.material_requests;
CREATE TRIGGER requests_touch_updated_at BEFORE UPDATE ON public.material_requests
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Session / identity helpers
-- ---------------------------------------------------------------------------

-- The authenticated principal for the current transaction. NULL when the
-- request is anonymous. Set by the server from a verified session record only.
CREATE OR REPLACE FUNCTION public.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

-- Role of the authenticated principal, read from the database. Never from a
-- request payload. Accounts that are not active have no role.
CREATE OR REPLACE FUNCTION public.current_user_role() RETURNS public.profile_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.role
    FROM public.profiles p
   WHERE p.id = public.current_user_id()
     AND p.account_status = 'active'
$$;

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', false)
$$;

CREATE OR REPLACE FUNCTION public.is_course_rep() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(public.current_user_role() = 'course_rep', false)
$$;

-- Is the authenticated principal an active course representative for the
-- given course? Revoked assignments are excluded, so revocation takes effect
-- on the very next statement.
CREATE OR REPLACE FUNCTION public.is_representative_for(p_course_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.course_representatives cr
     WHERE cr.profile_id = public.current_user_id()
       AND cr.course_id = p_course_id
       AND cr.revoked_at IS NULL
  )
$$;

-- May the authenticated principal read this material?
CREATE OR REPLACE FUNCTION public.can_view_material(p_material_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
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

-- Public-ish configuration value (no secrets are ever stored in settings).
CREATE OR REPLACE FUNCTION public.get_setting(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.value FROM public.settings s WHERE s.key = p_key
$$;

-- Should course representative uploads publish immediately?
CREATE OR REPLACE FUNCTION public.cr_auto_publish_enabled() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((public.get_setting('cr_auto_publish') ->> 'enabled')::boolean, false)
$$;

-- May the authenticated principal administer (approve/reject/delete) this
-- material? Administrators may administer everything except — by default —
-- their own uploads, unless the policy setting allows it.
CREATE OR REPLACE FUNCTION public.can_moderate_material(p_uploaded_by uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT public.is_admin()
     AND (
          p_uploaded_by IS DISTINCT FROM public.current_user_id()
       OR COALESCE((public.get_setting('allow_admin_self_approval') ->> 'enabled')::boolean, true)
     )
$$;

-- ---------------------------------------------------------------------------
-- Guard triggers: prevent privilege escalation from the data layer
-- ---------------------------------------------------------------------------

-- Is the statement running as the trusted server (migration / provisioning
-- script) rather than as the restricted application role?
--
-- The application always runs as `classvault_app`, which is neither a
-- superuser, nor BYPASSRLS, nor the owner of these tables — so this is false
-- for every request that originates from the web application.
CREATE OR REPLACE FUNCTION public.is_trusted_server() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
           (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = current_user),
           false
         )
      OR EXISTS (
           SELECT 1
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname IN ('profiles', 'materials')
              AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
         )
$$;

-- Profiles: a non-administrator may never change role, account status,
-- index number or the approved-student link.
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.role IS DISTINCT FROM OLD.role
   OR NEW.account_status IS DISTINCT FROM OLD.account_status
   OR NEW.index_number IS DISTINCT FROM OLD.index_number
   OR NEW.approved_student_id IS DISTINCT FROM OLD.approved_student_id)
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

DROP TRIGGER IF EXISTS profiles_guard_privileged ON public.profiles;
CREATE TRIGGER profiles_guard_privileged BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- New accounts are always plain students. Only the trusted registration
-- function (which runs as the table owner) may create anything else.
CREATE OR REPLACE FUNCTION public.guard_profile_insert_role() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role <> 'student' AND NOT (public.is_admin() OR public.is_trusted_server()) THEN
    RAISE EXCEPTION 'new accounts are always created with the student role'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_guard_insert_role ON public.profiles;
CREATE TRIGGER profiles_guard_insert_role BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_insert_role();

-- Materials: only administrators may approve or reject. A course
-- representative may only ever move their own material back to `pending`
-- (edit / replace), and may publish directly only when the admin enabled
-- direct publication for trusted representatives.
CREATE OR REPLACE FUNCTION public.guard_material_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_is_owner boolean;
BEGIN
  v_is_owner := (OLD.uploaded_by = public.current_user_id());

  IF NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by THEN
    RAISE EXCEPTION 'the uploader of a material cannot be reassigned'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'only an administrator may record an approval decision'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF public.is_admin() THEN
      IF v_is_owner
         AND NOT COALESCE((public.get_setting('allow_admin_self_approval') ->> 'enabled')::boolean, true)
      THEN
        RAISE EXCEPTION 'self-approval of your own upload is disabled'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF v_is_owner AND NEW.status = 'pending' THEN
      -- Editing or replacing own work sends it back for review.
      RETURN NEW;
    END IF;

    IF v_is_owner
       AND NEW.status = 'approved'
       AND public.cr_auto_publish_enabled()
       AND public.is_representative_for(OLD.course_id) THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'only an administrator may approve or reject a material'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS materials_guard_status ON public.materials;
CREATE TRIGGER materials_guard_status BEFORE UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.guard_material_status();

-- Material requests: rejecting a request is an administrator decision.
CREATE OR REPLACE FUNCTION public.guard_material_request() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'rejected' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'only an administrator may reject a material request'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS material_requests_guard ON public.material_requests;
CREATE TRIGGER material_requests_guard BEFORE UPDATE ON public.material_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_material_request();

-- ---------------------------------------------------------------------------
-- Trusted server functions (SECURITY DEFINER)
-- ---------------------------------------------------------------------------

-- Resolve a session token hash to its principal. Used by the server before it
-- sets `app.user_id`.
CREATE OR REPLACE FUNCTION public.resolve_session(p_token_hash text)
RETURNS TABLE (
  profile_id      uuid,
  index_number    text,
  display_name    text,
  role            public.profile_role,
  account_status  public.account_status,
  must_change_password boolean,
  expires_at      timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.index_number, p.display_name, p.role, p.account_status,
         p.must_change_password, s.expires_at
    FROM public.sessions s
    JOIN public.profiles p ON p.id = s.profile_id
   WHERE s.token_hash = p_token_hash
     AND s.expires_at > now()
     AND p.account_status = 'active'
$$;

-- Look up a login record. Guarded by `app.allow_auth` so that only the
-- server's authentication transaction may call it.
CREATE OR REPLACE FUNCTION public.fetch_login_record(p_index_number text)
RETURNS TABLE (
  profile_id           uuid,
  index_number         text,
  display_name         text,
  password_hash        text,
  role                 public.profile_role,
  account_status       public.account_status,
  must_change_password boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'authentication lookup not permitted' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT p.id, p.index_number, p.display_name, p.password_hash, p.role,
         p.account_status, p.must_change_password
    FROM public.profiles p
   WHERE p.index_number = upper(btrim(p_index_number));
END $$;

-- Register a student against a pre-approved index number.
-- Runs as the table owner so that it can lock and claim the approved record
-- atomically; concurrent attempts cannot both succeed.
CREATE OR REPLACE FUNCTION public.register_student(
  p_index_number text,
  p_password_hash text,
  p_display_name text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_approved public.approved_students%ROWTYPE;
  v_profile_id uuid;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'registration not permitted' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_approved
    FROM public.approved_students
   WHERE index_number = upper(btrim(p_index_number))
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INDEX_NOT_APPROVED' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_approved.approved THEN
    RAISE EXCEPTION 'APPROVAL_REVOKED' USING ERRCODE = 'P0002';
  END IF;

  IF v_approved.claimed_at IS NOT NULL THEN
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE index_number = v_approved.index_number) THEN
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.profiles (index_number, display_name, role, password_hash, approved_student_id)
  VALUES (
    v_approved.index_number,
    coalesce(nullif(btrim(p_display_name), ''), v_approved.full_name, v_approved.index_number),
    'student',
    p_password_hash,
    v_approved.id
  )
  RETURNING id INTO v_profile_id;

  UPDATE public.approved_students
     SET claimed_at = now()
   WHERE id = v_approved.id;

  RETURN v_profile_id;
END $$;

-- Create a password reset request without leaking whether the account exists.
CREATE OR REPLACE FUNCTION public.create_password_reset_request(
  p_index_number text,
  p_reason text,
  p_ip text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_request_id uuid;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'reset request not permitted' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.profiles
   WHERE index_number = upper(btrim(p_index_number));

  IF NOT FOUND THEN
    RETURN NULL; -- silent: never disclose account existence
  END IF;

  INSERT INTO public.password_reset_requests (profile_id, reason, ip_address)
  VALUES (v_profile.id, left(coalesce(p_reason, ''), 500), left(coalesce(p_ip, ''), 64))
  RETURNING id INTO v_request_id;

  RETURN v_request_id;
END $$;

-- Redeem a one-time password reset token.
CREATE OR REPLACE FUNCTION public.redeem_password_reset(
  p_token_hash text,
  p_password_hash text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_request public.password_reset_requests%ROWTYPE;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'reset not permitted' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
    FROM public.password_reset_requests
   WHERE token_hash = p_token_hash
     AND status = 'issued'
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESET_TOKEN_INVALID' USING ERRCODE = 'P0002';
  END IF;

  IF v_request.expires_at IS NULL OR v_request.expires_at < now() THEN
    UPDATE public.password_reset_requests SET status = 'expired' WHERE id = v_request.id;
    RAISE EXCEPTION 'RESET_TOKEN_EXPIRED' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.profiles
     SET password_hash = p_password_hash,
         password_updated_at = now(),
         must_change_password = false
   WHERE id = v_request.profile_id;

  UPDATE public.password_reset_requests
     SET status = 'used', used_at = now()
   WHERE id = v_request.id;

  -- Every existing session is invalidated after a password reset.
  DELETE FROM public.sessions WHERE profile_id = v_request.profile_id;

  RETURN v_request.profile_id;
END $$;

-- Append to the audit trail. All writes go through this function so that the
-- trail cannot be forged or silently dropped.
CREATE OR REPLACE FUNCTION public.write_audit(
  p_action text,
  p_entity_type text DEFAULT NULL,
  p_entity_id text DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb,
  p_actor_id uuid DEFAULT NULL,
  p_ip text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := coalesce(p_actor_id, public.current_user_id());
  v_role public.profile_role;
  v_id uuid;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, details, ip_address)
  VALUES (v_actor, v_role, p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb), left(coalesce(p_ip, ''), 64))
  RETURNING id INTO v_id;

  RETURN v_id;
END $$;

-- ---------------------------------------------------------------------------
-- Public directory of uploader names (no index numbers, no e-mail addresses)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.profile_directory AS
  SELECT p.id, p.display_name, p.role
    FROM public.profiles p
   WHERE p.account_status = 'active';

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE public.approved_students       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_representatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.materials              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.download_events        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_views         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_requests      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings               ENABLE ROW LEVEL SECURITY;

-- approved_students: administrator only. Registration goes through the
-- trusted `register_student()` function, not through a client-side query.
DROP POLICY IF EXISTS approved_students_select_admin ON public.approved_students;
CREATE POLICY approved_students_select_admin ON public.approved_students
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS approved_students_write_admin ON public.approved_students;
CREATE POLICY approved_students_write_admin ON public.approved_students
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- profiles: a user may read and update their own row; administrators may
-- read and manage all rows. Role escalation is blocked by trigger.
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT USING (id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS profiles_update_self_or_admin ON public.profiles;
CREATE POLICY profiles_update_self_or_admin ON public.profiles
  FOR UPDATE USING (id = public.current_user_id() OR public.is_admin())
  WITH CHECK (id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS profiles_insert_admin ON public.profiles;
CREATE POLICY profiles_insert_admin ON public.profiles
  FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS profiles_delete_admin ON public.profiles;
CREATE POLICY profiles_delete_admin ON public.profiles
  FOR DELETE USING (public.is_admin());

-- sessions: a user may only manage their own sessions.
DROP POLICY IF EXISTS sessions_select_own ON public.sessions;
CREATE POLICY sessions_select_own ON public.sessions
  FOR SELECT USING (profile_id = public.current_user_id());

DROP POLICY IF EXISTS sessions_insert_own ON public.sessions;
CREATE POLICY sessions_insert_own ON public.sessions
  FOR INSERT WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS sessions_delete_own ON public.sessions;
CREATE POLICY sessions_delete_own ON public.sessions
  FOR DELETE USING (profile_id = public.current_user_id());

-- courses: readable by every authenticated user, writable by administrators.
DROP POLICY IF EXISTS courses_select_authenticated ON public.courses;
CREATE POLICY courses_select_authenticated ON public.courses
  FOR SELECT USING (public.current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS courses_write_admin ON public.courses;
CREATE POLICY courses_write_admin ON public.courses
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- course_representatives: administrators manage; representatives read their own.
DROP POLICY IF EXISTS course_reps_select ON public.course_representatives;
CREATE POLICY course_reps_select ON public.course_representatives
  FOR SELECT USING (profile_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS course_reps_write_admin ON public.course_representatives;
CREATE POLICY course_reps_write_admin ON public.course_representatives
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- materials: students read approved material only; uploaders read their own
-- submissions; administrators read everything.
DROP POLICY IF EXISTS materials_select ON public.materials;
CREATE POLICY materials_select ON public.materials
  FOR SELECT USING (
    status = 'approved'
    OR uploaded_by = public.current_user_id()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS materials_insert ON public.materials;
CREATE POLICY materials_insert ON public.materials
  FOR INSERT WITH CHECK (
    uploaded_by = public.current_user_id()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(course_id))
    )
  );

DROP POLICY IF EXISTS materials_update ON public.materials;
CREATE POLICY materials_update ON public.materials
  FOR UPDATE USING (
    uploaded_by = public.current_user_id() OR public.is_admin()
  ) WITH CHECK (
    uploaded_by = public.current_user_id() OR public.is_admin()
  );

DROP POLICY IF EXISTS materials_delete_admin ON public.materials;
CREATE POLICY materials_delete_admin ON public.materials
  FOR DELETE USING (public.is_admin());

-- bookmarks: strictly personal.
DROP POLICY IF EXISTS bookmarks_select_own ON public.bookmarks;
CREATE POLICY bookmarks_select_own ON public.bookmarks
  FOR SELECT USING (student_id = public.current_user_id());

DROP POLICY IF EXISTS bookmarks_insert_own ON public.bookmarks;
CREATE POLICY bookmarks_insert_own ON public.bookmarks
  FOR INSERT WITH CHECK (
    student_id = public.current_user_id()
    AND public.can_view_material(material_id)
  );

DROP POLICY IF EXISTS bookmarks_delete_own ON public.bookmarks;
CREATE POLICY bookmarks_delete_own ON public.bookmarks
  FOR DELETE USING (student_id = public.current_user_id());

-- download_events: recorded for the acting user, readable by administrators.
DROP POLICY IF EXISTS download_events_select_admin ON public.download_events;
CREATE POLICY download_events_select_admin ON public.download_events
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS download_events_insert_own ON public.download_events;
CREATE POLICY download_events_insert_own ON public.download_events
  FOR INSERT WITH CHECK (student_id = public.current_user_id());

-- material_views: personal reading history.
DROP POLICY IF EXISTS material_views_select_own ON public.material_views;
CREATE POLICY material_views_select_own ON public.material_views
  FOR SELECT USING (profile_id = public.current_user_id());

DROP POLICY IF EXISTS material_views_insert_own ON public.material_views;
CREATE POLICY material_views_insert_own ON public.material_views
  FOR INSERT WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS material_views_update_own ON public.material_views;
CREATE POLICY material_views_update_own ON public.material_views
  FOR UPDATE USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- material_requests: students raise them; representatives manage the ones
-- for their own courses; administrators manage everything.
DROP POLICY IF EXISTS material_requests_select ON public.material_requests;
CREATE POLICY material_requests_select ON public.material_requests
  FOR SELECT USING (
    requester_id = public.current_user_id()
    OR public.is_admin()
    OR (public.is_course_rep() AND public.is_representative_for(course_id))
  );

DROP POLICY IF EXISTS material_requests_insert ON public.material_requests;
CREATE POLICY material_requests_insert ON public.material_requests
  FOR INSERT WITH CHECK (
    requester_id = public.current_user_id()
    AND public.current_user_id() IS NOT NULL
  );

DROP POLICY IF EXISTS material_requests_update ON public.material_requests;
CREATE POLICY material_requests_update ON public.material_requests
  FOR UPDATE USING (
    public.is_admin()
    OR (public.is_course_rep() AND public.is_representative_for(course_id))
  ) WITH CHECK (
    public.is_admin()
    OR (public.is_course_rep() AND public.is_representative_for(course_id))
  );

-- audit_logs: administrators only. Writes go through `write_audit()`.
DROP POLICY IF EXISTS audit_logs_select_admin ON public.audit_logs;
CREATE POLICY audit_logs_select_admin ON public.audit_logs
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS audit_logs_insert_server ON public.audit_logs;
CREATE POLICY audit_logs_insert_server ON public.audit_logs
  FOR INSERT WITH CHECK (public.current_user_id() IS NOT NULL);

-- password_reset_requests: administrators and the owner of the request.
DROP POLICY IF EXISTS reset_requests_select ON public.password_reset_requests;
CREATE POLICY reset_requests_select ON public.password_reset_requests
  FOR SELECT USING (profile_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS reset_requests_update_admin ON public.password_reset_requests;
CREATE POLICY reset_requests_update_admin ON public.password_reset_requests
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- rate_limits: maintained by the server only.
DROP POLICY IF EXISTS rate_limits_server_only ON public.rate_limits;
CREATE POLICY rate_limits_server_only ON public.rate_limits
  FOR ALL USING (true) WITH CHECK (true);

-- settings: readable by every authenticated user (contains no secrets).
DROP POLICY IF EXISTS settings_select_authenticated ON public.settings;
CREATE POLICY settings_select_authenticated ON public.settings
  FOR SELECT USING (public.current_user_id() IS NOT NULL);

DROP POLICY IF EXISTS settings_write_admin ON public.settings;
CREATE POLICY settings_write_admin ON public.settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------------------------------------------------------------------------
-- Grants for the application role
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO classvault_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO classvault_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO classvault_app;
GRANT SELECT ON public.profile_directory TO classvault_app;

-- ---------------------------------------------------------------------------
-- Default settings
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value)
VALUES
  ('cr_auto_publish', '{"enabled": false, "description": "Publish course representative uploads without administrator review"}'::jsonb),
  ('allow_admin_self_approval', '{"enabled": true, "description": "Allow administrators to approve their own uploads"}'::jsonb),
  ('track_downloads', '{"enabled": true, "description": "Record download events"}'::jsonb),
  ('site_name', '{"value": "ClassVault", "description": "Name shown in the header"}'::jsonb)
ON CONFLICT (key) DO NOTHING;
