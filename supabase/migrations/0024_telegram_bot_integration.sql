-- ---------------------------------------------------------------------------
-- Telegram bot integration
--
-- Allows approved, active course representatives to link a Telegram account
-- and submit PDF/PPT/PPTX materials through @GCTU_ClassVaultBot. Uploaded
-- materials are created as normal pending rows in public.materials and go
-- through the existing administrator moderation workflow.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.telegram_account_links (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_user_id   bigint NOT NULL,
  telegram_chat_id   bigint NOT NULL,
  telegram_username  text,
  linked_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at         timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS telegram_account_links_user_active_idx
  ON public.telegram_account_links (telegram_user_id)
  WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS telegram_account_links_profile_active_idx
  ON public.telegram_account_links (profile_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS telegram_account_links_profile_idx
  ON public.telegram_account_links (profile_id, linked_at DESC);

CREATE TABLE IF NOT EXISTS public.telegram_link_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_link_codes_profile_idx
  ON public.telegram_link_codes (profile_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS telegram_link_codes_hash_idx
  ON public.telegram_link_codes (code_hash);

CREATE TABLE IF NOT EXISTS public.telegram_bot_states (
  telegram_user_id bigint PRIMARY KEY,
  profile_id       uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  state            text NOT NULL,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at       timestamptz NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_bot_states_expires_idx
  ON public.telegram_bot_states (expires_at);

CREATE TABLE IF NOT EXISTS public.telegram_processed_updates (
  update_id        bigint PRIMARY KEY,
  telegram_user_id bigint,
  message_id       bigint,
  action           text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_processed_updates_created_idx
  ON public.telegram_processed_updates (created_at DESC);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS telegram_bot_states_touch_updated_at ON public.telegram_bot_states;
CREATE TRIGGER telegram_bot_states_touch_updated_at
BEFORE UPDATE ON public.telegram_bot_states
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
ALTER TABLE public.telegram_account_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_link_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_bot_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_processed_updates ENABLE ROW LEVEL SECURITY;

-- Account links: owner can see their own link; admins can see all. No direct
-- client-side inserts/updates/deletes (service manages linking).
DROP POLICY IF EXISTS telegram_links_select ON public.telegram_account_links;
CREATE POLICY telegram_links_select ON public.telegram_account_links
  FOR SELECT
  USING (profile_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS telegram_links_admin_delete ON public.telegram_account_links;
CREATE POLICY telegram_links_admin_delete ON public.telegram_account_links
  FOR DELETE
  USING (public.is_admin());

-- Owners may revoke their own link (unlink). They may not move a link to a
-- different profile; the WITH CHECK keeps profile_id pinned to the caller.
DROP POLICY IF EXISTS telegram_links_owner_update ON public.telegram_account_links;
CREATE POLICY telegram_links_owner_update ON public.telegram_account_links
  FOR UPDATE
  USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Link codes contain only hashes, but they are still sensitive. Only admins may
-- read them directly; owners manage codes through server endpoints.
DROP POLICY IF EXISTS telegram_link_codes_admin_select ON public.telegram_link_codes;
CREATE POLICY telegram_link_codes_admin_select ON public.telegram_link_codes
  FOR SELECT
  USING (public.is_admin());

-- A representative may create and invalidate their own link codes. The
-- application stores only hashes, and the bot consumes a code at most once.
DROP POLICY IF EXISTS telegram_link_codes_owner_insert ON public.telegram_link_codes;
CREATE POLICY telegram_link_codes_owner_insert ON public.telegram_link_codes
  FOR INSERT
  WITH CHECK (profile_id = public.current_user_id() AND public.is_course_rep());

DROP POLICY IF EXISTS telegram_link_codes_owner_update ON public.telegram_link_codes;
CREATE POLICY telegram_link_codes_owner_update ON public.telegram_link_codes
  FOR UPDATE
  USING (profile_id = public.current_user_id())
  WITH CHECK (profile_id = public.current_user_id());

-- Bot state / processed updates are server-only.
DROP POLICY IF EXISTS telegram_bot_states_admin_select ON public.telegram_bot_states;
CREATE POLICY telegram_bot_states_admin_select ON public.telegram_bot_states
  FOR SELECT
  USING (public.is_admin());

DROP POLICY IF EXISTS telegram_processed_updates_admin_select ON public.telegram_processed_updates;
CREATE POLICY telegram_processed_updates_admin_select ON public.telegram_processed_updates
  FOR SELECT
  USING (public.is_admin());

-- Webhook/system access (transaction-local GUC set by the server after secret
-- verification). This mirrors the WhatsApp webhook pattern.
DROP POLICY IF EXISTS telegram_links_system ON public.telegram_account_links;
CREATE POLICY telegram_links_system ON public.telegram_account_links
  FOR ALL
  USING (current_setting('app.telegram_webhook', true) = '1')
  WITH CHECK (current_setting('app.telegram_webhook', true) = '1');

DROP POLICY IF EXISTS telegram_link_codes_system ON public.telegram_link_codes;
CREATE POLICY telegram_link_codes_system ON public.telegram_link_codes
  FOR ALL
  USING (current_setting('app.telegram_webhook', true) = '1')
  WITH CHECK (current_setting('app.telegram_webhook', true) = '1');

DROP POLICY IF EXISTS telegram_bot_states_system ON public.telegram_bot_states;
CREATE POLICY telegram_bot_states_system ON public.telegram_bot_states
  FOR ALL
  USING (current_setting('app.telegram_webhook', true) = '1')
  WITH CHECK (current_setting('app.telegram_webhook', true) = '1');

DROP POLICY IF EXISTS telegram_processed_updates_system ON public.telegram_processed_updates;
CREATE POLICY telegram_processed_updates_system ON public.telegram_processed_updates
  FOR ALL
  USING (current_setting('app.telegram_webhook', true) = '1')
  WITH CHECK (current_setting('app.telegram_webhook', true) = '1');

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_account_links TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_link_codes TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_bot_states TO classvault_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_processed_updates TO classvault_app;
