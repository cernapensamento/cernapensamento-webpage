import { describe, it, expect, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import {
  DB_RPCS,
  DB_TABLES,
  PERMISSIONS,
  ROLE_COLS,
  ROLE_PERMISSION_COLS,
  USER_COLS,
  USER_ROLES,
  USER_ROLE_COLS,
} from '../schema';

const isDbTestEnabled = process.env.RUN_DB_TESTS === '1';

describe.skipIf(!isDbTestEnabled)('Admin Users RPC & RLS Integration Tests (Local Supabase)', () => {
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

  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];

  afterAll(async () => {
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

  async function createEphemeralUser(options: {
    prefix: string;
    fullName?: string;
    newsletterSubscribed?: boolean;
  }) {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const email = `${options.prefix}-${suffix}@example.test`;
    const password = 'Password123!';
    const { data, error } = await serviceClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: options.fullName ?? `Test ${options.prefix}` },
    });
    if (error || !data.user) {
      throw new Error(`Failed to create ephemeral user ${email}: ${error?.message}`);
    }
    createdUserIds.push(data.user.id);

    if (typeof options.newsletterSubscribed === 'boolean') {
      const { error: updateErr } = await serviceClient
        .from(DB_TABLES.USERS)
        .update({ [USER_COLS.NEWSLETTER_SUBSCRIBED]: options.newsletterSubscribed })
        .eq(USER_COLS.ID, data.user.id);
      if (updateErr) {
        throw new Error(`Failed to set newsletter_subscribed: ${updateErr.message}`);
      }
    }

    const { client } = await createAuthenticatedClient(email, password);
    return { userId: data.user.id, email, client };
  }

  it('rejects admin_list_users for anon, reader, and founder lacking users:read', async () => {
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { client: founderClient } = await createAuthenticatedClient('diegoaraujo@cernapensamento.org');
    const { client: readerClient } = await createEphemeralUser({ prefix: 'users-rpc-reader' });

    const [anonRes, founderRes, readerRes] = await Promise.all([
      anonClient.rpc(DB_RPCS.ADMIN_LIST_USERS),
      founderClient.rpc(DB_RPCS.ADMIN_LIST_USERS),
      readerClient.rpc(DB_RPCS.ADMIN_LIST_USERS),
    ]);

    expect(anonRes.error).not.toBeNull();
    expect(founderRes.error).not.toBeNull();
    expect(founderRes.error?.code).toBe('42501');
    expect(readerRes.error).not.toBeNull();
    expect(readerRes.error?.code).toBe('42501');
  });

  it('returns joined auth metadata, roles, scalar counts, search/filter, and pagination for admin', async () => {
    const { client: adminClient } = await createAuthenticatedClient('admin@cernapensamento.org');
    const uniqueToken = `100%_literal_${Date.now()}`;
    const target = await createEphemeralUser({
      prefix: 'rpc-target',
      fullName: `Usuario ${uniqueToken}`,
      newsletterSubscribed: true,
    });

    // Ensure literal wildcard characters do not match unrelated users
    const { data: literalSearchRows, error: literalSearchErr } = await adminClient.rpc(
      DB_RPCS.ADMIN_LIST_USERS,
      {
        p_search: uniqueToken,
        p_limit: 25,
        p_offset: 0,
      }
    );

    expect(literalSearchErr).toBeNull();
    expect(literalSearchRows).toHaveLength(1);
    const matched = literalSearchRows?.[0];
    expect(matched.id).toBe(target.userId);
    expect(matched.email).toBe(target.email);
    expect(matched.newsletter_subscribed).toBe(true);
    expect(matched.created_at).toBeTruthy();
    expect(matched.email_confirmed_at).toBeTruthy();
    expect(matched.roles).toEqual([USER_ROLES.READER]);
    expect(matched.draft_count).toBe(0);
    expect(matched.in_review_count).toBe(0);
    expect(matched.published_count).toBe(0);
    expect(matched.comments_count).toBe(0);
    expect(Number(matched.total_count)).toBe(1);

    // Filter by role + newsletter_subscribed
    const { data: founderFilterRows, error: founderFilterErr } = await adminClient.rpc(
      DB_RPCS.ADMIN_LIST_USERS,
      {
        p_role: USER_ROLES.FOUNDER,
        p_limit: 2,
        p_offset: 0,
      }
    );
    expect(founderFilterErr).toBeNull();
    expect(founderFilterRows?.length).toBeLessThanOrEqual(2);
    for (const row of founderFilterRows ?? []) {
      expect(row.roles).toContain(USER_ROLES.FOUNDER);
    }

    // Offset pagination
    const { data: page2Rows, error: page2Err } = await adminClient.rpc(DB_RPCS.ADMIN_LIST_USERS, {
      p_role: USER_ROLES.FOUNDER,
      p_limit: 2,
      p_offset: 2,
    });
    expect(page2Err).toBeNull();
    const page1Ids = new Set((founderFilterRows ?? []).map((r: { id: string }) => r.id));
    for (const row of page2Rows ?? []) {
      expect(page1Ids.has(row.id)).toBe(false);
    }
  });

  it('allows a narrow role holding only users:read to read non-public roles and user_roles via RLS', async () => {
    const customRoleId = `users_viewer_${Date.now()}`;
    createdRoleIds.push(customRoleId);

    const { error: createRoleErr } = await serviceClient.from(DB_TABLES.ROLES).insert({
      [ROLE_COLS.ID]: customRoleId,
      [ROLE_COLS.IS_PUBLIC]: false,
      [ROLE_COLS.PUBLIC_PRIORITY]: null,
    });
    expect(createRoleErr).toBeNull();

    const { error: grantPermErr } = await serviceClient.from(DB_TABLES.ROLE_PERMISSIONS).insert({
      [ROLE_PERMISSION_COLS.ROLE_ID]: customRoleId,
      [ROLE_PERMISSION_COLS.PERMISSION]: PERMISSIONS.USERS_READ,
    });
    expect(grantPermErr).toBeNull();

    const viewer = await createEphemeralUser({ prefix: 'users-read-only' });
    await serviceClient.from(DB_TABLES.USER_ROLES).delete().eq(USER_ROLE_COLS.USER_ID, viewer.userId);
    const { error: assignErr } = await serviceClient.from(DB_TABLES.USER_ROLES).insert({
      [USER_ROLE_COLS.USER_ID]: viewer.userId,
      [USER_ROLE_COLS.ROLE_ID]: customRoleId,
    });
    expect(assignErr).toBeNull();

    // Can read all roles including non-public admin/reader
    const { data: rolesData, error: rolesErr } = await viewer.client
      .from(DB_TABLES.ROLES)
      .select(ROLE_COLS.ID);
    expect(rolesErr).toBeNull();
    const visibleRoleIds = new Set((rolesData ?? []).map((r) => r.id));
    expect(visibleRoleIds.has(USER_ROLES.ADMIN)).toBe(true);
    expect(visibleRoleIds.has(USER_ROLES.READER)).toBe(true);

    // Can read admin's user_roles assignment
    const { data: adminAssignments, error: urErr } = await viewer.client
      .from(DB_TABLES.USER_ROLES)
      .select(`${USER_ROLE_COLS.USER_ID}, ${USER_ROLE_COLS.ROLE_ID}`)
      .eq(USER_ROLE_COLS.ROLE_ID, USER_ROLES.ADMIN);
    expect(urErr).toBeNull();
    expect((adminAssignments ?? []).length).toBeGreaterThanOrEqual(1);

    // Can invoke admin_list_users RPC
    const { data: rpcRows, error: rpcErr } = await viewer.client.rpc(DB_RPCS.ADMIN_LIST_USERS, {
      p_limit: 5,
      p_offset: 0,
    });
    expect(rpcErr).toBeNull();
    expect((rpcRows ?? []).length).toBeGreaterThanOrEqual(1);
  });
});
