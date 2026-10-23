-- ---------------------------------------------------------------------------
-- Timetables
--
-- A timetable is published as a document, not entered lecture by lecture.
-- Administrators publish directly; course representatives may propose a
-- replacement that only becomes official once an administrator approves it.
--
-- Exactly one timetable is active at a time. Publishing or approving a new one
-- moves the previous active timetable to `superseded`, keeping its file and
-- metadata available as replacement history.
-- ---------------------------------------------------------------------------

DO $$ BEGIN
  CREATE TYPE public.timetable_status AS ENUM ('pending', 'active', 'superseded', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.timetables (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title               text NOT NULL,
  description         text,
  academic_year       text NOT NULL,
  semester            integer NOT NULL,
  storage_path        text NOT NULL,
  original_filename   text NOT NULL,
  file_type           text NOT NULL,
  file_size           bigint NOT NULL,
  uploaded_by         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status              public.timetable_status NOT NULL DEFAULT 'pending',
  replaces_id         uuid REFERENCES public.timetables(id) ON DELETE SET NULL,
  moderation_feedback text,
  approved_by         uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at         timestamptz,
  published_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT timetables_storage_path_key UNIQUE (storage_path),
  CONSTRAINT timetables_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT timetables_academic_year_check CHECK (length(btrim(academic_year)) > 0),
  CONSTRAINT timetables_semester_check CHECK (semester BETWEEN 1 AND 3),
  CONSTRAINT timetables_file_size_check CHECK (file_size > 0)
);

-- One official timetable at a time. A partial unique index on the status
-- itself means at most one row can hold the value 'active'.
CREATE UNIQUE INDEX IF NOT EXISTS timetables_single_active
  ON public.timetables (status) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS timetables_status_idx     ON public.timetables (status);
CREATE INDEX IF NOT EXISTS timetables_term_idx       ON public.timetables (academic_year, semester);
CREATE INDEX IF NOT EXISTS timetables_uploader_idx   ON public.timetables (uploaded_by);
CREATE INDEX IF NOT EXISTS timetables_created_at_idx ON public.timetables (created_at DESC);

DROP TRIGGER IF EXISTS timetables_touch_updated_at ON public.timetables;
CREATE TRIGGER timetables_touch_updated_at BEFORE UPDATE ON public.timetables
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.timetables ENABLE ROW LEVEL SECURITY;

-- Published timetables (the active one and earlier versions) are readable by
-- every signed-in user. A pending or rejected proposal is only visible to the
-- person who submitted it and to administrators.
DROP POLICY IF EXISTS timetables_select ON public.timetables;
CREATE POLICY timetables_select ON public.timetables
  FOR SELECT USING (
    status IN ('active', 'superseded')
    OR uploaded_by = public.current_user_id()
    OR public.is_admin()
  );

-- Administrators may publish directly. Representatives may only create a
-- pending proposal; they can never publish it themselves.
DROP POLICY IF EXISTS timetables_insert ON public.timetables;
CREATE POLICY timetables_insert ON public.timetables
  FOR INSERT WITH CHECK (
    uploaded_by = public.current_user_id()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND status = 'pending')
    )
  );

-- Publishing, approving, rejecting and replacing are administrative actions.
DROP POLICY IF EXISTS timetables_update_admin ON public.timetables;
CREATE POLICY timetables_update_admin ON public.timetables
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS timetables_delete_admin ON public.timetables;
CREATE POLICY timetables_delete_admin ON public.timetables
  FOR DELETE USING (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.timetables TO classvault_app;
