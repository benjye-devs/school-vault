/**
 * Test helpers.
 *
 * The suite runs against the *same* PostgreSQL that production uses — PGlite is
 * PostgreSQL 18 compiled to WebAssembly — so the migrations, the row-level
 * security policies and the guard triggers under test are the real ones.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { getDb, resetDb, withOwner } from '@/server/db/client';
import { hashPassword } from '@/server/auth/password';
import { login, registerStudent } from '@/server/services/auth';
import { env } from '@/lib/env';
import type { Actor, Role } from '@/lib/types';
import { cookieJar } from './setup';

export const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase', 'migrations');

/** A minimal but genuine PDF, used for upload tests. */
export function samplePdf(name = 'lecture'): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n` +
      `2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
      `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\n` +
      `trailer<</Root 1 0 R>>\n%%EOF ${name}\n`,
    'latin1',
  );
}

/**
 * A minimal PDF with a real text layer, so `pdf-parse` can extract the given
 * text. Unlike {@link samplePdf} (which mimics a scanned, text-less PDF),
 * materials built from this take the normal text-extraction path in the AI
 * learning tests. Lines are wrapped at ~72 characters.
 */
export function textPdf(
  text = 'Big-O notation describes the asymptotic upper bound of algorithm growth rates. Binary search runs in O(log n) time because it halves the remaining search space on every step. Linear search runs in O(n) time. These bounds help compare algorithms before implementation.',
): Buffer {
  const escapePdfText = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  // Always include a full sentence so the extracted text clears the
  // extractor's scanned-PDF threshold even for short titles.
  const fullText = `${text} Big-O notation describes the asymptotic upper bound of algorithm growth rates, and binary search halves the remaining search space on every step.`;
  const words = fullText.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current && `${current} ${word}`.length > 72) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);

  const content =
    'BT /F1 14 Tf 18 TL 48 800 Td ' +
    lines.map((line) => `(${escapePdfText(line)}) Tj T*`).join(' ') +
    ' ET';

  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${Buffer.byteLength(content, 'latin1')}>>\nstream\n${content}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];

  let pdf = '%PDF-1.4\n';
  objects.forEach((body, index) => {
    pdf += `${index + 1} 0 obj${body}endobj\n`;
  });
  pdf += 'trailer<</Root 1 0 R>>\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

