-- Admin Panel PR #74 Review Hardening:
-- 1. admin_list_users: cap search length (<= 200, SQLSTATE 22023), clamp offset (<= 250000),
--    and collapse the 3 correlated publications subqueries into a single LEFT JOIN LATERAL.
-- 2. admin_list_storage_objects: cap search and prefix lengths (<= 200, SQLSTATE 22023).
-- 3. reassign_publication_author: require both admin:access and publications:update_any,
--    short-circuit no-op self-reassignment (avoid unnecessary UPDATE / updated_at churn),
--    lock target user row FOR KEY SHARE, and revoke unnecessary service_role EXECUTE privilege.

-- 1. Harden & optimize public.admin_list_users
CREATE OR REPLACE FUNCTION public.admin_list_users(
  p_search text DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_newsletter_subscribed boolean DEFAULT NULL,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  full_name text,
  slug text,
  avatar_url text,
  newsletter_subscribed boolean,
  email text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  email_confirmed_at timestamptz,
  roles text[],
  draft_count integer,
  in_review_count integer,
  published_count integer,
  comments_count integer,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_offset integer;
  v_search text;
  v_pattern text;
  v_role text;
BEGIN
  IF NOT public.has_permission('users:read') THEN
    RAISE EXCEPTION 'Forbidden: missing users:read permission.'
      USING ERRCODE = '42501';
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 250000);

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    IF length(v_search) > 200 THEN
      RAISE EXCEPTION 'Search query exceeds maximum length of 200 characters.'
        USING ERRCODE = '22023';
    END IF;
    v_pattern := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  v_role := NULLIF(btrim(COALESCE(p_role, '')), '');

  RETURN QUERY
  WITH filtered AS (
    SELECT
      u.id,
      u.full_name,
      u.slug,
      u.avatar_url,
      u.newsletter_subscribed,
      au.email::text AS email,
      au.created_at,
      au.last_sign_in_at,
      au.email_confirmed_at,
      COUNT(*) OVER () AS total_count
    FROM public.users u
    INNER JOIN auth.users au ON au.id = u.id
    WHERE
      (
        v_pattern IS NULL
        OR u.full_name ILIKE v_pattern ESCAPE '\'
        OR COALESCE(u.slug, '') ILIKE v_pattern ESCAPE '\'
        OR COALESCE(au.email::text, '') ILIKE v_pattern ESCAPE '\'
      )
      AND (
        v_role IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.user_roles ur_filter
          WHERE ur_filter.user_id = u.id
            AND ur_filter.role_id = v_role
        )
      )
      AND (
        p_newsletter_subscribed IS NULL
        OR u.newsletter_subscribed = p_newsletter_subscribed
      )
    ORDER BY au.created_at DESC NULLS LAST, u.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    f.id,
    f.full_name,
    f.slug,
    f.avatar_url,
    f.newsletter_subscribed,
    f.email,
    f.created_at,
    f.last_sign_in_at,
    f.email_confirmed_at,
    COALESCE(
      (
        SELECT array_agg(ur.role_id ORDER BY ur.role_id)
        FROM public.user_roles ur
        WHERE ur.user_id = f.id
      ),
      ARRAY[]::text[]
    ) AS roles,
    COALESCE(pub_counts.draft_count, 0) AS draft_count,
    COALESCE(pub_counts.in_review_count, 0) AS in_review_count,
    COALESCE(pub_counts.published_count, 0) AS published_count,
    COALESCE(
      (
        SELECT COUNT(*)::integer
        FROM public.comments c
        WHERE c.author_id = f.id
      ),
      0
    ) AS comments_count,
    f.total_count
  FROM filtered f
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*) FILTER (WHERE p.status = 'draft'::public.publication_status)::integer AS draft_count,
      COUNT(*) FILTER (WHERE p.status = 'in_review'::public.publication_status)::integer AS in_review_count,
      COUNT(*) FILTER (WHERE p.status = 'published'::public.publication_status)::integer AS published_count
    FROM public.publications p
    WHERE p.author_id = f.id
  ) pub_counts ON true
  ORDER BY f.created_at DESC NULLS LAST, f.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, boolean, integer, integer) TO authenticated;

-- 2. Harden public.admin_list_storage_objects (cap search & prefix length)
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

  IF v_prefix IS NOT NULL AND length(v_prefix) > 200 THEN
    RAISE EXCEPTION 'Prefix exceeds maximum length of 200 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF v_search_raw IS NOT NULL THEN
    IF length(v_search_raw) > 200 THEN
      RAISE EXCEPTION 'Search query exceeds maximum length of 200 characters.'
        USING ERRCODE = '22023';
    END IF;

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

REVOKE ALL ON FUNCTION public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer) TO authenticated;

-- 3. Harden public.reassign_publication_author
CREATE OR REPLACE FUNCTION public.reassign_publication_author(
  p_publication_id uuid,
  p_new_author_id uuid
)
RETURNS TABLE (
  publication_id uuid,
  previous_author_id uuid,
  new_author_id uuid,
  slug text,
  previous_author_slug text,
  new_author_slug text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prev_author_id uuid;
  v_slug text;
  v_prev_author_slug text;
  v_new_author_slug text;
  v_is_eligible boolean;
BEGIN
  IF NOT (
    public.has_permission('admin:access')
    AND public.has_permission('publications:update_any')
  ) THEN
    RAISE EXCEPTION 'Forbidden: missing admin:access or publications:update_any permission.'
      USING ERRCODE = '42501';
  END IF;

  IF p_publication_id IS NULL OR p_new_author_id IS NULL THEN
    RAISE EXCEPTION 'Publication ID and new author ID are required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT p.author_id, p.slug
  INTO v_prev_author_id, v_slug
  FROM public.publications p
  WHERE p.id = p_publication_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publication not found.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT u.slug
  INTO v_new_author_slug
  FROM public.users u
  WHERE u.id = p_new_author_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target author not found.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.role_permissions rp ON rp.role_id = ur.role_id
    WHERE ur.user_id = p_new_author_id
      AND rp.permission = 'publications:create'
  ) INTO v_is_eligible;

  IF NOT v_is_eligible THEN
    RAISE EXCEPTION 'Target author is not eligible: missing publications:create permission.'
      USING ERRCODE = '22023';
  END IF;

  -- Short-circuit no-op self-reassignment to avoid unnecessary UPDATE / updated_at churn
  IF p_new_author_id = v_prev_author_id THEN
    RETURN QUERY
    SELECT
      p_publication_id,
      v_prev_author_id,
      p_new_author_id,
      v_slug,
      v_new_author_slug,
      v_new_author_slug;
    RETURN;
  END IF;

  SELECT u.slug
  INTO v_prev_author_slug
  FROM public.users u
  WHERE u.id = v_prev_author_id;

  UPDATE public.publications
  SET author_id = p_new_author_id,
      updated_at = now()
  WHERE id = p_publication_id;

  RETURN QUERY
  SELECT
    p_publication_id,
    v_prev_author_id,
    p_new_author_id,
    v_slug,
    v_prev_author_slug,
    v_new_author_slug;
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_publication_author(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.reassign_publication_author(uuid, uuid) TO authenticated;
