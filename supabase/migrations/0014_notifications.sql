-- ---------------------------------------------------------------------------
-- In-app notifications
--
-- Every notification is a row owned by one recipient. The application can only
-- read, mark and delete its own rows; the rows themselves are written by
-- SECURITY DEFINER triggers attached to the tables that publish the events, so
-- every code path - including a future script or a direct SQL statement - is
-- covered.
--
-- Delivery is strictly in-app: there is no email column and no push token.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  CREATE TYPE public.notification_kind AS ENUM (
    'material_approved',
    'material_rejected',
    'material_new',
    'question_answered',
    'assignment_new',
    'timetable_published',
    'request_updated'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.notifications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind          public.notification_kind NOT NULL,
  title         text NOT NULL,
  body          text NOT NULL DEFAULT '',
  -- The in-app destination. Kept as text so a notification can survive a
  -- schema change without a migration; the entity columns below cascade.
  href          text,
  -- Who caused the event, for context only.
  actor_id      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  course_id     uuid REFERENCES public.courses(id) ON DELETE CASCADE,
  material_id   uuid REFERENCES public.materials(id) ON DELETE CASCADE,
  assignment_id uuid REFERENCES public.assignments(id) ON DELETE CASCADE,
  timetable_id  uuid REFERENCES public.timetables(id) ON DELETE CASCADE,
  question_id   uuid REFERENCES public.material_questions(id) ON DELETE CASCADE,
  request_id    uuid REFERENCES public.material_requests(id) ON DELETE CASCADE,
  read_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_title_check CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  CONSTRAINT notifications_body_check CHECK (length(body) <= 2000),
  CONSTRAINT notifications_href_check CHECK (href IS NULL OR length(href) <= 2048)
);

CREATE INDEX IF NOT EXISTS notifications_recipient_created_idx
  ON public.notifications (recipient_id, created_at DESC);

-- The bell asks for unread rows on every page, so keep that scan tiny.
CREATE INDEX IF NOT EXISTS notifications_unread_idx
  ON public.notifications (recipient_id) WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS notifications_material_idx
  ON public.notifications (material_id) WHERE material_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_assignment_idx
  ON public.notifications (assignment_id) WHERE assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_timetable_idx
  ON public.notifications (timetable_id) WHERE timetable_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_request_idx
  ON public.notifications (request_id) WHERE request_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own ON public.notifications
  FOR SELECT USING (recipient_id = public.current_user_id());

DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own ON public.notifications
  FOR UPDATE
  USING (recipient_id = public.current_user_id())
  WITH CHECK (recipient_id = public.current_user_id());

DROP POLICY IF EXISTS notifications_delete_own ON public.notifications;
CREATE POLICY notifications_delete_own ON public.notifications
  FOR DELETE USING (recipient_id = public.current_user_id());

-- A recipient may only ever adjust the read marker; a forged PATCH must not be
-- able to rewrite the text, retarget the row or change who owns it.
CREATE OR REPLACE FUNCTION public.guard_notification_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF public.is_trusted_server() THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.href IS DISTINCT FROM OLD.href
     OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.course_id IS DISTINCT FROM OLD.course_id
     OR NEW.material_id IS DISTINCT FROM OLD.material_id
     OR NEW.assignment_id IS DISTINCT FROM OLD.assignment_id
     OR NEW.timetable_id IS DISTINCT FROM OLD.timetable_id
     OR NEW.question_id IS DISTINCT FROM OLD.question_id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'only the read marker of a notification may be changed'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS notifications_guard_update ON public.notifications;
CREATE TRIGGER notifications_guard_update BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.guard_notification_update();

GRANT SELECT, UPDATE, DELETE ON public.notifications TO classvault_app;

