/**
 * Dashboard engagement metrics.
 *
 * A course representative cannot see other students' reading activity through
 * row-level security (and should not). The aggregate is produced by a
 * SECURITY DEFINER function that is scoped to the caller's own courses.
 */
import type { Actor } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toNumber } from '@/server/db/values';
import { forbidden } from '@/server/errors';

export interface RepresentativeEngagement {
  /** Registered, active student accounts on ClassVault. */
  totalStudents: number;
  /** Distinct students who read, bookmarked or downloaded material in the rep's courses. */
  engagedStudents: number;
  /** Active courses the representative is currently assigned to. */
  courseCount: number;
}

interface EngagementRow {
  total_students: number | string;
  engaged_students: number | string;
  course_count: number | string;
}

export async function getRepresentativeEngagement(actor: Actor): Promise<RepresentativeEngagement> {
  if (actor.role !== 'course_rep') {
    throw forbidden('Only a course representative can view this.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<EngagementRow>(
      `SELECT total_students, engaged_students, course_count
         FROM public.representative_student_engagement()`,
    );
    return result.rows;
  });

  const row = rows[0];
  return {
    totalStudents: toNumber(row?.total_students ?? 0),
    engagedStudents: toNumber(row?.engaged_students ?? 0),
    courseCount: toNumber(row?.course_count ?? 0),
  };
}
