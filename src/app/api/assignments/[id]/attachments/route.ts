import { addAttachment } from '@/server/services/assignments';
import { errorResponse, fail, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { env } from '@/lib/env';

/** Upload one reference file for an assignment. Managers only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return fail('Please choose a file to attach.', 400, 'bad_request');
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength > env.maxUploadBytes) {
      return fail(
        `That file is too large. The maximum upload size is ${Math.floor(env.maxUploadBytes / (1024 * 1024))} MB.`,
        400,
        'bad_request',
      );
    }

    const attachment = await addAttachment(actor, id, {
      filename: file.name,
      declaredType: file.type || null,
      size: bytes.byteLength,
      bytes,
    });

    return json({ ok: true, attachment }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
