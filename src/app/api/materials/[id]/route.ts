import { z } from 'zod';
import { getMaterial, updateMaterial, deleteMaterial } from '@/server/services/materials';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const patchSchema = z.object({
  title: z.string().min(1).optional(),
  topic: z.string().max(300).nullable().optional(),
  description: z.string().max(5000).nullable().optional(),
  lecturerName: z.string().max(200).nullable().optional(),
  academicYear: z.string().min(1).optional(),
  semester: z.number().int().min(1).max(3).optional(),
  courseId: z.uuid().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const material = await getMaterial(actor, id);
    return json({ ok: true, material });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Edit a material, or replace the file behind it.
 *
 * A course representative may only edit their own submission. Students may
 * not edit anything at all.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const field = (name: string): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value : '';
      };

      const semesterRaw = field('semester');
      const input: Parameters<typeof updateMaterial>[2] = {
        title: field('title') || undefined,
        topic: field('topic') || null,
        description: field('description') || null,
        lecturerName: field('lecturerName') || null,
        academicYear: field('academicYear') || undefined,
        semester: semesterRaw ? Number.parseInt(semesterRaw, 10) : undefined,
        courseId: field('courseId') || undefined,
      };

      const file = form.get('file');
      if (file instanceof File && file.size > 0) {
        const bytes = Buffer.from(await file.arrayBuffer());
        input.file = {
          filename: file.name,
          declaredType: file.type || null,
          size: bytes.byteLength,
          bytes,
        };
      }

      const material = await updateMaterial(actor, id, input);
      return json({ ok: true, material });
    }

    const body = await parseBody(request, patchSchema);
    const material = await updateMaterial(actor, id, body);
    return json({ ok: true, material });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * A material may be deleted by an administrator, or by the course
 * representative who uploaded it.
 */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteMaterial(actor, id);
    return json({ ok: true, message: 'The material has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
