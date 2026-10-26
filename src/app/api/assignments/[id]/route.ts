import { z } from 'zod';
import {
  deleteAssignment,
  getAssignment,
  updateAssignment,
} from '@/server/services/assignments';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const assignment = await getAssignment(actor, id);
    return json({ ok: true, assignment });
  } catch (error) {
    return errorResponse(error);
  }
}

const updateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  instructions: z.string().min(1).max(10000).optional(),
  assignedOn: z.string().optional().nullable(),
  dueOn: z.string().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, updateSchema);
    const assignment = await updateAssignment(actor, id, body);
    return json({ ok: true, assignment });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteAssignment(actor, id);
    return json({ ok: true, message: 'The assignment has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
