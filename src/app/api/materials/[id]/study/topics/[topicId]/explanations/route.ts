import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { saveExplanation } from '@/server/services/study-workspace';

export const maxDuration = 60;

const kinds = [
  'overview',
  'simpler',
  'example',
  'steps',
  'define',
  'why',
  'summary',
] as const;

const schema = z.object({
  kind: z.enum(kinds).default('overview'),
  refresh: z.boolean().optional().default(false),
  section: z.number().int().min(1).max(2_000).nullable().optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
});

/** Simplify a topic, or run one of the follow-up study actions on it. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; topicId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, topicId } = await context.params;
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, schema);
    const result = await saveExplanation(actor, id, topicId, body.kind, {
      refresh: body.refresh,
      section: body.section ?? null,
      difficulty: body.difficulty,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
