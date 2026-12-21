-- Authoritative attendance register/report fields.
--
-- Adds explicit programme/level metadata for course offerings and attendance
-- sessions, and an optional phone contact for profiles (used for class rep
-- contact details on attendance registers). Existing rows remain valid.
-- No existing attendance records/check-in/verification data is modified.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone text;

ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS programme text,
  ADD COLUMN IF NOT EXISTS level text;

ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS programme text,
  ADD COLUMN IF NOT EXISTS level text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_phone_length_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_phone_length_check
      CHECK (phone IS NULL OR length(btrim(phone)) <= 60);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'courses_programme_length_check'
  ) THEN
    ALTER TABLE public.courses
      ADD CONSTRAINT courses_programme_length_check
      CHECK (programme IS NULL OR length(btrim(programme)) <= 160);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'courses_level_length_check'
  ) THEN
    ALTER TABLE public.courses
      ADD CONSTRAINT courses_level_length_check
      CHECK (level IS NULL OR length(btrim(level)) <= 60);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_sessions_programme_length_check'
  ) THEN
    ALTER TABLE public.attendance_sessions
      ADD CONSTRAINT attendance_sessions_programme_length_check
      CHECK (programme IS NULL OR length(btrim(programme)) <= 160);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_sessions_level_length_check'
  ) THEN
    ALTER TABLE public.attendance_sessions
      ADD CONSTRAINT attendance_sessions_level_length_check
      CHECK (level IS NULL OR length(btrim(level)) <= 60);
  END IF;
END $$;
