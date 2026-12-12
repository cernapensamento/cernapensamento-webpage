-- Admin Panel (Ticket 02): Publications SELECT RLS, Newsletter Dispatches SELECT RLS, and updated_at index
-- Extends public.publications SELECT RLS with has_permission('publications:read_all'),
-- enables permission-gated SELECT on public.newsletter_dispatches for authenticated users,
-- and adds a B-tree index on public.publications (updated_at DESC).

-- 1. Extend public.publications SELECT RLS with publications:read_all
DROP POLICY IF EXISTS "Public and authorized read publications" ON public.publications;
CREATE POLICY "Public and authorized read publications"
  ON public.publications
  FOR SELECT
  USING (
    status = 'published'::public.publication_status
    OR auth.uid() = author_id
    OR (
      status = 'in_review'::public.publication_status
      AND public.has_permission('publications:review')
    )
    OR public.has_permission('publications:read_all')
    OR public.has_permission('publications:update_any')
    OR public.has_permission('publications:delete_any')
  );

-- 2. Grant SELECT on public.newsletter_dispatches to authenticated and gate via RLS
ALTER TABLE public.newsletter_dispatches ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.newsletter_dispatches TO authenticated;

DROP POLICY IF EXISTS "Authorized users can read newsletter dispatches" ON public.newsletter_dispatches;
CREATE POLICY "Authorized users can read newsletter dispatches"
  ON public.newsletter_dispatches
  FOR SELECT
  TO authenticated
  USING (public.has_permission('publications:read_all'));

-- 3. B-tree sort index on public.publications (updated_at DESC)
CREATE INDEX IF NOT EXISTS idx_publications_updated_at_desc
  ON public.publications (updated_at DESC);
