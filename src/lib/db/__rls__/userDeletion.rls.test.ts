import { describe, it, expect, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import {
  COMMENT_COLS,
  DB_TABLES,
  PUBLICATION_COLS,
  PUBLICATION_STATUSES,
  PUBLICATION_TYPES,
  USER_COLS,
  USER_ROLES,
  USER_ROLE_COLS,
} from '../schema';

const isDbTestEnabled = process.env.RUN_DB_TESTS === '1';

describe.skipIf(!isDbTestEnabled)('Protected User Deletion DB/RLS Integration Tests (Local Supabase)', () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const createdPublicationIds: string[] = [];
  const createdUserIds: string[] = [];

  afterAll(async () => {
    for (const pubId of createdPublicationIds) {
      await serviceClient.from(DB_TABLES.PUBLICATIONS).delete().eq(PUBLICATION_COLS.ID, pubId);
    }
    for (const userId of createdUserIds) {
      await serviceClient.auth.admin.deleteUser(userId);
    }
  });

  async function createEphemeralUser(prefix: string) {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const email = `${prefix}-${suffix}@example.test`;
    const { data, error } = await serviceClient.auth.admin.createUser({
      email,
      password: 'Password123!',
      email_confirm: true,
      user_metadata: { full_name: `Test ${prefix}` },
    });
    if (error || !data.user) {
      throw new Error(`Failed to create ephemeral user ${email}: ${error?.message}`);
    }
    createdUserIds.push(data.user.id);
    return { userId: data.user.id, email };
  }

  async function createPublicationForAuthor(
    authorId: string,
    status: (typeof PUBLICATION_STATUSES)[keyof typeof PUBLICATION_STATUSES]
  ) {
    const slug = `del-guard-${status}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await serviceClient
      .from(DB_TABLES.PUBLICATIONS)
      .insert({
        [PUBLICATION_COLS.AUTHOR_ID]: authorId,
        [PUBLICATION_COLS.SLUG]: slug,
        [PUBLICATION_COLS.STATUS]: status,
        [PUBLICATION_COLS.TYPE]: PUBLICATION_TYPES.ARTICLE,
        [PUBLICATION_COLS.ORIGINAL_LANGUAGE]: 'gl',
        [PUBLICATION_COLS.TITLE]: { gl: `Título ${slug}` },
        [PUBLICATION_COLS.SUBTITLE]: { gl: 'Subtítulo' },
        [PUBLICATION_COLS.CONTENT]: { gl: '<p>Contido de proba</p>' },
      })
      .select(PUBLICATION_COLS.ID)
      .single();

    if (error || !data) {
      throw new Error(`Failed to create ${status} publication: ${error?.message}`);
    }

    const pubId = (data as Record<string, unknown>)[PUBLICATION_COLS.ID] as string;
    createdPublicationIds.push(pubId);
    return pubId;
  }

  it.each([
    PUBLICATION_STATUSES.DRAFT,
    PUBLICATION_STATUSES.IN_REVIEW,
    PUBLICATION_STATUSES.PUBLISHED,
  ])('blocks deleting a user who owns a %s publication (ON DELETE RESTRICT)', async (status) => {
    const author = await createEphemeralUser(`restrict-${status}`);
    const pubId = await createPublicationForAuthor(author.userId, status);

    const { error: deleteErr } = await serviceClient.auth.admin.deleteUser(author.userId);
    expect(deleteErr).not.toBeNull();

    // Verify both the user profile and the publication still exist intact
    const { data: userRow } = await serviceClient
      .from(DB_TABLES.USERS)
      .select(USER_COLS.ID)
      .eq(USER_COLS.ID, author.userId)
      .maybeSingle();
    expect(userRow).not.toBeNull();

    const { data: pubRow } = await serviceClient
      .from(DB_TABLES.PUBLICATIONS)
      .select(PUBLICATION_COLS.ID)
      .eq(PUBLICATION_COLS.ID, pubId)
      .maybeSingle();
    expect(pubRow).not.toBeNull();
  });

  it('allows deleting a 0-publication user and cascades public.users, user_roles, and comments', async () => {
    const publisher = await createEphemeralUser('comment-host-author');
    const pubId = await createPublicationForAuthor(publisher.userId, PUBLICATION_STATUSES.PUBLISHED);

    const target = await createEphemeralUser('zero-pub-target');

    // Add a comment authored by target on publisher's publication
    const { data: commentData, error: commentErr } = await serviceClient
      .from(DB_TABLES.COMMENTS)
      .insert({
        [COMMENT_COLS.PUBLICATION_ID]: pubId,
        [COMMENT_COLS.AUTHOR_ID]: target.userId,
        [COMMENT_COLS.CONTENT]: 'Comentario que debe desaparecer en cascada.',
      })
      .select(COMMENT_COLS.ID)
      .single();
    expect(commentErr).toBeNull();
    const commentId = (commentData as Record<string, unknown>)[COMMENT_COLS.ID] as string;

    // Delete target user via Auth Admin
    const { error: deleteErr } = await serviceClient.auth.admin.deleteUser(target.userId);
    expect(deleteErr).toBeNull();

    // Verify cascades across public.users, public.user_roles, and public.comments
    const [userCheck, rolesCheck, commentCheck] = await Promise.all([
      serviceClient.from(DB_TABLES.USERS).select(USER_COLS.ID).eq(USER_COLS.ID, target.userId).maybeSingle(),
      serviceClient.from(DB_TABLES.USER_ROLES).select(USER_ROLE_COLS.ROLE_ID).eq(USER_ROLE_COLS.USER_ID, target.userId),
      serviceClient.from(DB_TABLES.COMMENTS).select(COMMENT_COLS.ID).eq(COMMENT_COLS.ID, commentId).maybeSingle(),
    ]);

    expect(userCheck.data).toBeNull();
    expect(rolesCheck.data ?? []).toHaveLength(0);
    expect(commentCheck.data).toBeNull();
  });

  it('blocks deleting the last remaining admin via user_roles cascade trigger', async () => {
    // Query current admin users; if there is exactly 1 (seeded admin), attempting to delete them must fail
    const { data: admins, error: adminsErr } = await serviceClient
      .from(DB_TABLES.USER_ROLES)
      .select(USER_ROLE_COLS.USER_ID)
      .eq(USER_ROLE_COLS.ROLE_ID, USER_ROLES.ADMIN);

    expect(adminsErr).toBeNull();
    const adminIds = (admins ?? []).map(
      (row) => (row as Record<string, unknown>)[USER_ROLE_COLS.USER_ID] as string
    );
    expect(adminIds.length).toBeGreaterThanOrEqual(1);

    // If only 1 admin exists, deleting that admin must be rejected by prevent_removing_last_admin_trigger
    if (adminIds.length === 1) {
      const lastAdminId = adminIds[0];
      const { error: deleteErr } = await serviceClient.auth.admin.deleteUser(lastAdminId);
      expect(deleteErr).not.toBeNull();

      // Confirm admin still exists
      const { data: stillAdmin } = await serviceClient
        .from(DB_TABLES.USER_ROLES)
        .select(USER_ROLE_COLS.USER_ID)
        .eq(USER_ROLE_COLS.USER_ID, lastAdminId)
        .eq(USER_ROLE_COLS.ROLE_ID, USER_ROLES.ADMIN)
        .maybeSingle();
      expect(stillAdmin).not.toBeNull();
    }
  });
});
