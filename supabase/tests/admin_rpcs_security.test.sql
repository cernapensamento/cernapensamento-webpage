-- pgTAP security verification for all 6 Admin Panel SECURITY DEFINER RPCs:
--   1. prosecdef = true & locked search_path = ''
--   2. EXECUTE revoked from PUBLIC & anon, granted to authenticated
--   3. service_role EXECUTE revoked on reassign_publication_author
--   4. Input length caps (22023) on admin_list_users & admin_list_storage_objects
--   5. No-op self-reassignment short-circuit on reassign_publication_author
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

-- 1. Verify SECURITY DEFINER + search_path='' + EXECUTE privileges for all 6 admin RPCs
SELECT ok(
  (SELECT p.prosecdef AND COALESCE('search_path=""' = ANY(p.proconfig), false)
   FROM pg_proc p
   WHERE p.oid = 'public.admin_list_users(text, text, boolean, integer, integer)'::regprocedure),
  'admin_list_users is SECURITY DEFINER with search_path = '''''
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.admin_list_users(text, text, boolean, integer, integer)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.admin_list_users(text, text, boolean, integer, integer)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_list_users(text, text, boolean, integer, integer)', 'EXECUTE'),
  'admin_list_users EXECUTE revoked from PUBLIC/anon and granted to authenticated'
);

SELECT ok(
  (SELECT p.prosecdef AND COALESCE('search_path=""' = ANY(p.proconfig), false)
   FROM pg_proc p
   WHERE p.oid = 'public.admin_get_storage_stats()'::regprocedure),
  'admin_get_storage_stats is SECURITY DEFINER with search_path = '''''
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.admin_get_storage_stats()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.admin_get_storage_stats()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_get_storage_stats()', 'EXECUTE'),
  'admin_get_storage_stats EXECUTE revoked from PUBLIC/anon and granted to authenticated'
);

