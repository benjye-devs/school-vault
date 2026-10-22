-- ---------------------------------------------------------------------------
-- Harden the public schema for hosted Supabase
--
-- Supabase grants `anon` and `authenticated` broad privileges (including
-- TRUNCATE) on every table created in `public`, so PostgREST exposes them.
-- ClassVault never uses PostgREST with those roles: the application opens its
-- own connection, switches to the unprivileged `classvault_app` role and sets
-- the acting user inside a transaction.
--
-- Revoking the grants is defence in depth. Row-level security already denies
-- these roles, but revoking means a mistaken policy cannot expose data, and
-- TRUNCATE (which RLS does not govern) becomes impossible.
--
-- This migration is a no-op on the embedded PGlite database, which has no
-- `anon` or `authenticated` roles.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated';

    -- Future tables created by this role should not be exposed either.
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated';
  END IF;
END $$;
