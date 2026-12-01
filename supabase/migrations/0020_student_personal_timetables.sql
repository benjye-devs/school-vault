-- Personal student timetables.
--
-- Unlike the institutional timetable documents managed by administrators and
-- course representatives, these records belong to one student. They are created
-- from an uploaded photo/PDF after the student reviews the extracted entries.

CREATE TABLE IF NOT EXISTS public.student_timetable_uploads (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path        text NOT NULL UNIQUE,
  original_filename   text NOT NULL,
  file_type           text NOT NULL,
  file_size           bigint NOT NULL CHECK (file_size > 0),
  status              text NOT NULL CHECK (status IN ('uploaded','processing','review_required','saved','failed')),
  extracted_entries   jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings            jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_message       text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.student_timetable_entries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  upload_id      uuid REFERENCES public.student_timetable_uploads(id) ON DELETE SET NULL,
  day_of_week    smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time     time NOT NULL,
  end_time       time NOT NULL CHECK (end_time > start_time),
  course_code    text,
  course_title   text NOT NULL CHECK (length(btrim(course_title)) > 0),
  venue          text,
  lecturer       text,
  uncertain      boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_timetable_uploads_profile_idx
  ON public.student_timetable_uploads (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS student_timetable_entries_profile_idx
  ON public.student_timetable_entries (profile_id, day_of_week, start_time);

ALTER TABLE public.student_timetable_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_timetable_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS student_timetable_uploads_owner ON public.student_timetable_uploads;
CREATE POLICY student_timetable_uploads_owner ON public.student_timetable_uploads
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

DROP POLICY IF EXISTS student_timetable_entries_owner ON public.student_timetable_entries;
CREATE POLICY student_timetable_entries_owner ON public.student_timetable_entries
  FOR ALL USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_timetable_uploads TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_timetable_entries TO classvault_app;