SELECT ok(
  (SELECT p.prosecdef AND COALESCE('search_path=""' = ANY(p.proconfig), false)
   FROM pg_proc p
   WHERE p.oid = 'public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer)'::regprocedure),
  'admin_list_storage_objects is SECURITY DEFINER with search_path = '''''
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_list_storage_objects(text, text, text, timestamptz, bigint, uuid, integer)', 'EXECUTE'),
  'admin_list_storage_objects EXECUTE revoked from PUBLIC/anon and granted to authenticated'
);

SELECT ok(
  (SELECT p.prosecdef AND COALESCE('search_path=""' = ANY(p.proconfig), false)
   FROM pg_proc p
   WHERE p.oid = 'public.admin_count_user_publications(uuid)'::regprocedure),
  'admin_count_user_publications is SECURITY DEFINER with search_path = '''''
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.admin_count_user_publications(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.admin_count_user_publications(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_count_user_publications(uuid)', 'EXECUTE'),
  'admin_count_user_publications EXECUTE revoked from PUBLIC/anon and granted to authenticated'
);

SELECT ok(
  (SELECT p.prosecdef AND COALESCE('search_path=""' = ANY(p.proconfig), false)
   FROM pg_proc p
   WHERE p.oid = 'public.admin_is_last_admin(uuid)'::regprocedure),
  'admin_is_last_admin is SECURITY DEFINER with search_path = '''''
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.admin_is_last_admin(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.admin_is_last_admin(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_is_last_admin(uuid)', 'EXECUTE'),
  'admin_is_last_admin EXECUTE revoked from PUBLIC/anon and granted to authenticated'
);

SELECT ok(
  (SELECT p.prosecdef AND COALESCE('search_path=""' = ANY(p.proconfig), false)
   FROM pg_proc p
   WHERE p.oid = 'public.reassign_publication_author(uuid, uuid)'::regprocedure),
  'reassign_publication_author is SECURITY DEFINER with search_path = '''''
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.reassign_publication_author(uuid, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.reassign_publication_author(uuid, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.reassign_publication_author(uuid, uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.reassign_publication_author(uuid, uuid)', 'EXECUTE'),
  'reassign_publication_author EXECUTE revoked from PUBLIC/anon/service_role and granted to authenticated'
);

-- 2. Verify length caps & no-op reassignment with a synthetic admin fixture
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  ('40000000-0000-0000-0000-000000000001', 'rpc-sec-admin@example.test', '{"full_name":"RPC Sec Admin"}'),
  ('40000000-0000-0000-0000-000000000002', 'rpc-sec-author@example.test', '{"full_name":"RPC Sec Author"}');

INSERT INTO public.users (id, full_name, slug)
VALUES
  ('40000000-0000-0000-0000-000000000001', 'RPC Sec Admin', 'rpc-sec-admin'),
  ('40000000-0000-0000-0000-000000000002', 'RPC Sec Author', 'rpc-sec-author')
ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug;

INSERT INTO public.user_roles (user_id, role_id)
VALUES
  ('40000000-0000-0000-0000-000000000001', 'admin'),
  ('40000000-0000-0000-0000-000000000002', 'member')
ON CONFLICT (user_id, role_id) DO NOTHING;

INSERT INTO public.publications (id, author_id, slug, status, title, content)
VALUES (
  '41000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000002',
  'rpc-sec-noop-pub',
  'draft',
  '{"gl":"Borrador RPC Sec"}',
  '{"gl":"<p>Contido</p>"}'
);

-- Pin updated_at to a historical timestamp so any UPDATE would visibly bump it
ALTER TABLE public.publications DISABLE TRIGGER update_publications_updated_at;
UPDATE public.publications
SET updated_at = '2025-01-01T00:00:00Z'::timestamptz
WHERE id = '41000000-0000-0000-0000-000000000001';
ALTER TABLE public.publications ENABLE TRIGGER update_publications_updated_at;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '40000000-0000-0000-0000-000000000001', true);

SELECT throws_ok(
  $$ SELECT * FROM public.admin_list_users(repeat('a', 201)) $$,
  '22023',
  'Search query exceeds maximum length of 200 characters.',
  'admin_list_users rejects p_search > 200 characters'
);

SELECT throws_ok(
  $$ SELECT * FROM public.admin_list_storage_objects(repeat('p', 201), NULL, 'newest', NULL, NULL, NULL, 10) $$,
  '22023',
  'Prefix exceeds maximum length of 200 characters.',
  'admin_list_storage_objects rejects p_prefix > 200 characters'
);

SELECT throws_ok(
  $$ SELECT * FROM public.admin_list_storage_objects(NULL, repeat('s', 201), 'newest', NULL, NULL, NULL, 10) $$,
  '22023',
  'Search query exceeds maximum length of 200 characters.',
  'admin_list_storage_objects rejects p_search > 200 characters'
);

-- No-op self-reassignment returns metadata without bumping updated_at
SELECT results_eq(
  $$ SELECT publication_id, previous_author_id, new_author_id, slug, previous_author_slug, new_author_slug
     FROM public.reassign_publication_author('41000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002') $$,
  $$ VALUES (
       '41000000-0000-0000-0000-000000000001'::uuid,
       '40000000-0000-0000-0000-000000000002'::uuid,
       '40000000-0000-0000-0000-000000000002'::uuid,
       'rpc-sec-noop-pub'::text,
       'rpc-sec-author'::text,
       'rpc-sec-author'::text
     ) $$,
  'reassign_publication_author returns metadata on no-op self-reassignment'
);

RESET ROLE;

SELECT is(
  (SELECT updated_at FROM public.publications WHERE id = '41000000-0000-0000-0000-000000000001'),
  '2025-01-01T00:00:00Z'::timestamptz,
  'reassign_publication_author does not bump updated_at on no-op self-reassignment'
);

SELECT * FROM finish();
ROLLBACK;
