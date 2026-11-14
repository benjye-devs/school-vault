import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { listFolderTree, updateFolderDetails, deleteFolder } from '@/server/services/folders';

const querySchema = z.object({ courseId: z.uuid() });

/** The folder tree for one course, with direct and rolled-up file counts. */
export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const { courseId } = querySchema.parse(Object.fromEntries(url.searchParams.entries()));
    const tree = await listFolderTree(actor, courseId);
    return json({ ok: true, ...tree });
  } catch (error) {
    return errorResponse(error);
  }
}

const patchSchema = z
  .object({
    courseId: z.uuid(),
    path: z.string().min(1).max(300),
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(5000).nullable().optional(),
  })
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: 'Provide a name or a description to update.',
  });

/** Rename a folder and/or edit its description. Administrators only. */
export async function PATCH(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const { courseId, path, name, description } = await parseBody(request, patchSchema);
    const folder = await updateFolderDetails(actor, courseId, path, { name, description });
    return json({ ok: true, folder });
  } catch (error) {
    return errorResponse(error);
  }
}

const deleteSchema = z.object({
  courseId: z.uuid(),
  path: z.string().min(1).max(300),
  strategy: z.enum(['unfile', 'delete']).default('unfile'),
});

/** Delete a folder, either keeping its files or removing them too. */
export async function DELETE(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const { courseId, path, strategy } = await parseBody(request, deleteSchema);
    const result = await deleteFolder(actor, courseId, path, strategy);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
