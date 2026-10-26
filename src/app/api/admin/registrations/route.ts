import { z } from 'zod';
import { listRegistrations } from '@/server/services/admin';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const querySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  q: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const parsed = querySchema.parse(Object.fromEntries(url.searchParams));
    const registrations = await listRegistrations(actor, parsed);
    return json({ ok: true, ...registrations });
  } catch (error) {
    return errorResponse(error);
  }
}
