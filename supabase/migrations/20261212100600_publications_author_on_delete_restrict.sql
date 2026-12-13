-- Ticket 05: Protected User Account Deletion
-- Change publications.author_id FK from ON DELETE CASCADE to ON DELETE RESTRICT
-- so neither the Admin Panel nor any direct auth.admin.deleteUser() call can
-- silently wipe editorial content owned by a user.

ALTER TABLE public.publications
  DROP CONSTRAINT IF EXISTS publications_author_id_fkey,
  ADD CONSTRAINT publications_author_id_fkey
    FOREIGN KEY (author_id)
    REFERENCES public.users(id)
    ON DELETE RESTRICT;
