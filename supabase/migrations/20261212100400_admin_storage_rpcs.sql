-- Admin Panel v1: Read-only Storage stats & keyset-paginated listing RPCs (ADR 0004 & ADR 0005).
-- Queries storage.objects strictly within bucket_id = 'media', with locked search_path
-- and internal public.has_permission('storage:read') enforcement.

CREATE OR REPLACE FUNCTION public.admin_get_storage_stats()
RETURNS TABLE (
  total_count bigint,
  total_bytes bigint,
  users_count bigint,
  users_bytes bigint,
  publications_count bigint,
  publications_bytes bigint,
  legacy_count bigint,
  legacy_bytes bigint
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
      END AS size_bytes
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
    )::bigint AS legacy_bytes
  FROM media_objects AS m;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_storage_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_storage_stats() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_storage_objects(
  p_prefix text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_sort text DEFAULT 'newest',
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_size bigint DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 25
)
RETURNS TABLE (
  id uuid,
  name text,
  size_bytes bigint,
  mime_type text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_prefix text := NULLIF(BTRIM(COALESCE(p_prefix, '')), '');
  v_search_raw text := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_search_escaped text := NULL;
  v_sort text := CASE WHEN p_sort = 'largest' THEN 'largest' ELSE 'newest' END;
BEGIN
  IF NOT public.has_permission('storage:read') THEN
    RAISE EXCEPTION 'Permission denied: storage:read required'
      USING ERRCODE = '42501';
  END IF;

  IF v_search_raw IS NOT NULL THEN
    v_search_escaped := replace(
      replace(
        replace(v_search_raw, '\', '\\'),
        '%', '\%'
      ),
      '_', '\_'
    );
  END IF;

  IF v_sort = 'largest' THEN
    RETURN QUERY
    WITH sized AS (
      SELECT
        o.id,
        o.name,
        CASE
          WHEN (o.metadata->>'size') ~ '^\d+$' THEN (o.metadata->>'size')::bigint
          ELSE 0::bigint
        END AS size_bytes,
        NULLIF(o.metadata->>'mimetype', '') AS mime_type,
        o.created_at,
        o.updated_at
      FROM storage.objects AS o
      WHERE o.bucket_id = 'media'
        AND (v_prefix IS NULL OR starts_with(o.name, v_prefix))
        AND (v_search_escaped IS NULL OR o.name ILIKE ('%' || v_search_escaped || '%') ESCAPE '\')
    )
    SELECT
      s.id,
      s.name,
      s.size_bytes,
      s.mime_type,
      s.created_at,
      s.updated_at
    FROM sized AS s
    WHERE (
      p_cursor_id IS NULL
      OR p_cursor_size IS NULL
      OR (s.size_bytes, s.id) < (p_cursor_size, p_cursor_id)
    )
    ORDER BY s.size_bytes DESC, s.id DESC
    LIMIT v_limit + 1;
  ELSE
    RETURN QUERY
    WITH items AS (
      SELECT
        o.id,
        o.name,
        CASE
          WHEN (o.metadata->>'size') ~ '^\d+$' THEN (o.metadata->>'size')::bigint
          ELSE 0::bigint
        END AS size_bytes,
        NULLIF(o.metadata->>'mimetype', '') AS mime_type,
        o.created_at,
        o.updated_at,
        COALESCE(o.created_at, to_timestamp(0)) AS sort_created_at
      FROM storage.objects AS o
      WHERE o.bucket_id = 'media'
        AND (v_prefix IS NULL OR starts_with(o.name, v_prefix))
        AND (v_search_escaped IS NULL OR o.name ILIKE ('%' || v_search_escaped || '%') ESCAPE '\')
    )
    SELECT
      i.id,
      i.name,
      i.size_bytes,
      i.mime_type,
      i.created_at,
      i.updated_at
    FROM items AS i
    WHERE (
      p_cursor_id IS NULL
      OR p_cursor_created_at IS NULL
      OR (i.sort_created_at, i.id) < (p_cursor_created_at, p_cursor_id)
    )
    ORDER BY i.sort_created_at DESC, i.id DESC
    LIMIT v_limit + 1;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer) TO authenticated;
