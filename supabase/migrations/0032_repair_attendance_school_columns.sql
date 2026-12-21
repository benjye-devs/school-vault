-- Repair: attendance school_id columns missing on partially migrated databases.
--
-- Migration 0029 adds school_id (NOT NULL, FK to schools) to
-- attendance_sessions, attendance_records and attendance_qr_tokens, plus
-- backfills, indexes and the set-school triggers. On a database where 0029
-- was applied incompletely (e.g. pasted statement-by-statement into the SQL
-- editor and interrupted), those columns can be absent while the application
-- code already writes them -- session creation then fails with
-- "column school_id does not exist".
--
-- This migration replays exactly the attendance parts of 0029. Every
-- statement is guarded or idempotent, so it is a no-op on databases that
-- already have 0029 fully applied.

ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);
ALTER TABLE public.attendance_qr_tokens
  ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id);

-- Same backfill order as 0029: courses first, then sessions, then children.
UPDATE public.courses
   SET school_id = '00000000-0000-0000-0000-000000000001'
 WHERE school_id IS NULL;

UPDATE public.attendance_sessions s
   SET school_id = c.school_id
  FROM public.courses c
 WHERE s.course_id = c.id AND s.school_id IS NULL;

UPDATE public.attendance_records r
   SET school_id = s.school_id
  FROM public.attendance_sessions s
 WHERE r.session_id = s.id AND r.school_id IS NULL;

UPDATE public.attendance_qr_tokens t
   SET school_id = s.school_id
  FROM public.attendance_sessions s
 WHERE t.session_id = s.id AND t.school_id IS NULL;

ALTER TABLE public.attendance_sessions ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.attendance_records   ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE public.attendance_qr_tokens ALTER COLUMN school_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS attendance_sessions_school_idx
  ON public.attendance_sessions (school_id, course_id, session_date DESC);
CREATE INDEX IF NOT EXISTS attendance_records_school_idx
  ON public.attendance_records (school_id, session_id);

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
END $$;
