import type { Actor } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { forbidden, notFound } from '@/server/errors';

export interface SchoolSettings {
  id: string;
  slug: string;
  name: string;
  shortName: string | null;
  abbreviation: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  country: string | null;
  academicYear: string | null;
  logoPath: string | null;
  levelStructure: string | null;
  brandColor: string | null;
}

export async function getMySchoolSettings(actor: Actor): Promise<SchoolSettings> {
  const row = await withActor(actor.id, async (tx) => {
    const r = await tx.query<SchoolSettingsRow>(
      `SELECT id, slug, name, short_name, abbreviation, address, email, phone, website, country,
              academic_year, logo_path, level_structure, brand_color
         FROM public.schools WHERE id = $1`,
      [actor.schoolId],
    );
    return r.rows[0];
  });
  if (!row) throw notFound('School settings could not be found.');
  return mapSchool(row);
}

interface SchoolSettingsRow {
  id: string; slug: string; name: string; short_name: string | null; abbreviation: string | null;
  address: string | null; email: string | null; phone: string | null; website: string | null;
  country: string | null; academic_year: string | null; logo_path: string | null; level_structure: string | null;
  brand_color: string | null;
}
function mapSchool(row: SchoolSettingsRow): SchoolSettings {
  return {
    id: row.id, slug: row.slug, name: row.name, shortName: row.short_name, abbreviation: row.abbreviation,
    address: row.address, email: row.email, phone: row.phone, website: row.website, country: row.country,
    academicYear: row.academic_year, logoPath: row.logo_path, levelStructure: row.level_structure,
    brandColor: row.brand_color,
  };
}

export interface UpdateSchoolInput {
  name: string;
  shortName?: string | null;
  abbreviation?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  country?: string | null;
  academicYear?: string | null;
  levelStructure?: string | null;
  logoPath?: string | null;
  brandColor?: string | null;
}

export async function updateMySchoolSettings(actor: Actor, input: UpdateSchoolInput): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only a school administrator can update school settings.');
  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.schools
          SET name=$2, short_name=$3, abbreviation=$4, address=$5, email=$6, phone=$7, website=$8,
              country=$9, academic_year=$10, level_structure=$11, logo_path=COALESCE($12, logo_path),
              brand_color=$13
        WHERE id=$1`,
      [actor.schoolId, input.name.trim(), input.shortName?.trim() || null, input.abbreviation?.trim() || null,
       input.address?.trim() || null, input.email?.trim() || null, input.phone?.trim() || null,
       input.website?.trim() || null, input.country?.trim() || null, input.academicYear?.trim() || null,
       input.levelStructure?.trim() || null, input.logoPath ?? null,
       input.brandColor && /^#[0-9a-fA-F]{6}$/.test(input.brandColor) ? input.brandColor : null],
    );
    await tx.query(
      `SELECT public.write_audit('school.updated','school',$1,$2,$3)`,
      [actor.schoolId, JSON.stringify({ name: input.name }), actor.id],
    );
  });
}

export async function listPublicSchools(): Promise<Array<Pick<SchoolSettings,'id'|'slug'|'name'|'shortName'|'abbreviation'|'logoPath'>>> {
  // Public list for login/register picker. Uses owner tx (no actor) but only non-sensitive columns.
  const { withOwner } = await import('@/server/db/client');
  return withOwner(async (tx) => {
    const r = await tx.query<SchoolSettingsRow>(`SELECT id, slug, name, short_name, abbreviation, address, email, phone, website, country, academic_year, logo_path, level_structure, brand_color FROM public.schools WHERE is_active = true ORDER BY name ASC`);
    return r.rows.map(mapSchool).map(s => ({ id: s.id, slug: s.slug, name: s.name, shortName: s.shortName, abbreviation: s.abbreviation, logoPath: s.logoPath }));
  });
}
