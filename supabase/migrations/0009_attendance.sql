-- ---------------------------------------------------------------------------
-- Attendance Management System
--
-- Allows course representatives to create attendance sessions, mark students
-- present/absent/late, and manage attendance for their assigned courses.
-- Students view their personal attendance statistics and history.
-- Administrators monitor attendance across all courses.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Enumerated types
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.attendance_session_status AS ENUM ('draft', 'finalized');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.attendance_record_status AS ENUM ('pending', 'present', 'absent', 'late');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id    uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  created_by   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  session_date date NOT NULL,
  start_time   time NOT NULL,
  topic        text,
  status       public.attendance_session_status NOT NULL DEFAULT 'draft',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_sessions_topic_check CHECK (topic IS NULL OR length(btrim(topic)) <= 300)
);

CREATE TABLE IF NOT EXISTS public.attendance_records (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   uuid NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
  student_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status       public.attendance_record_status NOT NULL DEFAULT 'pending',
  marked_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  marked_at    timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_records_session_student_key UNIQUE (session_id, student_id)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS attendance_sessions_course_date_idx
  ON public.attendance_sessions (course_id, session_date DESC, start_time DESC);

CREATE INDEX IF NOT EXISTS attendance_sessions_status_idx
  ON public.attendance_sessions (status);

CREATE INDEX IF NOT EXISTS attendance_sessions_creator_idx
  ON public.attendance_sessions (created_by);

CREATE INDEX IF NOT EXISTS attendance_records_session_idx
  ON public.attendance_records (session_id);

CREATE INDEX IF NOT EXISTS attendance_records_student_idx
  ON public.attendance_records (student_id);

CREATE INDEX IF NOT EXISTS attendance_records_student_status_idx
  ON public.attendance_records (student_id, status);

-- ---------------------------------------------------------------------------
-- Triggers for updated_at
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS attendance_sessions_touch_updated_at ON public.attendance_sessions;
CREATE TRIGGER attendance_sessions_touch_updated_at
  BEFORE UPDATE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS attendance_records_touch_updated_at ON public.attendance_records;
CREATE TRIGGER attendance_records_touch_updated_at
  BEFORE UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Authorization helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_manage_course_attendance(p_course_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(p_course_id))
$$;

CREATE OR REPLACE FUNCTION public.can_manage_attendance_record(p_session_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.attendance_sessions s
     WHERE s.id = p_session_id
       AND (public.is_admin() OR (public.is_course_rep() AND public.is_representative_for(s.course_id)))
  )
$$;

-- Security-definer helper to seed and sync students for a session
CREATE OR REPLACE FUNCTION public.sync_attendance_session_students(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_inserted integer;
BEGIN
  INSERT INTO public.attendance_records (session_id, student_id, status)
  SELECT p_session_id, p.id, 'pending'
    FROM public.profiles p
   WHERE p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
  ON CONFLICT (session_id, student_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

-- ---------------------------------------------------------------------------
-- Guard triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_attendance_session_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NULL THEN
      NEW.created_by := public.current_user_id();
    END IF;

    IF NOT public.is_trusted_server() THEN
      IF NOT public.can_manage_course_attendance(NEW.course_id) THEN
        RAISE EXCEPTION 'you cannot manage attendance for that course'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Prevent duplicate attendance sessions for the same course, date, and time
    -- unless created by an administrator.
    IF EXISTS (
      SELECT 1 FROM public.attendance_sessions
       WHERE course_id = NEW.course_id
         AND session_date = NEW.session_date
         AND start_time = NEW.start_time
    ) AND NOT (public.is_admin() OR public.is_trusted_server()) THEN
      RAISE EXCEPTION 'DUPLICATE_ATTENDANCE_SESSION'
        USING ERRCODE = '23505';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'the session creator cannot be changed'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.course_id IS DISTINCT FROM OLD.course_id
       AND NOT public.is_trusted_server()
       AND NOT public.can_manage_course_attendance(NEW.course_id) THEN
      RAISE EXCEPTION 'you cannot move an attendance session to another course'
        USING ERRCODE = '42501';
    END IF;

    IF NOT public.is_trusted_server() AND NOT public.can_manage_course_attendance(OLD.course_id) THEN
      RAISE EXCEPTION 'you cannot modify attendance for this course'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT (public.is_admin() OR public.is_trusted_server()) THEN
      RAISE EXCEPTION 'only an administrator can delete attendance sessions'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS attendance_sessions_guard_write ON public.attendance_sessions;
CREATE TRIGGER attendance_sessions_guard_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_session_write();

CREATE OR REPLACE FUNCTION public.guard_attendance_record_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_course_id uuid;
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    SELECT course_id INTO v_course_id
      FROM public.attendance_sessions
     WHERE id = NEW.session_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_trusted_server() AND NOT public.can_manage_course_attendance(v_course_id) THEN
      RAISE EXCEPTION 'you cannot mark or update attendance for that course'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM 'pending' THEN
      IF NEW.marked_by IS NULL THEN
        NEW.marked_by := public.current_user_id();
      END IF;
      IF NEW.marked_at IS NULL THEN
        NEW.marked_at := now();
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT (public.is_admin() OR public.is_trusted_server()) THEN
      RAISE EXCEPTION 'only an administrator can delete attendance records'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS attendance_records_guard_write ON public.attendance_records;
CREATE TRIGGER attendance_records_guard_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_record_write();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records  ENABLE ROW LEVEL SECURITY;

-- Profile visibility: Allow course reps to see registered active students
-- so they can take attendance
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT USING (
    id = public.current_user_id()
    OR public.is_admin()
    OR (
      public.is_course_rep()
      AND role = 'student'
      AND account_status = 'active'
      AND registration_status = 'approved'
    )
  );

-- attendance_sessions policies:
-- Admins see all.
-- Course representatives see sessions for their assigned courses.
-- Approved students see finalized sessions or sessions they are enrolled in.
DROP POLICY IF EXISTS attendance_sessions_select ON public.attendance_sessions;
CREATE POLICY attendance_sessions_select ON public.attendance_sessions
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(course_id))
      OR status = 'finalized'
    )
  );

