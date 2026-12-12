-- Admin Panel: Extend admin_get_storage_stats() with file-type breakdown (images vs. other).
-- Drops and recreates the function because RETURNS TABLE columns are extended.

DROP FUNCTION IF EXISTS public.admin_get_storage_stats();

CREATE OR REPLACE FUNCTION public.admin_get_storage_stats()
RETURNS TABLE (
  total_count bigint,
  total_bytes bigint,
  users_count bigint,
  users_bytes bigint,
  publications_count bigint,
  publications_bytes bigint,
  legacy_count bigint,
  legacy_bytes bigint,
  image_count bigint,
  other_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.has_permission('storage:read') THEN
    RAISE EXCEPTION 'Permission denied: storage:read required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH media_objects AS (
    SELECT
      o.name,
      CASE
        WHEN (o.metadata->>'size') ~ '^\d+$' THEN (o.metadata->>'size')::bigint
        ELSE 0::bigint
      END AS size_bytes,
      COALESCE(o.metadata->>'mimetype', '') AS mime_type
    FROM storage.objects AS o
    WHERE o.bucket_id = 'media'
  )
  SELECT
    COUNT(*)::bigint AS total_count,
    COALESCE(SUM(m.size_bytes), 0)::bigint AS total_bytes,
    COUNT(*) FILTER (WHERE starts_with(m.name, 'users/'))::bigint AS users_count,
    COALESCE(SUM(m.size_bytes) FILTER (WHERE starts_with(m.name, 'users/')), 0)::bigint AS users_bytes,
    COUNT(*) FILTER (WHERE starts_with(m.name, 'publications/'))::bigint AS publications_count,
    COALESCE(SUM(m.size_bytes) FILTER (WHERE starts_with(m.name, 'publications/')), 0)::bigint AS publications_bytes,
    COUNT(*) FILTER (
      WHERE NOT starts_with(m.name, 'users/')
        AND NOT starts_with(m.name, 'publications/')
    )::bigint AS legacy_count,
    COALESCE(
      SUM(m.size_bytes) FILTER (
        WHERE NOT starts_with(m.name, 'users/')
          AND NOT starts_with(m.name, 'publications/')
      ),
      0
    )::bigint AS legacy_bytes,
    COUNT(*) FILTER (WHERE m.mime_type LIKE 'image/%')::bigint AS image_count,
    COUNT(*) FILTER (WHERE m.mime_type NOT LIKE 'image/%')::bigint AS other_count
  FROM media_objects AS m;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_storage_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_storage_stats() TO authenticated;
