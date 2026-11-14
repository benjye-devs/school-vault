-- ---------------------------------------------------------------------------
-- Folder metadata
--
-- A folder is still identified by the `materials.topic` text, which keeps the
-- existing data, indexes and row-level security intact. Nested folders are
-- expressed with a slash: "Week 1/Lectures". This table adds the details that
-- a topic string cannot hold on its own — a description and an audit trail —
-- keyed by the course and the normalised folder path.
--
-- The folder *name* is not stored separately: renaming a folder rewrites the
-- topic paths of the material inside it. The row here is only metadata, so a
-- folder that loses all of its material simply stops being listed.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.material_folders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  path        text NOT NULL,
  -- Lower-cased path for case-insensitive identity, maintained by the database.
  path_key    text GENERATED ALWAYS AS (lower(btrim(path))) STORED,
  description text,
  created_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT material_folders_path_check CHECK (length(btrim(path)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS material_folders_course_path_key
  ON public.material_folders (course_id, path_key);
CREATE INDEX IF NOT EXISTS material_folders_course_idx
  ON public.material_folders (course_id);

DROP TRIGGER IF EXISTS material_folders_touch_updated_at ON public.material_folders;
CREATE TRIGGER material_folders_touch_updated_at
  BEFORE UPDATE ON public.material_folders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.material_folders ENABLE ROW LEVEL SECURITY;

-- Read a folder's details only when the caller can already see material filed
-- in it. A folder that only contains pending submissions stays invisible to
-- students, exactly like the material itself. Administrators see everything,
-- and a course representative can see the folders of a course they serve so
-- the upload form can offer them.
DROP POLICY IF EXISTS material_folders_select ON public.material_folders;
CREATE POLICY material_folders_select ON public.material_folders
  FOR SELECT USING (
    public.is_admin()
    OR (public.is_course_rep() AND public.is_representative_for(course_id))
    OR EXISTS (
      SELECT 1
        FROM public.materials m
       WHERE m.course_id = material_folders.course_id
         AND lower(btrim(m.topic)) = material_folders.path_key
         AND (m.status = 'approved' OR m.uploaded_by = public.current_user_id())
    )
  );

-- Only an administrator may change folder details or delete a folder.
DROP POLICY IF EXISTS material_folders_insert_admin ON public.material_folders;
CREATE POLICY material_folders_insert_admin ON public.material_folders
  FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS material_folders_update_admin ON public.material_folders;
CREATE POLICY material_folders_update_admin ON public.material_folders
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS material_folders_delete_admin ON public.material_folders;
CREATE POLICY material_folders_delete_admin ON public.material_folders
  FOR DELETE USING (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.material_folders TO classvault_app;
