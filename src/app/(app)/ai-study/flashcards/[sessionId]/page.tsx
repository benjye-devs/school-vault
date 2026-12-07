import type { Metadata } from 'next';
import { requirePageActor } from '@/server/auth/guards';
import { IndependentStudyWorkspace } from '@/components/ai-study/independent-study-workspace';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Flashcards — AI Study' };

export default async function FlashcardsSessionPage(
  context: { params: Promise<{ sessionId: string }> },
) {
  await requirePageActor();
  const { sessionId } = await context.params;

  return (
    <IndependentStudyWorkspace
      sessionId={sessionId}
      aiEnabled={env.hasGemini}
      initialTab="flashcards"
    />
  );
}
