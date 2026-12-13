-- Admin Panel (Ticket 03): Permission-gated SECURITY DEFINER RPC for reassigning publication authorship.
-- Verifies has_permission('publications:update_any') on entry and verifies the target author holds
-- publications:create while keeping column-level UPDATE(author_id) revoked from authenticated.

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
  IF NOT public.has_permission('publications:update_any') THEN
    RAISE EXCEPTION 'Forbidden: missing publications:update_any permission.'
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
  WHERE u.id = p_new_author_id;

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

REVOKE ALL ON FUNCTION public.reassign_publication_author(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reassign_publication_author(uuid, uuid) TO authenticated, service_role;
