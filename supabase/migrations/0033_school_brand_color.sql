-- 0033: Per-school brand colour for UI theming.
--
-- Each school may set an accent colour (hex, e.g. '#7C3AED') in
-- Admin → Settings. When set, the app tints its accent tokens with it for
-- members of that school; NULL keeps the ClassVault forest-green default.
-- Run this once in the Supabase SQL Editor (idempotent).

alter table public.schools
  add column if not exists brand_color text;

alter table public.schools
  drop constraint if exists schools_brand_color_hex;

alter table public.schools
  add constraint schools_brand_color_hex
  check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$');

comment on column public.schools.brand_color is
  'Optional per-school accent colour (6-digit hex) used to theme the app UI for members of this school.';
