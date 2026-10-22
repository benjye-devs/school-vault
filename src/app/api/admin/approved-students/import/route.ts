import { z } from 'zod';
import { importApprovedStudents } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  content: z.string().min(1, 'Paste the list of index numbers.'),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const result = await importApprovedStudents(actor, body.content);
    return json({ ok: true, result });
  } catch (error) {
    return errorResponse(error);
  }
}
