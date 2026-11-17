-- ---------------------------------------------------------------------------
-- Attendance hardening (applied after enrollment, codes and check-in)
--
-- The attendance feature works, but an audit found four ways a signed-in user
-- could get more than their role allows:
--
--  1. 0009 widened `profiles_select_self_or_admin`, letting every course
--     representative read every approved student's whole row, including
--     `password_hash` and `email`. Reps only need a name and index number to
--     take attendance, so the policy is narrowed back to self-or-admin and a
--     scoped directory function supplies the marking board.
--  2. Students could list every finalized session in the database, including
--     sessions for courses they do not attend. They now only see sessions
--     where they have their own record.
--  3. The guard triggers were `SECURITY DEFINER`. That made `current_user` the
--     table owner inside the trigger, so `is_trusted_server()` returned true
--     and the authorisation checks and duplicate-session rule could be
--     bypassed by the application role. The triggers are now
--     `SECURITY INVOKER`, so they see the real acting role.
--  4. A course representative could pass `allowDuplicate` to create a second
--     session for the same course, date and time. Only an administrator may
--     override the duplicate rule now.
--
-- It also closes a correctness gap: returning a record to `pending` clears
-- `marked_by`/`marked_at`, so a pending record is never presented as though it
-- had been marked. The service separately refuses to finalize a manually
-- marked session while any record is pending, and excludes pending records
-- from attendance percentage denominators.
--
-- Idempotent: safe to re-run on a database that already has the base schema.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Scoped directory of students who can be marked
--
-- Administrators and course representatives see the class; a student sees
-- only their own row. No password hashes, e-mail addresses or other private
-- profile columns are exposed.
-- ---------------------------------------------------------------------------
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
       AND (
         public.is_admin()
         OR public.is_course_rep()
         OR p.id = public.current_user_id()
       )
     ORDER BY p.index_number ASC;
END $$;

GRANT EXECUTE ON FUNCTION public.attendance_student_directory() TO classvault_app;

-- Does the acting user have their own attendance record for this session?
-- SECURITY DEFINER so the session visibility policy does not recurse through
-- the record policies.
CREATE OR REPLACE FUNCTION public.has_own_attendance_record(p_session_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.attendance_records r
     WHERE r.session_id = p_session_id
       AND r.student_id = public.current_user_id()
  )
$$;

GRANT EXECUTE ON FUNCTION public.has_own_attendance_record(uuid) TO classvault_app;

-- Eligibility is a narrow, non-sensitive fact. The record guard runs as the
-- caller so its authorisation checks are real, but the narrowed profile policy
-- would hide other students from a course representative. This helper reads
-- only the three eligibility columns and exposes nothing else.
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
  )
$$;

GRANT EXECUTE ON FUNCTION public.is_eligible_for_code_attendance(uuid) TO classvault_app;

-- ---------------------------------------------------------------------------
-- Profile visibility: self or administrator
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT USING (
    id = public.current_user_id()
    OR public.is_admin()
  );

-- ---------------------------------------------------------------------------
-- Session visibility: students only see sessions they have a record in
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS attendance_sessions_select ON public.attendance_sessions;
CREATE POLICY attendance_sessions_select ON public.attendance_sessions
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(course_id))
      OR public.has_own_attendance_record(id)
    )
  );

-- ---------------------------------------------------------------------------
-- Session guard: real caller privileges, admin-only duplicate override
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_attendance_session_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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

    -- Prevent duplicate attendance sessions for the same course, date and
    -- time. Only an administrator may deliberately create a second one.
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

-- ---------------------------------------------------------------------------
-- Record guard: keep enrollment and code check-in rules, run as the caller,
-- and clear markers when a record goes back to pending.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_attendance_record_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_course_id uuid;
  v_session_date date;
  v_has_attendance_code boolean;
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    SELECT course_id, session_date, attendance_code_hash IS NOT NULL
      INTO v_course_id, v_session_date, v_has_attendance_code
      FROM public.attendance_sessions
     WHERE id = NEW.session_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_has_attendance_code THEN
      IF NOT public.is_eligible_for_code_attendance(NEW.student_id) THEN
        RAISE EXCEPTION 'student is not eligible for code-based attendance'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1
        FROM public.course_enrollments e
       WHERE e.course_id = v_course_id
         AND e.student_id = NEW.student_id
         AND e.enrolled_on <= v_session_date
         AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
    ) THEN
      RAISE EXCEPTION 'student is not enrolled in this course on the session date'
        USING ERRCODE = '42501';
    END IF;

    -- Student self check-in, authorised by submit_attendance_code().
    IF TG_OP = 'UPDATE'
       AND current_setting('app.attendance_checkin', true) = '1'
       AND public.current_user_role() = 'student'
       AND public.current_user_id() = OLD.student_id
       AND NEW.student_id = OLD.student_id
       AND NEW.session_id = OLD.session_id
       AND OLD.status = 'pending'
       AND NEW.status IN ('present', 'late') THEN
      NEW.marked_by := public.current_user_id();
      NEW.marked_at := clock_timestamp();
      RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT'
       AND v_has_attendance_code
       AND current_setting('app.attendance_checkin', true) = '1'
       AND public.current_user_role() = 'student'
       AND public.current_user_id() = NEW.student_id
       AND NEW.status = 'pending' THEN
      NEW.marked_by := NULL;
      NEW.marked_at := NULL;
      RETURN NEW;
    END IF;

    IF NOT public.is_trusted_server() AND NOT public.can_manage_course_attendance(v_course_id) THEN
      RAISE EXCEPTION 'you cannot mark or update attendance for that course'
        USING ERRCODE = '42501';
    END IF;

    -- Pending means unmarked: no marker and no marking time.
    IF NEW.status = 'pending' THEN
      NEW.marked_by := NULL;
      NEW.marked_at := NULL;
    ELSE
      IF NEW.marked_by IS NULL THEN
        NEW.marked_by := public.current_user_id();
      END IF;
      IF NEW.marked_at IS NULL THEN
        NEW.marked_at := clock_timestamp();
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

-- Re-create the triggers so they point at the replaced (invoker) functions.
DROP TRIGGER IF EXISTS attendance_sessions_guard_write ON public.attendance_sessions;
CREATE TRIGGER attendance_sessions_guard_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_session_write();

DROP TRIGGER IF EXISTS attendance_records_guard_write ON public.attendance_records;
CREATE TRIGGER attendance_records_guard_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_record_write();
