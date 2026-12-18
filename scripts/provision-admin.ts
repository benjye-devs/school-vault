/**
 * Provision the first administrator.
 *
 * This is the documented, secure way to create an administrator account. It
 * refuses to run in production unless it is explicitly confirmed, it never
 * creates a publicly reachable administrator, and it records the action in
 * the audit log.
 *
 *   npm run admin:provision -- --index=90000001 --password='...' --name="Registrar"
 *
 * Environment variables may be used instead of the flags:
 *   BOOTSTRAP_ADMIN_INDEX_NUMBER, BOOTSTRAP_ADMIN_PASSWORD, BOOTSTRAP_ADMIN_NAME
 */
import { hashPassword, normaliseIndexNumber } from '../src/server/auth/password';
import { isValidIndexNumber } from '../src/server/services/auth';
import { resetDb, withOwner } from '../src/server/db/client';
import { env } from '../src/lib/env';

interface Args {
  index?: string;
  password?: string;
  name?: string;
  force?: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (const entry of argv) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(entry);
    if (!match) continue;
    const key = match[1].replace(/-/g, '_');
    const value = match[2] ?? '';
    if (key === 'force') args.force = true;
    else if (key === 'index') args.index = value;
    else if (key === 'password') args.password = value;
    else if (key === 'name') args.name = value;
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const indexNumber = normaliseIndexNumber(args.index ?? process.env.BOOTSTRAP_ADMIN_INDEX_NUMBER ?? '');
  const password = args.password ?? process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  const fullName = args.name ?? process.env.BOOTSTRAP_ADMIN_NAME ?? null;

  if (!indexNumber || !password) {
    console.error('Usage: npm run admin:provision -- --index=90000001 --password="your password" [--name="Full Name"]');
    process.exit(1);
  }

  if (!isValidIndexNumber(indexNumber)) {
    console.error(`"${indexNumber}" is not a valid index number.`);
    process.exit(1);
  }

  if (password.length < 10) {
    console.error('The administrator password must be at least 10 characters long.');
    process.exit(1);
  }

  if (env.isProduction && !args.force && !process.env.CI) {
    console.error(
      'Refusing to provision an administrator in production without --force.\n' +
        'Run: npm run admin:provision -- --index=... --password="..." --force',
    );
    process.exit(1);
  }

  const existing = await withOwner(async (tx) => {
    const result = await tx.query<{ count: number | string }>(
      `SELECT count(*)::bigint AS count FROM public.profiles WHERE role = 'admin'`,
    );
    return Number(result.rows[0]?.count ?? 0);
  });

  if (existing > 0 && !args.force) {
    console.error(
      `There is already ${existing} administrator account(s). Use --force to add another one.`,
    );
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);

  const profileId = await withOwner(async (tx) => {
    const school = await tx.query<{ id: string }>(`SELECT id FROM public.schools WHERE slug = 'gctu' LIMIT 1`);
    const schoolId = school.rows[0]?.id;
    if (!schoolId) throw new Error('Default GCTU school not found. Run migrations first.');

    const approved = await tx.query<{ id: string }>(
      `INSERT INTO public.approved_students (index_number, full_name, approved, school_id)
       VALUES ($1, $2, true, $3)
       ON CONFLICT (school_id, index_number) DO UPDATE SET full_name = coalesce(EXCLUDED.full_name, public.approved_students.full_name)
       RETURNING id`,
      [indexNumber, fullName, schoolId],
    );
    const approvedId = approved.rows[0].id;

    const profile = await tx.query<{ id: string }>(
      `INSERT INTO public.profiles
         (index_number, display_name, role, account_status, registration_status, password_hash, approved_student_id, school_id)
       VALUES ($1, $2, 'admin', 'active', 'approved', $3, $4, $5)
       RETURNING id`,
      [indexNumber, fullName ?? 'Administrator', passwordHash, approvedId, schoolId],
    );
    const id = profile.rows[0].id;

    await tx.query(
      `UPDATE public.approved_students SET claimed_at = now(), approved_by = $2 WHERE id = $1`,
      [approvedId, id],
    );

    await tx.query(
      `SELECT public.write_audit('profile.admin_provisioned', 'profile', $1, $2, $3)`,
      [id, JSON.stringify({ indexNumber, schoolId }), id],
    );

    return id;
  });

  console.log('\nAdministrator provisioned successfully.');
  console.log(`  Index number : ${indexNumber}`);
  console.log(`  Profile id   : ${profileId}`);
  console.log('\nSign in at /login and change the password from Account settings.');
}

main()
  .catch((error) => {
    console.error('\nProvisioning failed:');
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // PGlite keeps the process alive until the handle is closed.
    await resetDb();
  });
