import { describe, it, expect, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import {
  COMMENT_COLS,
  DB_RPCS,
  DB_TABLES,
  PERMISSIONS,
  PUBLICATION_COLS,
  PUBLICATION_STATUSES,
  PUBLICATION_TYPES,
  ROLE_COLS,
  ROLE_PERMISSION_COLS,
  USER_COLS,
  USER_ROLES,
  USER_ROLE_COLS,
} from '../schema';

const isDbTestEnabled = process.env.RUN_DB_TESTS === '1';

describe.skipIf(!isDbTestEnabled)('Protected User Deletion DB/RLS Integration Tests (Local Supabase)', () => {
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
  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];

  afterAll(async () => {
    for (const pubId of createdPublicationIds) {
      await serviceClient.from(DB_TABLES.PUBLICATIONS).delete().eq(PUBLICATION_COLS.ID, pubId);
    }
    for (const userId of createdUserIds) {
      await serviceClient.auth.admin.deleteUser(userId);
    }
    for (const roleId of createdRoleIds) {
      await serviceClient.from(DB_TABLES.ROLES).delete().eq(ROLE_COLS.ID, roleId);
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
    expect(adminIds).toHaveLength(1);

    // Deleting the sole remaining admin must be rejected by prevent_removing_last_admin_trigger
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
  });

  it('allows a narrow users:delete role (without publications:read_all) to count publications across all statuses via admin_count_user_publications RPC, while rejecting callers lacking users:delete', async () => {
    const author = await createEphemeralUser('rpc-count-author');
    const { error: authorRoleErr } = await serviceClient.from(DB_TABLES.USER_ROLES).insert({
      [USER_ROLE_COLS.USER_ID]: author.userId,
      [USER_ROLE_COLS.ROLE_ID]: USER_ROLES.MEMBER,
    });
    expect(authorRoleErr).toBeNull();

    await createPublicationForAuthor(author.userId, PUBLICATION_STATUSES.DRAFT);
    await createPublicationForAuthor(author.userId, PUBLICATION_STATUSES.IN_REVIEW);
    await createPublicationForAuthor(author.userId, PUBLICATION_STATUSES.PUBLISHED);

    // Create a custom narrow role holding ONLY admin:access + users:delete (no publications:read_all)
    const narrowRoleId = `narrow_deleter_${Date.now()}`;
    const { error: roleErr } = await serviceClient.from(DB_TABLES.ROLES).insert({
      [ROLE_COLS.ID]: narrowRoleId,
      [ROLE_COLS.IS_PUBLIC]: false,
      [ROLE_COLS.PUBLIC_PRIORITY]: null,
    });
    expect(roleErr).toBeNull();
    createdRoleIds.push(narrowRoleId);

    const { error: permErr } = await serviceClient.from(DB_TABLES.ROLE_PERMISSIONS).insert([
      { [ROLE_PERMISSION_COLS.ROLE_ID]: narrowRoleId, [ROLE_PERMISSION_COLS.PERMISSION]: PERMISSIONS.ADMIN_ACCESS },
      { [ROLE_PERMISSION_COLS.ROLE_ID]: narrowRoleId, [ROLE_PERMISSION_COLS.PERMISSION]: PERMISSIONS.USERS_DELETE },
    ]);
    expect(permErr).toBeNull();

    const narrowDeleter = await createEphemeralUser('narrow-deleter');
    const { error: assignErr } = await serviceClient.from(DB_TABLES.USER_ROLES).insert({
      [USER_ROLE_COLS.USER_ID]: narrowDeleter.userId,
      [USER_ROLE_COLS.ROLE_ID]: narrowRoleId,
    });
    expect(assignErr).toBeNull();

    const { client: narrowClient } = await createAuthenticatedClient(narrowDeleter.email);

    // Direct RLS query only sees the published row (cannot see draft/in_review without publications:read_all)
    const { count: rlsVisibleCount } = await narrowClient
      .from(DB_TABLES.PUBLICATIONS)
      .select(PUBLICATION_COLS.ID, { count: 'exact', head: true })
      .eq(PUBLICATION_COLS.AUTHOR_ID, author.userId);
    expect(rlsVisibleCount).toBe(1);

    // SECURITY DEFINER RPC accurately counts all 3 statuses (draft + in_review + published)
    const { data: rpcCount, error: rpcErr } = await narrowClient.rpc(
      DB_RPCS.ADMIN_COUNT_USER_PUBLICATIONS,
      { target_user_id: author.userId }
    );
    expect(rpcErr).toBeNull();
    expect(Number(rpcCount)).toBe(3);

    // Caller without users:delete (default reader) and anon are rejected
    const reader = await createEphemeralUser('rpc-count-reader');
    const { client: readerClient } = await createAuthenticatedClient(reader.email);
    const { error: deniedErr } = await readerClient.rpc(DB_RPCS.ADMIN_COUNT_USER_PUBLICATIONS, {
      target_user_id: author.userId,
    });
    expect(deniedErr).not.toBeNull();
    expect(deniedErr?.code).toBe('42501');

    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: anonErr } = await anonClient.rpc(DB_RPCS.ADMIN_COUNT_USER_PUBLICATIONS, {
      target_user_id: author.userId,
    });
    expect(anonErr).not.toBeNull();
  });

  it('allows a narrow users:delete role (without users:read) to check last-admin status via admin_is_last_admin RPC, while rejecting callers lacking users:delete', async () => {
    const narrowRoleId = `narrow_last_admin_${Date.now()}`;
    const { error: roleErr } = await serviceClient.from(DB_TABLES.ROLES).insert({
      [ROLE_COLS.ID]: narrowRoleId,
      [ROLE_COLS.IS_PUBLIC]: false,
      [ROLE_COLS.PUBLIC_PRIORITY]: null,
    });
    expect(roleErr).toBeNull();
    createdRoleIds.push(narrowRoleId);

    const { error: permErr } = await serviceClient.from(DB_TABLES.ROLE_PERMISSIONS).insert([
      { [ROLE_PERMISSION_COLS.ROLE_ID]: narrowRoleId, [ROLE_PERMISSION_COLS.PERMISSION]: PERMISSIONS.ADMIN_ACCESS },
      { [ROLE_PERMISSION_COLS.ROLE_ID]: narrowRoleId, [ROLE_PERMISSION_COLS.PERMISSION]: PERMISSIONS.USERS_DELETE },
    ]);
    expect(permErr).toBeNull();

    const narrowDeleter = await createEphemeralUser('narrow-last-admin-checker');
    const { error: assignErr } = await serviceClient.from(DB_TABLES.USER_ROLES).insert({
      [USER_ROLE_COLS.USER_ID]: narrowDeleter.userId,
      [USER_ROLE_COLS.ROLE_ID]: narrowRoleId,
    });
    expect(assignErr).toBeNull();

    const { client: narrowClient } = await createAuthenticatedClient(narrowDeleter.email);

    // Non-admin target returns false
    const nonAdminTarget = await createEphemeralUser('non-admin-target');
    const { data: nonAdminRes, error: nonAdminErr } = await narrowClient.rpc(
      DB_RPCS.ADMIN_IS_LAST_ADMIN,
      { target_user_id: nonAdminTarget.userId }
    );
    expect(nonAdminErr).toBeNull();
    expect(nonAdminRes).toBe(false);

    // Seeded admin returns true when it is the sole admin, false if > 1 admin exists
    const { data: admins } = await serviceClient
      .from(DB_TABLES.USER_ROLES)
      .select(USER_ROLE_COLS.USER_ID)
      .eq(USER_ROLE_COLS.ROLE_ID, USER_ROLES.ADMIN);
    const adminIds = (admins ?? []).map(
      (row) => (row as Record<string, unknown>)[USER_ROLE_COLS.USER_ID] as string
    );
    expect(adminIds.length).toBeGreaterThanOrEqual(1);

    const { data: adminCheckRes, error: adminCheckErr } = await narrowClient.rpc(
      DB_RPCS.ADMIN_IS_LAST_ADMIN,
      { target_user_id: adminIds[0] }
    );
    expect(adminCheckErr).toBeNull();
    expect(adminCheckRes).toBe(adminIds.length === 1);

    // Caller without users:delete (default reader) and anon are rejected
    const reader = await createEphemeralUser('last-admin-reader');
    const { client: readerClient } = await createAuthenticatedClient(reader.email);
    const { error: deniedErr } = await readerClient.rpc(DB_RPCS.ADMIN_IS_LAST_ADMIN, {
      target_user_id: adminIds[0],
    });
    expect(deniedErr).not.toBeNull();
    expect(deniedErr?.code).toBe('42501');

    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: anonErr } = await anonClient.rpc(DB_RPCS.ADMIN_IS_LAST_ADMIN, {
      target_user_id: adminIds[0],
    });
    expect(anonErr).not.toBeNull();
  });
});
