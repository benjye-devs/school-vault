import { z } from 'zod';
import { issueResetToken, revokeResetRequest } from '@/server/services/auth';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  action: z.enum(['issue', 'revoke']).default('issue'),
  ttlMinutes: z.number().int().min(5).max(1440).optional(),
});

/**
 * Issue (or revoke) a one-time password reset token.
 *
 * The plain token is returned exactly once, to the administrator, who hands it
 * to the student. Only its hash is stored.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);

    if (body.action === 'revoke') {
      await revokeResetRequest(actor, id);
      return json({ ok: true, message: 'The reset request has been revoked.' });
    }

    const token = await issueResetToken(actor, id, body.ttlMinutes ?? 60);
    return json({
      ok: true,
      token,
      message:
        'Copy this one-time link and share it with the student. It can be used once and expires shortly.',
    });
  } catch (error) {
    return errorResponse(error);
  }
}
