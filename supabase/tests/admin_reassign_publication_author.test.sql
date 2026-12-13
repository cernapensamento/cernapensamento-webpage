-- pgTAP tests for Ticket 03: reassign_publication_author SECURITY DEFINER RPC
-- Verifies permission enforcement, target author publications:create validation,
-- and preservation of revoked column-level UPDATE(author_id) for authenticated.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

-- 1. Verify function metadata, search_path, and privileges
SELECT has_function(
  'public',
  'reassign_publication_author',
  ARRAY['uuid', 'uuid'],
  'public.reassign_publication_author(uuid, uuid) exists'
);

SELECT is_definer(
  'public',
  'reassign_publication_author',
  ARRAY['uuid', 'uuid'],
  'reassign_publication_author is SECURITY DEFINER'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'reassign_publication_author'
      AND 'search_path=""' = ANY (COALESCE(p.proconfig, ARRAY[]::text[]))
  ),
  'reassign_publication_author locks search_path to empty string'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.reassign_publication_author(uuid, uuid)', 'EXECUTE'),
  'anon cannot execute reassign_publication_author'
);

SELECT ok(
  has_function_privilege('authenticated', 'public.reassign_publication_author(uuid, uuid)', 'EXECUTE'),
  'authenticated can execute reassign_publication_author (permission-checked inside RPC)'
);

-- 2. Verify column-level UPDATE(author_id) remains revoked from authenticated
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.publications', 'author_id', 'UPDATE'),
  'column-level UPDATE(author_id) remains revoked from authenticated'
);

-- 3. Seed synthetic roles (one with publications:update_any only, one with admin:access + publications:update_any) and users
INSERT INTO public.roles (id, is_public, public_priority)
VALUES
  ('pub_update_only_test', false, NULL),
  ('pub_reassigner_test', false, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission)
VALUES
  ('pub_update_only_test', 'publications:update_any'),
  ('pub_reassigner_test', 'admin:access'),
  ('pub_reassigner_test', 'publications:update_any')
ON CONFLICT (role_id, permission) DO NOTHING;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  ('30000000-0000-0000-0000-000000000001', 'orig-author-t03@example.test', '{"full_name":"Orig Author T03"}'),
  ('30000000-0000-0000-0000-000000000002', 'guest-target-t03@example.test', '{"full_name":"Guest Target T03"}'),
  ('30000000-0000-0000-0000-000000000003', 'reader-target-t03@example.test', '{"full_name":"Reader Target T03"}'),
  ('30000000-0000-0000-0000-000000000004', 'reassigner-t03@example.test', '{"full_name":"Reassigner T03"}'),
  ('30000000-0000-0000-0000-000000000005', 'roleless-t03@example.test', '{"full_name":"Roleless T03"}'),
  ('30000000-0000-0000-0000-000000000006', 'founder-t03@example.test', '{"full_name":"Founder T03"}'),
  ('30000000-0000-0000-0000-000000000007', 'update-only-t03@example.test', '{"full_name":"Update Only T03"}');

INSERT INTO public.users (id, full_name, slug)
VALUES
  ('30000000-0000-0000-0000-000000000001', 'Orig Author T03', 'orig-author-t03'),
  ('30000000-0000-0000-0000-000000000002', 'Guest Target T03', 'guest-target-t03'),
  ('30000000-0000-0000-0000-000000000003', 'Reader Target T03', 'reader-target-t03'),
  ('30000000-0000-0000-0000-000000000004', 'Reassigner T03', 'reassigner-t03'),
  ('30000000-0000-0000-0000-000000000005', 'Roleless T03', 'roleless-t03'),
  ('30000000-0000-0000-0000-000000000006', 'Founder T03', 'founder-t03'),
  ('30000000-0000-0000-0000-000000000007', 'Update Only T03', 'update-only-t03')
ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug;

DELETE FROM public.user_roles
WHERE user_id IN (
  '30000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000004',
  '30000000-0000-0000-0000-000000000005',
  '30000000-0000-0000-0000-000000000006',
  '30000000-0000-0000-0000-000000000007'
);

