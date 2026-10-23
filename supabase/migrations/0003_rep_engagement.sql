-- ---------------------------------------------------------------------------
-- Course representative engagement
--
-- There is no enrolment roster in ClassVault: students are not assigned to a
-- course. The honest, available measure of "students for this course" is the
-- number of registered student accounts that have actually engaged with the
-- material the representative is responsible for (read, bookmarked or
-- downloaded).
--
-- Row-level security deliberately hides other people's views, bookmarks and
-- downloads. This SECURITY DEFINER function exposes only aggregate counts for
-- the *caller's own* courses — never another representative's data, and never
-- any individual student.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.representative_student_engagement()
RETURNS TABLE (
  total_students   integer,
  engaged_students integer,
  course_count     integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH my_courses AS (
    SELECT cr.course_id
      FROM public.course_representatives cr
     WHERE cr.profile_id = public.current_user_id()
       AND cr.revoked_at IS NULL
  ),
  students AS (
    SELECT p.id
      FROM public.profiles p
     WHERE p.role = 'student'
       AND p.account_status = 'active'
  ),
  activity AS (
    SELECT v.profile_id AS profile_id, m.course_id
      FROM public.material_views v
      JOIN public.materials m ON m.id = v.material_id
    UNION ALL
    SELECT b.student_id, m.course_id
      FROM public.bookmarks b
      JOIN public.materials m ON m.id = b.material_id
    UNION ALL
    SELECT d.student_id, m.course_id
      FROM public.download_events d
      JOIN public.materials m ON m.id = d.material_id
  ),
  engaged AS (
    SELECT DISTINCT s.id
      FROM students s
      JOIN activity a ON a.profile_id = s.id
     WHERE a.course_id IN (SELECT course_id FROM my_courses)
  )
  SELECT (SELECT count(*)::int FROM students)        AS total_students,
         (SELECT count(*)::int FROM engaged)         AS engaged_students,
         (SELECT count(*)::int FROM my_courses)      AS course_count
$$;

-- Supabase grants EXECUTE on new functions to PUBLIC by default, which would
-- expose it through PostgREST. Only the application role may call it.
REVOKE ALL ON FUNCTION public.representative_student_engagement() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.representative_student_engagement() TO classvault_app;
