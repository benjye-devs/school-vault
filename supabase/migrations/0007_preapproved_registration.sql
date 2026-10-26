-- ---------------------------------------------------------------------------
-- Pre-approved index numbers skip manual registration review.
--
-- An index number that is already on the approved list (`approved_students`
-- with `approved = true`) belongs to a student the administrator has already
-- cleared. When that student registers, the account is created as `approved`
-- and can use the library straight away. An index number that is not on the
-- list still registers as `pending` and waits for review.
--
-- The change is limited to the trusted registration function. The
-- administrator review flow, the RLS policies and the review audit trail are
-- unchanged.
-- ---------------------------------------------------------------------------

-- Accounts created before this migration while auto-approval was not in place:
-- a pending account that is already linked to an approved index number has
-- nothing left to review, so approve it. Rejected accounts are left alone.
UPDATE public.profiles p
   SET registration_status = 'approved'
  FROM public.approved_students a
 WHERE p.approved_student_id = a.id
   AND a.approved
   AND p.registration_status = 'pending';

-- `register_student` now reports the status it chose, so the caller can show
-- the right message after registration. The return type changes, which is why
-- the function has to be dropped and recreated rather than replaced.
DROP FUNCTION IF EXISTS public.register_student(text, text, text);
DROP FUNCTION IF EXISTS public.register_student(text, text, text, text, text, text);

CREATE FUNCTION public.register_student(
  p_index_number text,
  p_password_hash text,
  p_display_name text,
  p_email text,
  p_programme text DEFAULT NULL,
  p_level text DEFAULT NULL
)
RETURNS TABLE (profile_id uuid, registration_status public.registration_status)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_approved public.approved_students%ROWTYPE;
  v_has_approval boolean := false;
  v_profile_id uuid;
  v_registration_status public.registration_status;
  v_index_number text := upper(btrim(coalesce(p_index_number, '')));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_constraint text;
BEGIN
  IF current_setting('app.allow_auth', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'registration not permitted' USING ERRCODE = '42501';
  END IF;

  IF v_email = '' THEN
    RAISE EXCEPTION 'EMAIL_REQUIRED' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_approved
    FROM public.approved_students
   WHERE index_number = v_index_number
   FOR UPDATE;
  v_has_approval := FOUND;

  IF v_has_approval THEN
    IF NOT v_approved.approved THEN
      RAISE EXCEPTION 'APPROVAL_REVOKED' USING ERRCODE = 'P0002';
    END IF;
    IF v_approved.claimed_at IS NOT NULL THEN
      RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE index_number = v_index_number) THEN
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION 'EMAIL_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END IF;

  -- A matching approved index number is the administrator's approval, so the
  -- account starts usable. Everyone else waits for review.
  v_registration_status := CASE
    WHEN v_has_approval THEN 'approved'::public.registration_status
    ELSE 'pending'::public.registration_status
  END;

  BEGIN
    INSERT INTO public.profiles (
      index_number, display_name, email, programme, level,
      role, registration_status, password_hash, approved_student_id
    )
    VALUES (
      v_index_number,
      coalesce(nullif(btrim(p_display_name), ''), v_approved.full_name, v_index_number),
      v_email,
      nullif(btrim(coalesce(p_programme, '')), ''),
      nullif(btrim(coalesce(p_level, '')), ''),
      'student',
      v_registration_status,
      p_password_hash,
      CASE WHEN v_has_approval THEN v_approved.id ELSE NULL END
    )
    RETURNING id INTO v_profile_id;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint LIKE '%email%' THEN
      RAISE EXCEPTION 'EMAIL_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
    END IF;
    RAISE EXCEPTION 'INDEX_ALREADY_REGISTERED' USING ERRCODE = 'P0002';
  END;

  IF v_has_approval THEN
    UPDATE public.approved_students
       SET claimed_at = now()
     WHERE id = v_approved.id;
  END IF;

  RETURN QUERY SELECT v_profile_id, v_registration_status;
END $$;

GRANT EXECUTE ON FUNCTION public.register_student(text, text, text, text, text, text) TO classvault_app;
