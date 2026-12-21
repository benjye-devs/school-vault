-- Restore least-privilege profile visibility and fix the attendance
-- eligibility guard for trusted server-side writes.
--
-- 1. Migration 0029 widened profiles_select_self_or_admin so course
--    representatives could read every same-school student profile row.
--    Row-level security cannot mask columns, so that also exposed
--    password_hash to any representative query. Representatives already
--    have a column-scoped directory (attendance_student_directory() and
--    the profile_directory view), so restore the original policy:
--    a profile is visible only to its owner or a same-school admin.
--
-- 2. Migration 0029 added a same-school condition to
--    is_eligible_for_code_attendance(). current_school_id() is derived
--    from app.user_id, which trusted owner transactions (scripts and
--    server-side maintenance via withOwner) do not set, so the record
--    guard trigger rejected those writes as "student is not eligible".
--    When there is no signed-in actor the write is trusted server code
--    by construction (every user-facing path sets app.user_id), so only
--    enforce the school match for actor-scoped writes.

DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT USING (
    id = public.current_user_id()
    OR (public.is_admin() AND school_id = public.current_school_id())
  );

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
       AND (
         public.current_user_id() IS NULL
         OR p.school_id = public.current_school_id()
       )
  )
$$;
GRANT EXECUTE ON FUNCTION public.is_eligible_for_code_attendance(uuid) TO classvault_app;
