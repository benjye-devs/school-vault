/**
 * Reset the local development database.
 *
 * Drops the public schema, re-applies every migration and clears the local
 * object storage. It refuses to run against a real Postgres server unless
 * ALLOW_DB_RESET=true is set explicitly, so a stray DATABASE_URL cannot wipe
 * a production database by accident.
 *
 *   npm run db:reset
 */
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { getDb, withOwner } from '../src/server/db/client';
import { env } from '../src/lib/env';

async function main(): Promise<void> {
  if (env.databaseUrl && process.env.ALLOW_DB_RESET !== 'true') {
    console.error(
      'Refusing to reset a remote database without ALLOW_DB_RESET=true.\n' +
        'This command drops every table in the public schema.',
    );
    process.exit(1);
  }

  const db = await getDb();

  console.log('> dropping and recreating the public schema');
  await withOwner(async (tx) => {
    await tx.exec('DROP SCHEMA IF EXISTS public CASCADE;');
    await tx.exec('CREATE SCHEMA public;');
    await tx.exec('GRANT ALL ON SCHEMA public TO public;');
  });

  if (!env.useSupabaseStorage) {
    await rm(path.resolve(env.localStorageDir), { recursive: true, force: true });
    console.log(`> cleared ${env.localStorageDir}`);
  }

  await db.close();
  console.log('Reset complete. Run `npm run db:migrate` to re-apply the schema.');
}

main().catch((error) => {
  console.error('\nReset failed:');
  console.error(error);
  process.exit(1);
});
