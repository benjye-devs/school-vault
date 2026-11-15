/**
 * Authorization guards.
 *
 * Every guard derives the decision from server-side records. Nothing here
 * trusts a role, a course id or an ownership claim that came in on the
 * request.
 */
import { redirect } from 'next/navigation';
import type { Actor, Role } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { forbidden, unauthorized } from '@/server/errors';
import { getActor } from '@/server/auth/session';

export function isAdmin(actor: Actor | null): boolean {
  return actor?.role === 'admin';
}

export function isCourseRep(actor: Actor | null): boolean {
  return actor?.role === 'course_rep';
}

/** Only an approved registration may use the library or assignments. */
export function isApproved(actor: Actor | null): boolean {
  return Boolean(actor && actor.accountStatus === 'active' && actor.registrationStatus === 'approved');
}

/** Students are read-only. Representatives and administrators may upload. */
export function canUpload(actor: Actor | null): boolean {
  return actor?.role === 'admin' || actor?.role === 'course_rep';
}

/** Administrators and course representatives may manage assignments. */
export function canManageAssignments(actor: Actor | null): boolean {
  return actor?.role === 'admin' || actor?.role === 'course_rep';
}

/** Administrators and course representatives may manage attendance. */
export function canManageAttendance(actor: Actor | null): boolean {
  return actor?.role === 'admin' || actor?.role === 'course_rep';
}

/** Only administrators may approve, reject, delete or administer. */
export function canAdminister(actor: Actor | null): boolean {
  return actor?.role === 'admin';
}

/** Throw a 401 when the request is anonymous. */
export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw unauthorized();
  if (!isApproved(actor)) {
    throw forbidden(
      actor.registrationStatus === 'rejected'
        ? 'Your registration was not approved. Contact an administrator.'
        : 'Your registration is still awaiting approval.',
    );
  }
  return actor;
}

/** Throw a 403 when the actor does not hold one of the required roles. */
export function requireRole(actor: Actor, ...roles: Role[]): Actor {
  if (!roles.includes(actor.role)) {
    throw forbidden(
      actor.role === 'student'
        ? 'Your account does not have permission to perform this action.'
        : 'You do not have permission to perform this action.',
    );
  }
  return actor;
}

/**
 * Verify that the actor may upload into the given course.
 *
 * Administrators may upload anywhere. A course representative may only
 * upload into a course they are currently assigned to — a revoked assignment
 * takes effect immediately.
 */
export async function assertUploadAllowed(actor: Actor, courseId: string): Promise<void> {
  if (actor.role === 'admin') return;

  if (actor.role !== 'course_rep') {
    throw forbidden(
      'Students cannot upload materials. Ask an administrator or your course representative to add it.',
    );
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ allowed: boolean }>(
      'SELECT public.is_representative_for($1) AS allowed',
      [courseId],
    );
    return result.rows;
  });

  if (!rows[0]?.allowed) {
    throw forbidden('You are not a representative for this course, so you cannot upload to it.');
  }
}

/**
 * The non-throwing form of {@link assertUploadAllowed}, for pages that simply
 * want to know whether to offer an upload link.
 */
export async function canUploadIntoCourse(actor: Actor, courseId: string): Promise<boolean> {
  if (actor.role === 'admin') return true;
  if (actor.role !== 'course_rep') return false;

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ allowed: boolean }>(
      'SELECT public.is_representative_for($1) AS allowed',
      [courseId],
    );
    return result.rows;
  });
  return rows[0]?.allowed === true;
}

/**
 * Verify that the actor may set assignments for the given course.
 *
 * Administrators may manage every course; a course representative only the
 * courses they currently represent. Students may never manage assignments.
 */
export async function assertAssignmentManager(actor: Actor, courseId: string): Promise<void> {
  if (actor.role === 'admin') return;

  if (actor.role !== 'course_rep') {
    throw forbidden('Students cannot create or change assignments.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ allowed: boolean }>(
      'SELECT public.is_representative_for($1) AS allowed',
      [courseId],
    );
    return result.rows;
  });

  if (!rows[0]?.allowed) {
    throw forbidden('You are not a representative for this course, so you cannot manage its assignments.');
  }
}

/**
 * Verify that the actor may manage attendance for the given course.
 *
 * Administrators may manage every course; a course representative only the
 * courses they currently represent. Students may never manage attendance.
 */
export async function assertAttendanceManager(actor: Actor, courseId: string): Promise<void> {
  if (actor.role === 'admin') return;

  if (actor.role !== 'course_rep') {
    throw forbidden('Students cannot create or manage attendance.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ allowed: boolean }>(
      'SELECT public.is_representative_for($1) AS allowed',
      [courseId],
    );
    return result.rows;
  });

  if (!rows[0]?.allowed) {
    throw forbidden('You are not a representative for this course, so you cannot manage its attendance.');
  }
}

/* -------------------------------------------------------------------------- */
/* Page guards (redirect instead of throwing)                                  */
/* -------------------------------------------------------------------------- */

export async function requirePageActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!isApproved(actor)) redirect('/pending');
  return actor;
}

export async function requirePageAdmin(): Promise<Actor> {
  const actor = await requirePageActor();
  if (actor.role !== 'admin') redirect('/dashboard');
  return actor;
}

export async function requirePageUploader(): Promise<Actor> {
  const actor = await requirePageActor();
  if (!canUpload(actor)) redirect('/dashboard?denied=upload');
  return actor;
}
