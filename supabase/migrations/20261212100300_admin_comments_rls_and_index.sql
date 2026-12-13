-- Ticket 07: Cross-Publication Comments Moderation
-- 1. Extend public.comments SELECT RLS so users holding `publications:read_all` or
--    `comments:delete_any` can inspect comments even on unpublished publications
--    (evaluated at top level so moderators with only `comments:delete_any` are not
--    blocked by public.publications RLS).
-- 2. Add a B-tree index on public.comments (updated_at DESC) for cross-publication pagination.

DROP POLICY IF EXISTS "Public read comments" ON public.comments;
CREATE POLICY "Public read comments"
  ON public.comments
  FOR SELECT
  TO public
  USING (
    public.has_permission('publications:read_all')
    OR public.has_permission('comments:delete_any')
    OR EXISTS (
      SELECT 1
      FROM public.publications p
      WHERE p.id = comments.publication_id
        AND (
          p.status = 'published'::public.publication_status
          OR p.author_id = auth.uid()
          OR (
            p.status = 'in_review'::public.publication_status
            AND public.has_permission('publications:review')
          )
          OR public.has_permission('publications:update_any')
          OR public.has_permission('publications:delete_any')
        )
    )
  );

CREATE INDEX IF NOT EXISTS idx_comments_updated_at_desc
  ON public.comments (updated_at DESC);
