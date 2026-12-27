-- Add optional localized plain-text cover image caption to public.publications.
-- Matches the localized JSONB convention used by subtitle ({ gl?: string, es?: string })
-- with a CHECK constraint enforcing supported locale keys and a 500-character limit per locale.

ALTER TABLE public.publications
  ADD COLUMN IF NOT EXISTS cover_image_caption jsonb;

ALTER TABLE public.publications
  DROP CONSTRAINT IF EXISTS publications_cover_image_caption_check;

ALTER TABLE public.publications
  ADD CONSTRAINT publications_cover_image_caption_check
  CHECK (
    cover_image_caption IS NULL
    OR (
      jsonb_typeof(cover_image_caption) = 'object'
      AND (cover_image_caption - ARRAY['gl', 'es']) = '{}'::jsonb
      AND (
        NOT (cover_image_caption ? 'gl')
        OR (
          jsonb_typeof(cover_image_caption -> 'gl') = 'string'
          AND char_length(cover_image_caption ->> 'gl') <= 500
        )
      )
      AND (
        NOT (cover_image_caption ? 'es')
        OR (
          jsonb_typeof(cover_image_caption -> 'es') = 'string'
          AND char_length(cover_image_caption ->> 'es') <= 500
        )
      )
    )
  );
