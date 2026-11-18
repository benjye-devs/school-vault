/**
 * Migration runner.
 *
 * Applies every SQL file in `supabase/migrations` in order and records it in
 * `schema_migrations`, so running it twice is safe.
 *
 *   npm run db:migrate
 *
 * Works against Supabase (DATABASE_URL) and against the embedded PGlite
 * database used for local development.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { getDb, withOwner } from '../src/server/db/client';
import { env } from '../src/lib/env';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase', 'migrations');

async function main(): Promise<void> {
  const db = await getDb();
  const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith('.sql')).sort();

  if (files.length === 0) {
    console.log('No migrations found.');
    return;
  }

  await withOwner(async (tx) => {
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  });

  for (const file of files) {
    const applied = await withOwner(async (tx) => {
      const result = await tx.query<{ name: string }>(
        'SELECT name FROM public.schema_migrations WHERE name = $1',
        [file],
      );
      return result.rows.length > 0;
    });

    if (applied) {
      console.log(`- ${file} (already applied)`);
      continue;
    }

    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    console.log(`> applying ${file}`);
    await withOwner(async (tx) => {
      await tx.exec(sql);
      // Some legacy migrations record themselves. This keeps the runner
      // idempotent when that happens instead of failing on a duplicate key.
      await tx.query(
        `INSERT INTO public.schema_migrations (name) VALUES ($1)
         ON CONFLICT (name) DO NOTHING`,
        [file],
      );
    });
  }

  console.log(`\nMigrations complete. ${files.length} file(s) processed.`);
  if (env.usePglite) {
    console.log(`Database: embedded PGlite at ${env.pgliteDataDir}`);
  }
  await db.close();
}

main().catch((error) => {
  console.error('\nMigration failed:');
  console.error(error);
  process.exit(1);
});
