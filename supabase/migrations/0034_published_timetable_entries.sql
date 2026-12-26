-- 0034: Structured entries extracted from the published timetable document.
--
-- The class rep/admin uploads one official timetable document; the server
-- extracts its classes once (AI) and stores them here so every member gets
-- a week view and the dashboard "next class" card without uploading
-- anything themselves. `timetables.entries_extracted_at` marks that an
-- extraction attempt completed for that document version (even when zero
-- classes could be read), so empty results are not re-extracted on every
-- page view. Publishing a replacement creates a new timetables row with a
-- NULL marker, which re-arms extraction for the new document.
--
-- Run this once in the Supabase SQL Editor (idempotent).

alter table public.timetables
  add column if not exists entries_extracted_at timestamptz;

create table if not exists public.published_timetable_entries (
  id          uuid primary key default gen_random_uuid(),
  timetable_id uuid not null references public.timetables(id) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,
  day_of_week integer not null check (day_of_week between 0 and 6),
  start_time  text not null,
  end_time    text not null,
  course_code text,
  course_title text not null,
  venue       text,
  lecturer    text,
  uncertain   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (timetable_id, day_of_week, start_time, end_time, course_title)
);

create index if not exists published_timetable_entries_timetable_idx
  on public.published_timetable_entries (timetable_id, day_of_week, start_time);

alter table public.published_timetable_entries enable row level security;

drop policy if exists published_timetable_entries_school on public.published_timetable_entries;
create policy published_timetable_entries_school
  on public.published_timetable_entries
  for all
  using (school_id = public.current_school_id())
  with check (school_id = public.current_school_id());

grant select, insert, update, delete on public.published_timetable_entries to classvault_app;
