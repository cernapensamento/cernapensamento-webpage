-- Run with `supabase test db`. Verifies monolingual, bilingual, draft, and invalid
-- publication CHECK constraints directly against PostgreSQL.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('20000000-0000-0000-0000-000000000001', 'monolingual-test@example.test',
        '{"full_name":"Monolingual Test"}');
INSERT INTO public.users (id, full_name)
VALUES ('20000000-0000-0000-0000-000000000001', 'Monolingual Test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role_id)
VALUES ('20000000-0000-0000-0000-000000000001', 'founder')
ON CONFLICT (user_id, role_id) DO NOTHING;

-- 1. Galician-only published publication succeeds
SELECT lives_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, subtitle, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'mono-gl-published',
    'published',
    'gl',
    '{"gl":"Ensaio en galego"}',
    '{"gl":"Subtítulo"}',
    '{"gl":"<p>Contido en galego</p>"}'
  );
$$, 'gl-only published publication is accepted');

-- 2. Spanish-only in_review publication succeeds with NULL subtitle
SELECT lives_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, subtitle, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'mono-es-review',
    'in_review',
    'es',
    '{"es":"Ensayo en español"}',
    NULL,
    '{"es":"<p>Contenido en español</p>"}'
  );
$$, 'es-only in_review publication with NULL subtitle is accepted');

-- 3. Bilingual published publication succeeds
SELECT lives_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, subtitle, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'bilingual-published',
    'published',
    'gl',
    '{"gl":"Título GL","es":"Título ES"}',
    '{}',
    '{"gl":"<p>GL</p>","es":"<p>ES</p>"}'
  );
$$, 'bilingual published publication with empty subtitle object is accepted');

-- 4. Draft with title only in one language succeeds
SELECT lives_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'draft-title-only-es',
    'draft',
    'es',
    '{"es":"Borrador solo título"}',
    '{}'
  );
$$, 'draft with title only in es is accepted');

-- 5. Draft with content only in one language (untitled) succeeds
SELECT lives_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'draft-content-only-gl',
    'draft',
    'gl',
    '{}',
    '{"gl":"<p>Borrador sen título</p>"}'
  );
$$, 'draft with content only in gl is accepted');

-- 6. Reject published row missing original_language title
SELECT throws_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'invalid-published-missing-orig',
    'published',
    'es',
    '{"gl":"Só galego"}',
    '{"gl":"<p>Só galego</p>"}'
  );
$$, '23514', NULL, 'published row with mismatched original_language is rejected');

-- 7. Reject published row with half-filled second locale (title without content)
SELECT throws_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'invalid-published-half-es',
    'published',
    'gl',
    '{"gl":"Título GL","es":"Título ES"}',
    '{"gl":"<p>Contido GL</p>"}'
  );
$$, '23514', NULL, 'published row with half-filled second locale is rejected');

-- 8. Reject in_review row with empty content in original_language
SELECT throws_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'invalid-review-empty-content',
    'in_review',
    'gl',
    '{"gl":"Título GL"}',
    '{"gl":"   "}'
  );
$$, '23514', NULL, 'in_review row with blank content in original_language is rejected');

-- 9. Reject draft with neither title nor content
SELECT throws_ok($$
  INSERT INTO public.publications (author_id, slug, status, original_language, title, content)
  VALUES (
    '20000000-0000-0000-0000-000000000001',
    'invalid-empty-draft',
    'draft',
    'gl',
    '{}',
    '{}'
  );
$$, '23514', NULL, 'completely empty draft is rejected');

-- A valid language-code format is not sufficient for a non-draft publication.
SELECT throws_ok($$
  UPDATE public.publications
  SET original_language = 'pt',
      title = title || '{"pt":"Título português"}',
      content = content || '{"pt":"<p>Conteúdo português</p>"}'
  WHERE slug = 'bilingual-published';
$$, '23514', NULL, 'published row with unsupported original_language is rejected');

SELECT throws_ok($$
  UPDATE public.publications SET original_language = NULL
  WHERE slug = 'mono-es-review';
$$, '23514', NULL, 'in_review row with NULL original_language is rejected');

SELECT lives_ok($$
  UPDATE public.publications SET original_language = NULL
  WHERE slug = 'draft-title-only-es';
$$, 'draft row still accepts NULL original_language');

-- 10. Cover image caption constraints, column privileges, and orphan-caption guard
SELECT ok(
  (
    SELECT convalidated
    FROM pg_constraint
    WHERE conrelid = 'public.publications'::regclass
      AND conname = 'publications_cover_image_caption_check'
  ),
  'publications_cover_image_caption_check is validated'
);