DROP POLICY IF EXISTS attendance_sessions_insert ON public.attendance_sessions;
CREATE POLICY attendance_sessions_insert ON public.attendance_sessions
  FOR INSERT WITH CHECK (
    public.current_user_id() IS NOT NULL
    AND public.can_manage_course_attendance(course_id)
  );

DROP POLICY IF EXISTS attendance_sessions_update ON public.attendance_sessions;
CREATE POLICY attendance_sessions_update ON public.attendance_sessions
  FOR UPDATE USING (
    public.can_manage_course_attendance(course_id)
  )
  WITH CHECK (
    public.can_manage_course_attendance(course_id)
  );

DROP POLICY IF EXISTS attendance_sessions_delete ON public.attendance_sessions;
CREATE POLICY attendance_sessions_delete ON public.attendance_sessions
  FOR DELETE USING (
    public.is_admin()
  );

-- attendance_records policies:
-- Admins see all.
-- Reps see records for sessions of courses they represent.
-- Students see only their own attendance records.
DROP POLICY IF EXISTS attendance_records_select ON public.attendance_records;
CREATE POLICY attendance_records_select ON public.attendance_records
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      public.is_admin()
      OR student_id = public.current_user_id()
      OR public.can_manage_attendance_record(session_id)
    )
  );

DROP POLICY IF EXISTS attendance_records_insert ON public.attendance_records;
CREATE POLICY attendance_records_insert ON public.attendance_records
  FOR INSERT WITH CHECK (
    public.current_user_id() IS NOT NULL
    AND public.can_manage_attendance_record(session_id)
  );

DROP POLICY IF EXISTS attendance_records_update ON public.attendance_records;
CREATE POLICY attendance_records_update ON public.attendance_records
  FOR UPDATE USING (
    public.can_manage_attendance_record(session_id)
  )
  WITH CHECK (
    public.can_manage_attendance_record(session_id)
  );

DROP POLICY IF EXISTS attendance_records_delete ON public.attendance_records;
CREATE POLICY attendance_records_delete ON public.attendance_records
  FOR DELETE USING (
    public.is_admin()
  );

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_sessions TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_records TO classvault_app;
GRANT EXECUTE ON FUNCTION public.sync_attendance_session_students(uuid) TO classvault_app;
