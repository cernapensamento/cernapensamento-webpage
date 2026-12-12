import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PERMISSIONS, USER_ROLES } from '@/lib/db/schema';

const mockGetAuthenticatedUser = vi.fn();
const mockDeleteUser = vi.fn();
const mockCreateSupabaseClient = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => mockCreateSupabaseClient(...args),
}));

import { deleteAuthUserAsAdmin } from './authAdmin';

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TARGET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('Auth Admin Wrapper (deleteAuthUserAsAdmin)', () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
    mockCreateSupabaseClient.mockReturnValue({
      auth: {
        admin: {
          deleteUser: (...args: unknown[]) => mockDeleteUser(...args),
        },
      },
    });
  });

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    }
    if (originalServiceKey === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceKey;
    }
  });

  it('rejects unauthenticated callers without creating a Service Role client', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: null,
      profile: null,
      roles: [],
      permissions: [],
    });

    const result = await deleteAuthUserAsAdmin(TARGET_ID);

    expect(result).toEqual({
      ok: false,
      code: 'UNAUTHORIZED',
      message: expect.any(String),
    });
    expect(mockCreateSupabaseClient).not.toHaveBeenCalled();
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it('rejects authenticated callers lacking users:delete without creating a Service Role client', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      roles: [USER_ROLES.FOUNDER],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ],
    });

    const result = await deleteAuthUserAsAdmin(TARGET_ID);

    expect(result).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      message: expect.any(String),
    });
    expect(mockCreateSupabaseClient).not.toHaveBeenCalled();
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it('rejects malformed target user IDs before touching Service Role', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.USERS_DELETE],
    });

    const result = await deleteAuthUserAsAdmin('not-a-uuid');

    expect(result).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
      message: expect.any(String),
    });
    expect(mockCreateSupabaseClient).not.toHaveBeenCalled();
  });

  it('blocks self-deletion at the Auth Admin boundary', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.USERS_DELETE],
    });

    const result = await deleteAuthUserAsAdmin(ACTOR_ID);

    expect(result).toEqual({
      ok: false,
      code: 'SELF_DELETION_BLOCKED',
      message: expect.any(String),
    });
    expect(mockCreateSupabaseClient).not.toHaveBeenCalled();
  });

  it('returns CONFIG_MISSING if SUPABASE_SERVICE_ROLE_KEY is absent', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.USERS_DELETE],
    });

    const result = await deleteAuthUserAsAdmin(TARGET_ID);

    expect(result).toEqual({
      ok: false,
      code: 'CONFIG_MISSING',
      message: expect.any(String),
    });
    expect(mockCreateSupabaseClient).not.toHaveBeenCalled();
  });

  it('invokes auth.admin.deleteUser when caller holds users:delete and returns ok', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.USERS_DELETE],
    });
    mockDeleteUser.mockResolvedValue({ data: { user: null }, error: null });

    const result = await deleteAuthUserAsAdmin(TARGET_ID);

    expect(result).toEqual({ ok: true, actorId: ACTOR_ID });
    expect(mockCreateSupabaseClient).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'service-role-test-key',
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    expect(mockDeleteUser).toHaveBeenCalledWith(TARGET_ID);
  });

  it('surfaces AUTH_ADMIN_ERROR when Supabase Auth Admin returns an error', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.USERS_DELETE],
    });
    mockDeleteUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'Database error deleting user', status: 500 },
    });

    const result = await deleteAuthUserAsAdmin(TARGET_ID);

    expect(result).toEqual({
      ok: false,
      code: 'AUTH_ADMIN_ERROR',
      message: 'Database error deleting user',
      status: 500,
    });
  });
});
