import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { copyFolderContents, moveFolderContents } from '@/server/services/folders';

const bodySchema = z.object({
  action: z.enum(['move', 'copy']),
  courseId: z.uuid(),
  path: z.string().min(1).max(300),
  destination: z.string().max(300).nullable().default(null),
});

/** Move or copy every file under a folder into another folder. */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, bodySchema);
    const result =
      body.action === 'move'
        ? await moveFolderContents(actor, body.courseId, body.path, body.destination)
        : await copyFolderContents(actor, body.courseId, body.path, body.destination);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