SELECT ok(
  has_column_privilege('authenticated', 'public.publications', 'cover_image_caption', 'SELECT'),
  'authenticated can SELECT publications.cover_image_caption'
);
SELECT ok(
  has_column_privilege('authenticated', 'public.publications', 'cover_image_caption', 'INSERT'),
  'authenticated can INSERT publications.cover_image_caption'
);
SELECT ok(
  has_column_privilege('authenticated', 'public.publications', 'cover_image_caption', 'UPDATE'),
  'authenticated can UPDATE publications.cover_image_caption'
);
SELECT ok(
  has_column_privilege('anon', 'public.publications', 'cover_image_caption', 'SELECT'),
  'anon can SELECT publications.cover_image_caption'
);
SELECT ok(
  NOT has_column_privilege('anon', 'public.publications', 'cover_image_caption', 'INSERT'),
  'anon cannot INSERT publications.cover_image_caption'
);
SELECT ok(
  NOT has_column_privilege('anon', 'public.publications', 'cover_image_caption', 'UPDATE'),
  'anon cannot UPDATE publications.cover_image_caption'
);

UPDATE public.publications
SET cover_image_url = 'https://example.test/cover-a.webp'
WHERE slug = 'bilingual-published';

SELECT lives_ok($$
  UPDATE public.publications
  SET cover_image_caption = NULL
  WHERE slug = 'bilingual-published';
$$, 'cover_image_caption accepts NULL');

SELECT lives_ok($$
  UPDATE public.publications
  SET cover_image_caption = '{}'::jsonb
  WHERE slug = 'bilingual-published';
$$, 'cover_image_caption accepts empty JSON object');

SELECT lives_ok($$
  UPDATE public.publications
  SET cover_image_caption = jsonb_build_object('gl', repeat('a', 500), 'es', 'Crédito fotográfico')
  WHERE slug = 'bilingual-published';
$$, 'cover_image_caption accepts gl and es strings up to 500 chars');

SELECT throws_ok($$
  UPDATE public.publications
  SET cover_image_caption = '{"pt":"Legenda em português"}'::jsonb
  WHERE slug = 'bilingual-published';
$$, '23514', NULL, 'cover_image_caption rejects unsupported locale keys');

SELECT throws_ok($$
  UPDATE public.publications
  SET cover_image_caption = '{"gl":123}'::jsonb
  WHERE slug = 'bilingual-published';
$$, '23514', NULL, 'cover_image_caption rejects non-string locale values');

SELECT throws_ok($$
  UPDATE public.publications
  SET cover_image_caption = jsonb_build_object('gl', repeat('a', 501))
  WHERE slug = 'bilingual-published';
$$, '23514', NULL, 'cover_image_caption rejects values exceeding 500 chars');

SELECT throws_ok($$
  UPDATE public.publications
  SET cover_image_caption = '["gl"]'::jsonb
  WHERE slug = 'bilingual-published';
$$, '23514', NULL, 'cover_image_caption rejects non-object JSONB values');

-- Replacing cover_image_url with another non-empty URL preserves cover_image_caption
UPDATE public.publications
SET cover_image_url = 'https://example.test/cover-b.webp'
WHERE slug = 'bilingual-published';

SELECT is(
  (SELECT cover_image_caption ->> 'es' FROM public.publications WHERE slug = 'bilingual-published'),
  'Crédito fotográfico',
  'replacing cover_image_url with another non-empty URL preserves cover_image_caption'
);

-- Removing cover_image_url (NULL) automatically clears cover_image_caption
UPDATE public.publications
SET cover_image_url = NULL
WHERE slug = 'bilingual-published';

SELECT is(
  (SELECT cover_image_caption FROM public.publications WHERE slug = 'bilingual-published'),
  NULL::jsonb,
  'clearing cover_image_url to NULL automatically clears cover_image_caption'
);

-- Setting cover_image_url to blank whitespace automatically clears cover_image_caption
UPDATE public.publications
SET cover_image_url = 'https://example.test/cover-c.webp',
    cover_image_caption = '{"gl":"Pé de foto"}'::jsonb
WHERE slug = 'bilingual-published';

UPDATE public.publications
SET cover_image_url = '   '
WHERE slug = 'bilingual-published';

SELECT is(
  (SELECT cover_image_caption FROM public.publications WHERE slug = 'bilingual-published'),
  NULL::jsonb,
  'setting cover_image_url to whitespace automatically clears cover_image_caption'
);

-- Inserting with NULL cover_image_url clears cover_image_caption
INSERT INTO public.publications (
  author_id, slug, status, original_language, title, content, cover_image_url, cover_image_caption
)
VALUES (
  '20000000-0000-0000-0000-000000000001',
  'insert-orphan-caption',
  'draft',
  'gl',
  '{"gl":"Borrador sen portada"}',
  '{}',
  NULL,
  '{"gl":"Pé orfo"}'::jsonb
);

SELECT is(
  (SELECT cover_image_caption FROM public.publications WHERE slug = 'insert-orphan-caption'),
  NULL::jsonb,
  'inserting with NULL cover_image_url clears cover_image_caption'
);

SELECT * FROM finish();
ROLLBACK;
