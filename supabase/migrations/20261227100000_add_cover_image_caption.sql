-- Add optional localized plain-text cover image caption to public.publications.
-- Matches the localized JSONB convention used by subtitle ({ gl?: string, es?: string })
-- with a CHECK constraint enforcing supported locale keys and a 500-character limit per locale.
-- Added as NOT VALID here and validated in a separate follow-up migration so
-- concurrent reads/writes are not blocked while scanning existing rows.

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
  ) NOT VALID;

-- Grant explicit column-level INSERT and UPDATE privileges to authenticated writers
-- (SELECT is already table-level; INSERT/UPDATE are column-scoped since 20261111220000).
GRANT INSERT (cover_image_caption), UPDATE (cover_image_caption)
  ON TABLE public.publications TO authenticated;

-- Update publication mutation guard trigger to:
--   1. Include cover_image_caption in non-pin field checks so pin-only users cannot
--      mutate captions on published rows via the pin-only UPDATE policy.
--   2. Automatically clear cover_image_caption whenever cover_image_url is NULL or blank
--      so no writer (including older app versions) can leave an orphaned caption.
CREATE OR REPLACE FUNCTION public.enforce_publication_mutation_guards()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text := COALESCE(NULLIF(current_setting('role', true), 'none'), current_user);
  v_non_pin_changed boolean;
BEGIN
  IF v_caller_role NOT IN ('authenticated', 'anon') THEN
    IF NEW.cover_image_url IS NULL OR btrim(NEW.cover_image_url) = '' THEN
      NEW.cover_image_caption := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Guard transitions into 'published': bare publications:update_any cannot publish drafts.
  IF NEW.status = 'published'::public.publication_status
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published'::public.publication_status) THEN
    IF NOT (
      public.has_permission('publications:publish')
      OR (
        TG_OP = 'UPDATE'
        AND OLD.status = 'in_review'::public.publication_status
        AND public.has_permission('publications:review')
      )
    ) THEN
      RAISE EXCEPTION 'Insufficient privilege: publications:publish permission is required to publish a publication.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_pinned IS TRUE AND NOT public.has_permission('publications:pin') THEN
      RAISE EXCEPTION 'Insufficient privilege: publications:pin permission is required to pin a publication.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.cover_image_url IS NULL OR btrim(NEW.cover_image_url) = '' THEN
      NEW.cover_image_caption := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.is_pinned IS DISTINCT FROM OLD.is_pinned AND NOT public.has_permission('publications:pin') THEN
    RAISE EXCEPTION 'Insufficient privilege: publications:pin permission is required to change is_pinned.'
      USING ERRCODE = '42501';
  END IF;

  v_non_pin_changed := (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.slug IS DISTINCT FROM OLD.slug
    OR NEW.cover_image_url IS DISTINCT FROM OLD.cover_image_url
    OR NEW.cover_image_caption IS DISTINCT FROM OLD.cover_image_caption
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    OR NEW.author_id IS DISTINCT FROM OLD.author_id
    OR NEW.type IS DISTINCT FROM OLD.type
    OR NEW.original_language IS DISTINCT FROM OLD.original_language
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.subtitle IS DISTINCT FROM OLD.subtitle
    OR NEW.content IS DISTINCT FROM OLD.content
    OR NEW.newsletter_sent_at IS DISTINCT FROM OLD.newsletter_sent_at
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR NEW.show_index IS DISTINCT FROM OLD.show_index
  );

  IF v_non_pin_changed AND NOT public.can_edit_publication(OLD.id) THEN
    RAISE EXCEPTION 'Insufficient privilege: cannot modify non-pin fields on this publication.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.cover_image_url IS NULL OR btrim(NEW.cover_image_url) = '' THEN
    NEW.cover_image_caption := NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_publication_mutation_guards() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_publication_mutation_guards() TO service_role;
