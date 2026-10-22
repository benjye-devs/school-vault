/**
 * Seed example course data.
 *
 * Only runs outside production (or with ALLOW_SEED_DATA=true) and never
 * creates users, materials or credentials — just the course catalogue, so the
 * interface has something to show on a fresh install.
 *
 *   npm run db:seed
 */
import { resetDb, withOwner } from '../src/server/db/client';
import { env } from '../src/lib/env';

interface SeedCourse {
  courseCode: string | null;
  courseName: string;
  academicYear: string;
  semester: number;
  description: string;
  lecturerName: string;
}

const COURSES: SeedCourse[] = [
  {
    courseCode: 'CSC401',
    courseName: 'Database Systems',
    academicYear: '2024/2025',
    semester: 1,
    description: 'Relational modelling, SQL, normalisation and transaction processing.',
    lecturerName: 'Dr. A. Mensah',
  },
  {
    courseCode: 'CSC402',
    courseName: 'Software Engineering',
    academicYear: '2024/2025',
    semester: 1,
    description: 'Requirements, design patterns, agile delivery and software maintenance.',
    lecturerName: 'Dr. K. Owusu',
  },
  {
    courseCode: 'CSC405',
    courseName: 'Web Application Development',
    academicYear: '2024/2025',
    semester: 2,
    description: 'HTTP, modern JavaScript, server-side rendering and deployment.',
    lecturerName: 'Dr. L. Boateng',
  },
  {
    courseCode: 'MAT201',
    courseName: 'Discrete Mathematics',
    academicYear: '2024/2025',
    semester: 1,
    description: 'Logic, sets, relations, graphs, counting and combinatorics.',
    lecturerName: 'Dr. N. Tetteh',
  },
  {
    courseCode: 'MAT202',
    courseName: 'Linear Algebra',
    academicYear: '2024/2025',
    semester: 2,
    description: 'Vector spaces, matrices, eigenvalues and linear transformations.',
    lecturerName: 'Prof. E. Adjei',
  },
  {
    courseCode: 'EEC301',
    courseName: 'Digital Signal Processing',
    academicYear: '2024/2025',
    semester: 1,
    description: 'Discrete-time signals, convolution, Z-transform and filtering.',
    lecturerName: 'Dr. M. Sarpong',
  },
  {
    courseCode: 'CHE204',
    courseName: 'Organic Chemistry',
    academicYear: '2024/2025',
    semester: 2,
    description: 'Structure and reactivity, stereochemistry and reaction mechanisms.',
    lecturerName: 'Dr. A. Quartey',
  },
  {
    courseCode: 'BUS210',
    courseName: 'Principles of Accounting',
    academicYear: '2024/2025',
    semester: 1,
    description: 'Double-entry bookkeeping, preparation of financial statements and analysis.',
    lecturerName: 'Mrs. R. Asante',
  },
];

async function main(): Promise<void> {
  if (!env.allowSeedData) {
    console.error(
      'Refusing to seed example data in production.\n' +
        'Set ALLOW_SEED_DATA=true if you really want to run this against a live database.',
    );
    process.exit(1);
  }

  let created = 0;
  let skipped = 0;

  await withOwner(async (tx) => {
    for (const course of COURSES) {
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM public.courses
          WHERE course_name = $1 AND academic_year = $2 AND semester = $3`,
        [course.courseName, course.academicYear, course.semester],
      );
      if (existing.rows.length > 0) {
        skipped += 1;
        continue;
      }

      await tx.query(
        `INSERT INTO public.courses
           (course_code, course_name, academic_year, semester, description, lecturer_name)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          course.courseCode,
          course.courseName,
          course.academicYear,
          course.semester,
          course.description,
          course.lecturerName,
        ],
      );
      created += 1;
    }
  });

  console.log(`Seed complete: ${created} course(s) created, ${skipped} already present.`);
  console.log('No accounts, passwords or materials were created.');
}

main()
  .catch((error) => {
    console.error('\nSeeding failed:');
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // PGlite keeps the process alive until the handle is closed.
    await resetDb();
  });
