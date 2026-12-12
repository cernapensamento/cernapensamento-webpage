-- Admin Panel v1: SECURITY DEFINER publication ownership count RPC for protected user deletion.
-- Allows a narrow role holding `users:delete` (without `publications:read_all`) to accurately
-- detect publications owned by a target user in any status (`draft`, `in_review`, `published`)
-- before invoking Auth Admin deletion.

CREATE OR REPLACE FUNCTION public.admin_count_user_publications(target_user_id uuid)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count bigint;
BEGIN
  IF NOT public.has_permission('users:delete') THEN
    RAISE EXCEPTION 'Permission denied: users:delete required'
      USING ERRCODE = '42501';
  END IF;

  IF target_user_id IS NULL THEN
    RETURN 0::bigint;
  END IF;

  SELECT COUNT(*)::bigint
  INTO v_count
  FROM public.publications AS p
  WHERE p.author_id = target_user_id;

  RETURN COALESCE(v_count, 0::bigint);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_count_user_publications(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_count_user_publications(uuid) TO authenticated;
