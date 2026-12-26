import { z } from 'zod';
import { getMySchoolSettings, updateMySchoolSettings } from '@/server/services/schools';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  name: z.string().min(2).max(200),
  shortName: z.string().max(80).optional().nullable(),
  abbreviation: z.string().max(40).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  email: z.string().email().max(254).optional().nullable().or(z.literal('')),
  phone: z.string().max(60).optional().nullable(),
  website: z.string().max(200).optional().nullable(),
  country: z.string().max(80).optional().nullable(),
  academicYear: z.string().max(40).optional().nullable(),
  levelStructure: z.string().max(120).optional().nullable(),
  logoPath: z.string().max(500).optional().nullable(),
  brandColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Brand colour must be a 6-digit hex colour like #7C3AED.')
    .optional()
    .nullable()
    .or(z.literal('')),
});

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const school = await getMySchoolSettings(actor);
    return json({ ok: true, school });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    await updateMySchoolSettings(actor, { ...body, email: body.email || null });
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
