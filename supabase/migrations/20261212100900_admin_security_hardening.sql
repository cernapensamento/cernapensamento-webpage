-- Admin Panel Security Hardening:
-- 1. Revoke anon EXECUTE/ALL privileges on SECURITY DEFINER admin RPCs
--    (default privileges grant ALL ON FUNCTIONS TO anon).
-- 2. Narrow public.newsletter_dispatches SELECT to non-sensitive columns only
--    (omitting request_id at the PostgreSQL privilege boundary).
-- 3. Add public.admin_is_last_admin(uuid) SECURITY DEFINER RPC guarded by
--    users:delete so narrow users:delete roles without users:read can
--    reliably enforce the last-admin deletion invariant.

-- 1. Revoke PUBLIC and anon privileges on SECURITY DEFINER admin RPCs
REVOKE ALL ON FUNCTION public.admin_list_users(text, text, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, boolean, integer, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_count_user_publications(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_count_user_publications(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_get_storage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_storage_stats() TO authenticated;

-- 2. Narrow newsletter_dispatches SELECT privilege to exclude request_id
REVOKE SELECT ON TABLE public.newsletter_dispatches FROM authenticated;
GRANT SELECT (publication_id, attempts, status, next_attempt_at, last_status_code)
  ON public.newsletter_dispatches TO authenticated;

-- 3. SECURITY DEFINER last-admin check RPC for protected user deletion
CREATE OR REPLACE FUNCTION public.admin_is_last_admin(target_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_admin boolean;
  v_admin_count bigint;
BEGIN
  IF NOT public.has_permission('users:delete') THEN
    RAISE EXCEPTION 'Permission denied: users:delete required'
      USING ERRCODE = '42501';
  END IF;

  IF target_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    WHERE ur.user_id = target_user_id
      AND ur.role_id = 'admin'
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RETURN false;
  END IF;

  SELECT COUNT(*)::bigint
  INTO v_admin_count
  FROM public.user_roles AS ur
  WHERE ur.role_id = 'admin';

  RETURN v_admin_count <= 1;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_is_last_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_is_last_admin(uuid) TO authenticated;
