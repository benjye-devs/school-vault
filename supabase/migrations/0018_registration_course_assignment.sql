-- ---------------------------------------------------------------------------
-- Every new registration waits for an administrator to approve it and choose
-- the student's initial courses.
--
-- The approved index-number list still authorises the claimed index, but it no
-- longer grants library access on its own: course access is driven by
-- `course_enrollments`, and only an administrator may create those rows. All
-- registrations therefore start as `pending` and pass through the existing
-- review flow, where the administrator selects the courses that match the
-- applicant's programme, level and semester.
--
-- This is a function-only change. No table, policy or grant is modified.
-- ---------------------------------------------------------------------------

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
  v_registration_status public.registration_status := 'pending'::public.registration_status;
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
