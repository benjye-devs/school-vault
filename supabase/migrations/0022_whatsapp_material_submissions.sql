-- ---------------------------------------------------------------------------
-- WhatsApp material submissions
--
-- Represents a document received from a WhatsApp representative or administrator
-- that is pending administrator approval before being published as a ClassVault
-- course material.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Table: public.whatsapp_material_submissions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_material_submissions (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_message_id         text NOT NULL,
  whatsapp_sender_id          text NOT NULL,
  submitted_by_user_id        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  proposed_course_id          uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  approved_course_id          uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  original_filename           text,
  storage_path                text,
  mime_type                   text,
  file_size                   bigint,
  file_sha256                 text,
  message_caption             text,
  status                      text NOT NULL DEFAULT 'RECEIVED',
  rejection_reason            text,
  reviewed_by                 uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at                 timestamptz,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT whatsapp_material_submissions_status_check
    CHECK (status IN ('RECEIVED', 'PROCESSING', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'FAILED')),

  CONSTRAINT whatsapp_material_submissions_file_check
    CHECK (
      status = 'FAILED'
      OR (
        original_filename IS NOT NULL
        AND storage_path IS NOT NULL
        AND mime_type IS NOT NULL
        AND file_size IS NOT NULL
        AND file_sha256 IS NOT NULL
      )
    ),

  CONSTRAINT whatsapp_material_submissions_unique_message_id
    UNIQUE (whatsapp_message_id)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS whatsapp_material_submissions_sender_idx
  ON public.whatsapp_material_submissions (submitted_by_user_id);

CREATE INDEX IF NOT EXISTS whatsapp_material_submissions_proposed_idx
  ON public.whatsapp_material_submissions (proposed_course_id);

CREATE INDEX IF NOT EXISTS whatsapp_material_submissions_approved_idx
  ON public.whatsapp_material_submissions (approved_course_id);

CREATE INDEX IF NOT EXISTS whatsapp_material_submissions_status_idx
  ON public.whatsapp_material_submissions (status);

CREATE INDEX IF NOT EXISTS whatsapp_material_submissions_sha256_idx
  ON public.whatsapp_material_submissions (file_sha256);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE public.whatsapp_material_submissions ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Policy: administrators see all submissions
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_select_admin ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_select_admin ON public.whatsapp_material_submissions
  FOR SELECT USING (public.is_admin());

-- ---------------------------------------------------------------------------
-- Policy: course representatives see submissions for their assigned courses
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_select_rep ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_select_rep ON public.whatsapp_material_submissions
  FOR SELECT USING (
    public.is_course_rep() AND public.is_representative_for(proposed_course_id)
  );

-- ---------------------------------------------------------------------------
-- Policy: students may only see their own submitted records (if any)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_select_student ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_select_student ON public.whatsapp_material_submissions
  FOR SELECT USING (
    submitted_by_user_id = public.current_user_id()
  );

-- ---------------------------------------------------------------------------
-- Policy: insert — only approved users may submit
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_insert ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_insert ON public.whatsapp_material_submissions
  FOR INSERT WITH CHECK (
    public.current_user_id() IS NOT NULL
    AND public.is_approved_user()
  );

-- ---------------------------------------------------------------------------
-- Policy: update — only the submitter or an admin may update
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_update ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_update ON public.whatsapp_material_submissions
  FOR UPDATE USING (
    public.is_admin()
    OR (submitted_by_user_id = public.current_user_id() AND status = 'PENDING_REVIEW')
  );

-- ---------------------------------------------------------------------------
-- Policy: delete — only admin may delete
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_delete ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_delete ON public.whatsapp_material_submissions
  FOR DELETE USING (public.is_admin());

-- ---------------------------------------------------------------------------
-- Policy: the signed webhook runs without a user session.
-- The service sets `app.whatsapp_webhook = '1'` inside the transaction only
-- after the Meta signature has been verified, so this does not expose any row
-- to the browser or to a normal request.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS whatsapp_material_submissions_system ON public.whatsapp_material_submissions;
CREATE POLICY whatsapp_material_submissions_system ON public.whatsapp_material_submissions
  FOR ALL
  USING (current_setting('app.whatsapp_webhook', true) = '1')
  WITH CHECK (current_setting('app.whatsapp_webhook', true) = '1');

-- ---------------------------------------------------------------------------
-- Grants for the application role
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_material_submissions TO classvault_app;

GRANT EXECUTE ON FUNCTION public.is_approved_user() TO classvault_app;
GRANT EXECUTE ON FUNCTION public.is_admin() TO classvault_app;
GRANT EXECUTE ON FUNCTION public.is_course_rep() TO classvault_app;
GRANT EXECUTE ON FUNCTION public.is_representative_for(uuid) TO classvault_app;