INSERT INTO public.user_roles (user_id, role_id)
VALUES
  ('30000000-0000-0000-0000-000000000001', 'member'),
  ('30000000-0000-0000-0000-000000000002', 'guest'),
  ('30000000-0000-0000-0000-000000000003', 'reader'),
  ('30000000-0000-0000-0000-000000000004', 'pub_reassigner_test'),
  ('30000000-0000-0000-0000-000000000006', 'founder'),
  ('30000000-0000-0000-0000-000000000007', 'pub_update_only_test')
ON CONFLICT (user_id, role_id) DO NOTHING;

INSERT INTO public.publications (id, author_id, slug, status, title, content)
VALUES (
  '31000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  't03-reassign-pub',
  'published',
  '{"gl":"Publicación T03"}',
  '{"gl":"<p>Contido T03</p>"}'
);

-- 4. Unauthorized caller (member lacking admin:access and publications:update_any) is rejected
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000001', true);

SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002') $$,
  '42501',
  'Forbidden: missing admin:access or publications:update_any permission.',
  'member without admin:access and publications:update_any cannot call reassign_publication_author'
);

-- 5. Reader lacking admin:access and publications:update_any is rejected
SELECT set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000003', true);
SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002') $$,
  '42501',
  'Forbidden: missing admin:access or publications:update_any permission.',
  'reader cannot call reassign_publication_author'
);

-- 5b. Founder (holds publications:update_any but lacks admin:access) is rejected
SELECT set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000006', true);
SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002') $$,
  '42501',
  'Forbidden: missing admin:access or publications:update_any permission.',
  'founder lacking admin:access cannot call reassign_publication_author'
);

-- 5c. Synthetic caller with publications:update_any alone (lacking admin:access) is rejected
SELECT set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000007', true);
SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002') $$,
  '42501',
  'Forbidden: missing admin:access or publications:update_any permission.',
  'caller with publications:update_any alone cannot call reassign_publication_author'
);

-- 6. Direct UPDATE(author_id) by caller with admin:access + publications:update_any is blocked by column privileges
SELECT set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000004', true);
SELECT throws_ok(
  $$ UPDATE public.publications SET author_id = '30000000-0000-0000-0000-000000000002' WHERE id = '31000000-0000-0000-0000-000000000001' $$,
  '42501',
  NULL,
  'direct UPDATE(author_id) on public.publications is blocked for authenticated'
);

-- 7. Authorized caller cannot reassign to reader (lacks publications:create)
SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000003') $$,
  '22023',
  'Target author is not eligible: missing publications:create permission.',
  'reassign_publication_author rejects reader target lacking publications:create'
);

-- 8. Authorized caller cannot reassign to roleless user
SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000005') $$,
  '22023',
  'Target author is not eligible: missing publications:create permission.',
  'reassign_publication_author rejects roleless target lacking publications:create'
);

-- 9. Authorized caller gets P0002 for missing publication
SELECT throws_ok(
  $$ SELECT * FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000099', '30000000-0000-0000-0000-000000000002') $$,
  'P0002',
  'Publication not found.',
  'reassign_publication_author rejects nonexistent publication'
);

-- 10. Authorized caller succeeds when reassigning to eligible guest author (holds publications:create)
SELECT results_eq(
  $$ SELECT publication_id, previous_author_id, new_author_id, slug, previous_author_slug, new_author_slug
     FROM public.reassign_publication_author('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002') $$,
  $$ VALUES (
       '31000000-0000-0000-0000-000000000001'::uuid,
       '30000000-0000-0000-0000-000000000001'::uuid,
       '30000000-0000-0000-0000-000000000002'::uuid,
       't03-reassign-pub'::text,
       'orig-author-t03'::text,
       'guest-target-t03'::text
     ) $$,
  'reassign_publication_author updates author_id and returns transition metadata'
);

SELECT is(
  (SELECT author_id FROM public.publications WHERE id = '31000000-0000-0000-0000-000000000001'),
  '30000000-0000-0000-0000-000000000002'::uuid,
  'publications.author_id reflects reassigned eligible author'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
