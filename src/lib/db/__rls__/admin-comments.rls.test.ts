import { describe, it, expect, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { DB_TABLES, COMMENT_COLS, PUBLICATION_COLS, PUBLICATION_STATUSES } from '../schema';

const isDbTestEnabled = process.env.RUN_DB_TESTS === '1';

describe.skipIf(!isDbTestEnabled)('Admin Comments Moderation RLS Tests (Local Supabase)', () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const createdPublicationIds: string[] = [];
  const createdCommentIds: string[] = [];

  afterAll(async () => {
    for (const commentId of createdCommentIds) {
      await serviceClient.from(DB_TABLES.COMMENTS).delete().eq(COMMENT_COLS.ID, commentId);
    }
    for (const pubId of createdPublicationIds) {
      await serviceClient.from(DB_TABLES.PUBLICATIONS).delete().eq(PUBLICATION_COLS.ID, pubId);
    }
  });

  async function createAuthenticatedClient(email: string, password = 'Password123!') {
    const client = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      throw new Error(`Failed to sign in as ${email}: ${error?.message}`);
    }
    return { client, user: data.user };
  }

  async function createDraftPublicationWithComment(
    authorId: string,
    commentAuthorId: string,
    commentContent: string
  ) {
    const slug = `rls-draft-comment-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { data: pub, error: pubErr } = await serviceClient
      .from(DB_TABLES.PUBLICATIONS)
      .insert({
        [PUBLICATION_COLS.SLUG]: slug,
        [PUBLICATION_COLS.TITLE]: { gl: 'Borrador RLS', es: 'Borrador RLS' },
        [PUBLICATION_COLS.CONTENT]: { gl: '<p>Texto</p>', es: '<p>Texto</p>' },
        [PUBLICATION_COLS.STATUS]: PUBLICATION_STATUSES.DRAFT,
        [PUBLICATION_COLS.AUTHOR_ID]: authorId,
      })
      .select(PUBLICATION_COLS.ID)
      .single();

    if (pubErr || !pub) {
      throw new Error(`Failed to create draft publication: ${pubErr?.message}`);
    }
    createdPublicationIds.push(pub.id);

    const { data: comment, error: commentErr } = await serviceClient
      .from(DB_TABLES.COMMENTS)
      .insert({
        [COMMENT_COLS.PUBLICATION_ID]: pub.id,
        [COMMENT_COLS.AUTHOR_ID]: commentAuthorId,
        [COMMENT_COLS.CONTENT]: commentContent,
      })
      .select(COMMENT_COLS.ID)
      .single();

    if (commentErr || !comment) {
      throw new Error(`Failed to create comment on draft publication: ${commentErr?.message}`);
    }
    createdCommentIds.push(comment.id);

    return { publicationId: pub.id, commentId: comment.id };
  }

  it('allows admin (publications:read_all + comments:delete_any) and founder (comments:delete_any) to read comments on unpublished publications, while hiding them from reader and anon', async () => {
    const { client: adminClient } = await createAuthenticatedClient('admin@cernapensamento.org');
    const { client: founderClient } = await createAuthenticatedClient('diegoaraujo@cernapensamento.org');
    const { client: memberClient, user: memberUser } = await createAuthenticatedClient('martino.rodriguez@cerna.org');
    const { client: readerClient, user: readerUser } = await createAuthenticatedClient('lector@cerna.org');
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { commentId } = await createDraftPublicationWithComment(
      memberUser.id,
      readerUser.id,
      'Comentario en borrador privado'
    );

    // Admin sees comment on unpublished draft
    const { data: adminRows, error: adminErr } = await adminClient
      .from(DB_TABLES.COMMENTS)
      .select(COMMENT_COLS.ID)
      .eq(COMMENT_COLS.ID, commentId);
    expect(adminErr).toBeNull();
    expect(adminRows).toEqual([{ id: commentId }]);

    // Founder (holds comments:delete_any) sees comment on unpublished draft
    const { data: founderRows, error: founderErr } = await founderClient
      .from(DB_TABLES.COMMENTS)
      .select(COMMENT_COLS.ID)
      .eq(COMMENT_COLS.ID, commentId);
    expect(founderErr).toBeNull();
    expect(founderRows).toEqual([{ id: commentId }]);

    // Draft author (member) sees comment on own draft
    const { data: authorRows, error: authorErr } = await memberClient
      .from(DB_TABLES.COMMENTS)
      .select(COMMENT_COLS.ID)
      .eq(COMMENT_COLS.ID, commentId);
    expect(authorErr).toBeNull();
    expect(authorRows).toEqual([{ id: commentId }]);

    // Reader cannot see comment on unpublished draft
    const { data: readerRows, error: readerErr } = await readerClient
      .from(DB_TABLES.COMMENTS)
      .select(COMMENT_COLS.ID)
      .eq(COMMENT_COLS.ID, commentId);
    expect(readerErr).toBeNull();
    expect(readerRows).toEqual([]);

    // Anon cannot see comment on unpublished draft
    const { data: anonRows, error: anonErr } = await anonClient
      .from(DB_TABLES.COMMENTS)
      .select(COMMENT_COLS.ID)
      .eq(COMMENT_COLS.ID, commentId);
    expect(anonErr).toBeNull();
    expect(anonRows).toEqual([]);
  });

  it('enforces DELETE via comments:delete_any and blocks editing another user comment', async () => {
    const { client: adminClient } = await createAuthenticatedClient('admin@cernapensamento.org');
    const { client: memberClient, user: memberUser } = await createAuthenticatedClient('martino.rodriguez@cerna.org');
    const { client: guestClient } = await createAuthenticatedClient('lucia.vazquez@cerna.org');
    const { user: readerUser } = await createAuthenticatedClient('lector@cerna.org');

    const { commentId } = await createDraftPublicationWithComment(
      memberUser.id,
      readerUser.id,
      'Comentario para moderar'
    );

    // Guest without comments:delete_any cannot delete another user's comment
    const { data: guestDeleted } = await guestClient
      .from(DB_TABLES.COMMENTS)
      .delete()
      .eq(COMMENT_COLS.ID, commentId)
      .select(COMMENT_COLS.ID);
    expect(guestDeleted ?? []).toEqual([]);

    // Member (even publication author) without comments:delete_any cannot delete another user's comment
    const { data: memberDeleted } = await memberClient
      .from(DB_TABLES.COMMENTS)
      .delete()
      .eq(COMMENT_COLS.ID, commentId)
      .select(COMMENT_COLS.ID);
    expect(memberDeleted ?? []).toEqual([]);

    // Admin cannot UPDATE another user's comment text
    const { data: adminUpdated } = await adminClient
      .from(DB_TABLES.COMMENTS)
      .update({ [COMMENT_COLS.CONTENT]: 'Texto manipulado' })
      .eq(COMMENT_COLS.ID, commentId)
      .select(COMMENT_COLS.ID);
    expect(adminUpdated ?? []).toEqual([]);

    // Admin with comments:delete_any can hard-delete the comment
    const { data: adminDeleted, error: adminDelErr } = await adminClient
      .from(DB_TABLES.COMMENTS)
      .delete()
      .eq(COMMENT_COLS.ID, commentId)
      .select(COMMENT_COLS.ID);
    expect(adminDelErr).toBeNull();
    expect(adminDeleted).toEqual([{ id: commentId }]);
  });
});
