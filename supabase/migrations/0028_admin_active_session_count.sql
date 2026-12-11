-- ---------------------------------------------------------------------------
-- Admin-only active session count.
--
-- The sessions table is owner-only under RLS (no admin read policy) so admins
-- cannot enumerate or read other users' session rows/tokens. This function
-- exposes only an aggregate count for platform diagnostics.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.count_active_sessions()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN public.is_admin() THEN (
      SELECT count(*)::bigint FROM public.sessions WHERE expires_at > now()
    )
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.count_active_sessions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_active_sessions() TO classvault_app;