/** Create a fresh in-memory database with every migration applied in order. */
export async function createTestDatabase(): Promise<void> {
  await resetDb();
  const db = await getDb();
  const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) {
    await db.exec(await readFile(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
}

/** Remove every row, so each test starts from a known state. */
export async function clearDatabase(): Promise<void> {
  await withOwner(async (tx) => {
    await tx.exec(`
      DELETE FROM public.independent_study_topics;
      DELETE FROM public.telegram_processed_updates;
      DELETE FROM public.telegram_bot_states;
      DELETE FROM public.telegram_link_codes;
      DELETE FROM public.telegram_account_links;
      DELETE FROM public.attendance_records;
      DELETE FROM public.attendance_qr_tokens;
      DELETE FROM public.attendance_sessions;
      DELETE FROM public.notifications;
      DELETE FROM public.download_events;
      DELETE FROM public.material_views;
      DELETE FROM public.bookmarks;
      DELETE FROM public.material_answers;
      DELETE FROM public.material_questions;
      DELETE FROM public.assignment_attachments;
      DELETE FROM public.assignments;
      DELETE FROM public.material_requests;
      DELETE FROM public.audit_logs;
      DELETE FROM public.password_reset_requests;
      DELETE FROM public.rate_limits;
      DELETE FROM public.published_timetable_entries;
      DELETE FROM public.student_timetable_entries;
      DELETE FROM public.student_timetable_uploads;
      DELETE FROM public.timetables;
      DELETE FROM public.material_folders;
      DELETE FROM public.materials;
      DELETE FROM public.course_representatives;
      DELETE FROM public.sessions;
      DELETE FROM public.courses;
      DELETE FROM public.profiles;
      DELETE FROM public.approved_students;
    `);
  });
}

/** Put an index number on the approved list, as an administrator would. */
export async function approveIndexNumber(indexNumber: string, fullName?: string): Promise<void> {
  await withOwner(async (tx) => {
    await tx.query(
      `INSERT INTO public.approved_students (index_number, full_name, approved)
       VALUES ($1, $2, true)
       ON CONFLICT (index_number) DO NOTHING`,
      [indexNumber.toUpperCase(), fullName ?? null],
    );
  });
}

/**
 * Create an account directly, bypassing registration.
 *
 * Used for administrators and course representatives, whose accounts are
 * created through the provisioning path rather than by self-registration.
 */
export async function createAccount(options: {
  indexNumber: string;
  password?: string;
  displayName?: string;
  role?: Role;
}): Promise<{ id: string; indexNumber: string }> {
  const password = options.password ?? 'testpassword1';
  const passwordHash = await hashPassword(password);
  const role = options.role ?? 'student';

  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.profiles
         (index_number, display_name, role, account_status, password_hash)
       VALUES ($1, $2, $3, 'active', $4)
       RETURNING id`,
      [options.indexNumber.toUpperCase(), options.displayName ?? null, role, passwordHash],
    );
    return { id: result.rows[0].id, indexNumber: options.indexNumber.toUpperCase() };
  });
}

/** Register a student through the real registration flow. */
export async function registerTestStudent(options: {
  indexNumber: string;
  password?: string;
  displayName?: string;
  email?: string;
  programme?: string;
  level?: string;
  /**
   * By default the index number is pre-approved, so the new account is usable
   * immediately. Pass false to register like an unknown index number and stay
   * pending for an administrator.
   */
  approve?: boolean;
}): Promise<{ id: string; indexNumber: string }> {
  const password = options.password ?? 'password123';
  const email =
    options.email ??
    `${options.indexNumber.replace(/[^a-z0-9]/gi, '').toLowerCase()}@example.test`;
  const displayName = options.displayName ?? `Student ${options.indexNumber}`;
  if (options.approve !== false) {
    await approveIndexNumber(options.indexNumber, displayName);
  }
  const { profileId } = await registerStudent({
    indexNumber: options.indexNumber,
    password,
    confirmPassword: password,
    displayName,
    email,
    programme: options.programme ?? 'BSc Computer Science',
    level: options.level ?? '100',
  });

  // Registration itself now always creates a pending account so an
  // administrator can choose the student's initial courses. Most fixtures need
  // a usable student immediately, so approve the account directly here; tests
  // that cover the review flow pass `approve: false` and exercise it for real.
  if (options.approve !== false) {
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.profiles
            SET registration_status = 'approved', registration_reviewed_at = now()
          WHERE id = $1`,
        [profileId],
      );
    });
  }

  return { id: profileId, indexNumber: options.indexNumber.toUpperCase() };
}

/** Sign in and place the session cookie in the jar. */
export async function signIn(
  indexNumber: string,
  password = 'password123',
): Promise<Actor> {
  const result = await login({ indexNumber, password });
  cookieJar.set(env.sessionCookieName, result.token);
  return result.actor;
}

/** Remove the session cookie, i.e. sign out. */
export function signOut(): void {
  cookieJar.delete(env.sessionCookieName);
}

/** Create a course as an administrator. */
export async function createCourse(
  options: {
    courseName?: string;
    courseCode?: string | null;
    academicYear?: string;
    semester?: number;
  } = {},
): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.courses (course_code, course_name, academic_year, semester)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [
        options.courseCode ?? 'CSC401',
        options.courseName ?? 'Database Systems',
        options.academicYear ?? '2024/2025',
        options.semester ?? 1,
      ],
    );
    return result.rows[0].id;
  });
}

/** Appoint a course representative for one or more courses. */
export async function appointRepresentative(
  profileId: string,
  courseIds: string[],
  assignedBy?: string,
): Promise<void> {
  await withOwner(async (tx) => {
    for (const courseId of courseIds) {
      await tx.query(
        `INSERT INTO public.course_representatives (profile_id, course_id, assigned_by)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [profileId, courseId, assignedBy ?? null],
      );
    }
    await tx.query(`UPDATE public.profiles SET role = 'course_rep' WHERE id = $1`, [profileId]);
  });
}

/** Enroll a student in a course with an explicit effective date. */
export async function enrollTestStudent(
  studentId: string,
  courseId: string,
  enrolledOn = '2026-01-01',
): Promise<void> {
  await withOwner(async (tx) => {
    await tx.query(
      `INSERT INTO public.course_enrollments (student_id, course_id, enrolled_on)
       VALUES ($1, $2, $3)`,
      [studentId, courseId, enrolledOn],
    );
  });
}

/** Build a multipart body for the upload endpoint. */
export function uploadBody(fields: Record<string, string>, file?: File): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, value);
  }
  if (file) form.set('file', file);
  return form;
}

/** A `File` that passes the content checks of the upload policy. */
export function pdfFile(name = 'week-1.pdf', bytes: Buffer = samplePdf()): File {
  return new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });
}
