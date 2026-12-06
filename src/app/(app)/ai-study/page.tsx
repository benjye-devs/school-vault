import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requirePageActor } from '@/server/auth/guards';
import { listMyCourses } from '@/server/services/catalog';
import { AIStudyLanding } from '@/components/ai-study/ai-study-landing';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'AI Study' };

export default async function AIStudyPage() {
  const actor = await requirePageActor();

  const courses = await listMyCourses(actor);

  return (
    <AIStudyLanding
      actor={actor}
      courses={courses}
      aiEnabled={env.hasGemini}
    />
  );
}