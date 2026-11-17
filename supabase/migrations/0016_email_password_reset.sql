-- Email-based password recovery.
--
-- The existing admin-assisted flow is preserved. These helpers let the server
-- issue a 30-minute, single-use reset token at request time and e-mail it to
-- the address registered against the index number, without ever disclosing
-- whether that index number exists. All three functions are SECURITY DEFINER
-- and gated by the same `app.allow_auth` switch as the original reset helpers.

-- Issue an e-mailed reset token atomically. Returns no rows for an unknown
-- index number (or an account without an e-mail address), so callers cannot
-- distinguish "no account" from "no delivery possible".
CREATE OR REPLACE FUNCTION public.create_email_password_reset(
  p_index_number text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_ip text
)
RETURNS TABLE (request_id uuid, email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_request_id uuid;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'reset request not permitted' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_token_hash), 0) <> 64 OR p_expires_at IS NULL OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'invalid reset token parameters' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile FROM public.profiles
   WHERE index_number = upper(btrim(p_index_number));

  IF NOT FOUND OR v_profile.email IS NULL OR btrim(v_profile.email) = '' THEN
    RETURN;
  END IF;

  INSERT INTO public.password_reset_requests
    (profile_id, token_hash, status, expires_at, ip_address)
  VALUES
    (v_profile.id, p_token_hash, 'issued', p_expires_at, left(coalesce(p_ip, ''), 64))
  RETURNING id INTO v_request_id;

  PERFORM public.write_audit(
    'password_reset.requested_by_email',
    'password_reset_request',
    v_request_id::text,
    jsonb_build_object('expiresAt', p_expires_at),
    NULL
  );

  RETURN QUERY SELECT v_request_id, v_profile.email;
END $$;

-- Clean up a token whose e-mail could not be delivered. No live credential is
-- left behind, and the audit trail records why it was revoked.
CREATE OR REPLACE FUNCTION public.revoke_email_password_reset(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'reset revocation not permitted' USING ERRCODE = '42501';
  END IF;

  UPDATE public.password_reset_requests
     SET status = 'revoked', token_hash = NULL
   WHERE id = p_request_id AND status = 'issued';

  IF FOUND THEN
    PERFORM public.write_audit(
      'password_reset.revoked',
      'password_reset_request',
      p_request_id::text,
      jsonb_build_object('reason', 'email delivery failed'),
      NULL
    );
  END IF;
END $$;

-- Non-consuming validation used by the reset page before it renders the form.
CREATE OR REPLACE FUNCTION public.inspect_email_password_reset(p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_valid boolean := false;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'reset inspection not permitted' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.password_reset_requests
     WHERE token_hash = p_token_hash
       AND status = 'issued'
       AND expires_at IS NOT NULL
       AND expires_at > now()
  ) INTO v_valid;

  RETURN v_valid;
END $$;

CREATE INDEX IF NOT EXISTS reset_requests_token_hash_idx
  ON public.password_reset_requests (token_hash)
 WHERE token_hash IS NOT NULL;

GRANT EXECUTE ON FUNCTION public.create_email_password_reset(text, text, timestamptz, text) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.revoke_email_password_reset(uuid) TO classvault_app;
GRANT EXECUTE ON FUNCTION public.inspect_email_password_reset(text) TO classvault_app;
