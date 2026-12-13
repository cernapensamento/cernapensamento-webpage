-- Admin Panel Ticket 04: Users List RPC & roles/user_roles `users:read` SELECT RLS
-- See docs/adr/0003-multi-role-rbac-permissions.md and docs/adr/0004-admin-panel-security-boundary.md.

-- 1. Extend SELECT RLS on public.roles with has_permission('users:read')
DROP POLICY IF EXISTS "Authenticated read visible roles" ON public.roles;
CREATE POLICY "Authenticated read visible roles"
  ON public.roles
  FOR SELECT
  TO authenticated
  USING (
    is_public = true
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role_id = roles.id
    )
    OR public.has_permission('users:read')
    OR public.has_permission('users:assign_role')
    OR public.has_permission('users:revoke_role')
  );

-- 2. Extend SELECT RLS on public.user_roles with has_permission('users:read')
DROP POLICY IF EXISTS "Authenticated read visible user roles" ON public.user_roles;
CREATE POLICY "Authenticated read visible user roles"
  ON public.user_roles
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_public_role(role_id)
    OR public.has_permission('users:read')
    OR public.has_permission('users:assign_role')
    OR public.has_permission('users:revoke_role')
  );

-- 3. Read-only SECURITY DEFINER RPC joining public.users, auth.users, public.user_roles,
--    and scalar publication/comment counts in a single DB round-trip.
--    Internally guarded by public.has_permission('users:read').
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
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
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
    COALESCE(
      (
        SELECT COUNT(*)::integer
        FROM public.publications p
        WHERE p.author_id = f.id
          AND p.status = 'draft'::public.publication_status
      ),
      0
    ) AS draft_count,
    COALESCE(
      (
        SELECT COUNT(*)::integer
        FROM public.publications p
        WHERE p.author_id = f.id
          AND p.status = 'in_review'::public.publication_status
      ),
      0
    ) AS in_review_count,
    COALESCE(
      (
        SELECT COUNT(*)::integer
        FROM public.publications p
        WHERE p.author_id = f.id
          AND p.status = 'published'::public.publication_status
      ),
      0
    ) AS published_count,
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
  ORDER BY f.created_at DESC NULLS LAST, f.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, boolean, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, boolean, integer, integer) TO authenticated;