-- ---------------------------------------------------------------------------
-- Writing a notification
--
-- Owner-only helper. It is never granted to the application role: only the
-- SECURITY DEFINER trigger functions below may call it, which keeps a signed-in
-- user from fabricating a notification for somebody else.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.notify_user(
  p_recipient  uuid,
  p_kind       public.notification_kind,
  p_title      text,
  p_body       text,
  p_href       text DEFAULT NULL,
  p_actor      uuid DEFAULT NULL,
  p_course     uuid DEFAULT NULL,
  p_material   uuid DEFAULT NULL,
  p_assignment uuid DEFAULT NULL,
  p_timetable  uuid DEFAULT NULL,
  p_question   uuid DEFAULT NULL,
  p_request    uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_recipient IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.notifications
    (recipient_id, kind, title, body, href, actor_id, course_id,
     material_id, assignment_id, timetable_id, question_id, request_id)
  VALUES
    (p_recipient, p_kind, left(p_title, 300), left(coalesce(p_body, ''), 2000),
     left(p_href, 2048), p_actor, p_course, p_material, p_assignment,
     p_timetable, p_question, p_request)
  RETURNING id INTO v_id;

  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.notify_user(
  uuid, public.notification_kind, text, text, text, uuid, uuid, uuid, uuid, uuid, uuid, uuid
) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Material events
--
--  * approval / rejection -> the uploader
--  * first publication   -> every active student and representative, except
--                           the uploader (there is no enrolment table, so the
--                           whole approved class is the audience)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.on_material_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor         uuid := public.current_user_id();
  v_course_name   text;
  v_uploader      text;
BEGIN
  SELECT c.course_name
    INTO v_course_name
    FROM public.courses c
   WHERE c.id = NEW.course_id;

  SELECT coalesce(p.display_name, p.index_number, 'A classmate')
    INTO v_uploader
    FROM public.profiles p
   WHERE p.id = NEW.uploaded_by;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'approved' THEN
      INSERT INTO public.notifications
        (recipient_id, kind, title, body, href, actor_id, course_id, material_id)
      SELECT p.id,
             'material_new',
             'New material: ' || left(NEW.title, 150),
             coalesce(v_uploader, 'A classmate') || ' shared new material in ' ||
               coalesce(v_course_name, 'your library') || '.',
             '/materials/' || NEW.id,
             v_actor, NEW.course_id, NEW.id
        FROM public.profiles p
       WHERE p.account_status = 'active'
         AND p.registration_status = 'approved'
         AND p.role IN ('student', 'course_rep')
         AND p.id <> NEW.uploaded_by;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' THEN
    IF NEW.uploaded_by IS DISTINCT FROM v_actor THEN
      PERFORM public.notify_user(
        NEW.uploaded_by,
        'material_approved',
        'Material approved',
        'Your material "' || left(NEW.title, 150) || '" is now visible in ' ||
          coalesce(v_course_name, 'the library') || '.',
        '/materials/' || NEW.id,
        v_actor,
        NEW.course_id,
        NEW.id
      );
    END IF;

    INSERT INTO public.notifications
      (recipient_id, kind, title, body, href, actor_id, course_id, material_id)
    SELECT p.id,
           'material_new',
           'New material: ' || left(NEW.title, 150),
           coalesce(v_uploader, 'A classmate') || ' shared new material in ' ||
             coalesce(v_course_name, 'your library') || '.',
           '/materials/' || NEW.id,
           v_actor, NEW.course_id, NEW.id
      FROM public.profiles p
     WHERE p.account_status = 'active'
       AND p.registration_status = 'approved'
       AND p.role IN ('student', 'course_rep')
       AND p.id <> NEW.uploaded_by;

  ELSIF NEW.status = 'rejected' THEN
    PERFORM public.notify_user(
      NEW.uploaded_by,
      'material_rejected',
      'Material needs changes',
      'Your material "' || left(NEW.title, 150) || '" was not approved.' ||
        CASE
          WHEN NEW.moderation_feedback IS NULL OR btrim(NEW.moderation_feedback) = '' THEN ''
          ELSE ' ' || left(NEW.moderation_feedback, 1000)
        END,
      '/materials/' || NEW.id,
      v_actor,
      NEW.course_id,
      NEW.id
    );
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS materials_notify_events ON public.materials;
CREATE TRIGGER materials_notify_events AFTER INSERT OR UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.on_material_notification();

-- ---------------------------------------------------------------------------
-- Assignment published
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.on_assignment_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor       uuid := public.current_user_id();
  v_course_name text;
BEGIN
  IF NEW.status <> 'published' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN
    RETURN NEW;
  END IF;

  SELECT c.course_name
    INTO v_course_name
    FROM public.courses c
   WHERE c.id = NEW.course_id;

  INSERT INTO public.notifications
    (recipient_id, kind, title, body, href, actor_id, course_id, assignment_id)
  SELECT p.id,
         'assignment_new',
         'New assignment: ' || left(NEW.title, 150),
         coalesce(v_course_name, 'Your course') || ' - due ' ||
           to_char(NEW.due_on, 'FMDD Mon YYYY') || '.',
         '/assignments/' || NEW.id,
         v_actor, NEW.course_id, NEW.id
    FROM public.profiles p
   WHERE p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND p.role IN ('student', 'course_rep')
     AND p.id <> NEW.created_by
     AND p.id IS DISTINCT FROM v_actor;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS assignments_notify_events ON public.assignments;
CREATE TRIGGER assignments_notify_events AFTER INSERT OR UPDATE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.on_assignment_notification();

-- ---------------------------------------------------------------------------
-- Timetable published
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.on_timetable_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := public.current_user_id();
BEGIN
  IF NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'active' THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications
    (recipient_id, kind, title, body, href, actor_id, timetable_id)
  SELECT p.id,
         'timetable_published',
         'Timetable published',
         left(NEW.title, 150) || ' for ' || NEW.academic_year ||
           ', semester ' || NEW.semester::text || ' is now available.',
         '/timetable',
         v_actor, NEW.id
    FROM public.profiles p
   WHERE p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND p.role IN ('student', 'course_rep')
     AND p.id IS DISTINCT FROM v_actor;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS timetables_notify_events ON public.timetables;
CREATE TRIGGER timetables_notify_events AFTER INSERT OR UPDATE ON public.timetables
  FOR EACH ROW EXECUTE FUNCTION public.on_timetable_notification();

-- ---------------------------------------------------------------------------
-- Answer to a question
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.on_answer_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_question_author uuid;
  v_material_id     uuid;
  v_answerer        text;
BEGIN
  SELECT q.author_id, q.material_id
    INTO v_question_author, v_material_id
    FROM public.material_questions q
   WHERE q.id = NEW.question_id;

  IF v_question_author IS NULL OR v_question_author = NEW.author_id THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(p.display_name, p.index_number, 'A classmate')
    INTO v_answerer
    FROM public.profiles p
   WHERE p.id = NEW.author_id;

  PERFORM public.notify_user(
    v_question_author,
    'question_answered',
    'New answer to your question',
    coalesce(v_answerer, 'A classmate') || ' answered: ' || left(NEW.body, 800),
    '/materials/' || v_material_id || '#question-' || NEW.question_id,
    NEW.author_id,
    NULL,
    v_material_id,
    NULL,
    NULL,
    NEW.question_id,
    NULL
  );

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS material_answers_notify_events ON public.material_answers;
CREATE TRIGGER material_answers_notify_events AFTER INSERT ON public.material_answers
  FOR EACH ROW EXECUTE FUNCTION public.on_answer_notification();

-- ---------------------------------------------------------------------------
-- Request updated
--
-- The student who raised the request hears about a status change, a new note
-- or a linked material. Their own edits never notify them.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.on_request_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_body  text;
BEGIN
  IF NEW.requester_id = v_actor THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.notes IS NOT DISTINCT FROM OLD.notes
     AND NEW.material_id IS NOT DISTINCT FROM OLD.material_id THEN
    RETURN NEW;
  END IF;

  v_body := 'Status: ' || replace(NEW.status::text, '_', ' ') || '.';

  IF NEW.notes IS DISTINCT FROM OLD.notes
     AND NEW.notes IS NOT NULL
     AND btrim(NEW.notes) <> '' THEN
    v_body := v_body || ' Note: ' || left(NEW.notes, 600);
  END IF;

  IF NEW.material_id IS NOT NULL
     AND NEW.material_id IS DISTINCT FROM OLD.material_id THEN
    v_body := v_body || ' A material has been linked to your request.';
  END IF;

  PERFORM public.notify_user(
    NEW.requester_id,
    'request_updated',
    'Request updated: ' || left(NEW.title, 150),
    v_body,
    '/requests#request-' || NEW.id,
    v_actor,
    NEW.course_id,
    NULL,
    NULL,
    NULL,
    NULL,
    NEW.id
  );

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS material_requests_notify_events ON public.material_requests;
CREATE TRIGGER material_requests_notify_events AFTER UPDATE ON public.material_requests
  FOR EACH ROW EXECUTE FUNCTION public.on_request_notification();
