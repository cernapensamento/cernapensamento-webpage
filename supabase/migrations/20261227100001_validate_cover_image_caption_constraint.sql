-- Validate cover_image_caption CHECK constraint in a separate transaction
-- (SHARE UPDATE EXCLUSIVE lock) so concurrent reads and writes on
-- public.publications are not blocked while scanning existing rows.
ALTER TABLE public.publications
  VALIDATE CONSTRAINT publications_cover_image_caption_check;
