-- pgTAP tests for Ticket 02: publications:read_all RLS on publications & newsletter_dispatches,
-- plus B-tree index on publications(updated_at DESC).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

-- 1. Verify B-tree index exists on public.publications(updated_at DESC)
SELECT has_index(
  'public',
  'publications',
  'idx_publications_updated_at_desc',
  'idx_publications_updated_at_desc exists on public.publications'
);

-- 2. Verify privileges on public.newsletter_dispatches
SELECT ok(
  NOT has_table_privilege('anon', 'public.newsletter_dispatches', 'SELECT,INSERT,UPDATE,DELETE'),
  'anon has zero privileges on public.newsletter_dispatches'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.newsletter_dispatches', 'SELECT'),
  'authenticated does not have table-level SELECT on public.newsletter_dispatches'
);
SELECT ok(
  has_column_privilege('authenticated', 'public.newsletter_dispatches', 'publication_id', 'SELECT')
  AND has_column_privilege('authenticated', 'public.newsletter_dispatches', 'attempts', 'SELECT')
  AND has_column_privilege('authenticated', 'public.newsletter_dispatches', 'status', 'SELECT')
  AND has_column_privilege('authenticated', 'public.newsletter_dispatches', 'next_attempt_at', 'SELECT')
  AND has_column_privilege('authenticated', 'public.newsletter_dispatches', 'last_status_code', 'SELECT'),
  'authenticated has column-level SELECT on safe newsletter_dispatches columns (gated by RLS)'
);
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.newsletter_dispatches', 'request_id', 'SELECT'),
  'authenticated cannot select request_id on public.newsletter_dispatches'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.newsletter_dispatches', 'INSERT,UPDATE,DELETE'),
  'authenticated has no write privileges on public.newsletter_dispatches'
);

-- 3. Create synthetic users & narrow role holding ONLY publications:read_all
INSERT INTO public.roles (id, is_public, public_priority)
VALUES ('pub_auditor_test', false, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission)
VALUES ('pub_auditor_test', 'publications:read_all')
ON CONFLICT (role_id, permission) DO NOTHING;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  ('20000000-0000-0000-0000-000000000001', 'author-t02@example.test', '{"full_name":"Author T02"}'),
  ('20000000-0000-0000-0000-000000000002', 'auditor-t02@example.test', '{"full_name":"Auditor T02"}'),
  ('20000000-0000-0000-0000-000000000003', 'founder-t02@example.test', '{"full_name":"Founder T02"}'),
  ('20000000-0000-0000-0000-000000000004', 'reader-t02@example.test', '{"full_name":"Reader T02"}');

INSERT INTO public.users (id, full_name)
VALUES
  ('20000000-0000-0000-0000-000000000001', 'Author T02'),
  ('20000000-0000-0000-0000-000000000002', 'Auditor T02'),
  ('20000000-0000-0000-0000-000000000003', 'Founder T02'),
  ('20000000-0000-0000-0000-000000000004', 'Reader T02')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role_id)
VALUES
  ('20000000-0000-0000-0000-000000000001', 'member'),
  ('20000000-0000-0000-0000-000000000002', 'pub_auditor_test'),
  ('20000000-0000-0000-0000-000000000003', 'founder'),
  ('20000000-0000-0000-0000-000000000004', 'reader')
ON CONFLICT (user_id, role_id) DO NOTHING;

-- Insert three publications owned by author-t02 across all statuses + a newsletter dispatch row
INSERT INTO public.publications (id, author_id, slug, status, title, content)
VALUES
  ('21000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 't02-draft', 'draft', '{"gl":"Borrador T02"}', '{"gl":"<p>Contido</p>"}'),
  ('21000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 't02-review', 'in_review', '{"gl":"Revision T02"}', '{"gl":"<p>Contido</p>"}'),
  ('21000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 't02-pub', 'published', '{"gl":"Publicado T02"}', '{"gl":"<p>Contido</p>"}');

INSERT INTO public.newsletter_dispatches (publication_id, attempts, status, last_status_code)
VALUES ('21000000-0000-0000-0000-000000000003', 2, 'pending', 503)
ON CONFLICT (publication_id) DO UPDATE SET attempts = 2, status = 'pending', last_status_code = 503;

-- 4. Narrow publications:read_all user sees all 3 statuses (including foreign draft) & newsletter_dispatches
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', true);

SELECT is(
  (SELECT count(*)::bigint FROM public.publications WHERE slug IN ('t02-draft', 't02-review', 't02-pub')),
  3::bigint,
  'user with only publications:read_all can SELECT foreign draft, in_review, and published publications'
);
SELECT is(
  (SELECT count(*)::bigint FROM public.newsletter_dispatches WHERE publication_id = '21000000-0000-0000-0000-000000000003'),
  1::bigint,
  'user with publications:read_all can SELECT newsletter_dispatches'
);

-- 5. Founder (lacks publications:read_all) cannot SELECT newsletter_dispatches
SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000003', true);
SELECT is(
  (SELECT count(*)::bigint FROM public.newsletter_dispatches WHERE publication_id = '21000000-0000-0000-0000-000000000003'),
  0::bigint,
  'founder without publications:read_all cannot SELECT newsletter_dispatches'
);

-- 6. Reader (lacks publications:read_all) sees only published publication and 0 newsletter_dispatches
SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000004', true);
SELECT is(
  (SELECT count(*)::bigint FROM public.publications WHERE slug IN ('t02-draft', 't02-review', 't02-pub')),
  1::bigint,
  'reader can only SELECT published publications'
);
SELECT is(
  (SELECT count(*)::bigint FROM public.newsletter_dispatches WHERE publication_id = '21000000-0000-0000-0000-000000000003'),
  0::bigint,
  'reader cannot SELECT newsletter_dispatches'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
