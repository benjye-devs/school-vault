-- 0035: Classes typed in manually by the class rep / administrator.
--
-- Automatic extraction from the uploaded document is best-effort. This
-- migration lets a rep or admin type the timetable in directly (day,
-- times, course, venue, lecturer) and have those classes shown to every
-- member — no file and no AI involved.
--
-- `source` distinguishes typed-in classes ('manual') from document
-- extraction ('extracted'); manual always wins when both exist.
-- `timetable_id` becomes nullable so a rep can enter classes before (or
-- without ever) uploading a timetable document — such entries belong to
-- the school itself. `created_by` records who entered/added the class.
--
-- Run this once in the Supabase SQL Editor, AFTER 0034 (idempotent).

alter table public.published_timetable_entries
  alter column timetable_id drop not null;

alter table public.published_timetable_entries
  add column if not exists source text not null default 'extracted'
    check (source in ('extracted', 'manual'));

alter table public.published_timetable_entries
  add column if not exists created_by uuid references public.profiles(id) on delete set null;

create index if not exists published_entries_school_idx
  on public.published_timetable_entries (school_id, day_of_week, start_time);
