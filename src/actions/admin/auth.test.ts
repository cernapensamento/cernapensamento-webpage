import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PERMISSIONS } from '@/lib/db/schema';
import { requireAdminPermission } from './auth';

const mockGetAuthenticatedUser = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: () => mockGetAuthenticatedUser(),
}));

describe('requireAdminPermission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns UNAUTHORIZED when there is no authenticated user', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ user: null, permissions: [] });
    const res = await requireAdminPermission(PERMISSIONS.USERS_DELETE);
    expect(res).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  });

  it('returns FORBIDDEN when user lacks admin:access', async () => {
    const user = { id: 'u-1' };
    mockGetAuthenticatedUser.mockResolvedValue({
      user,
      permissions: [PERMISSIONS.USERS_DELETE],
    });
    const res = await requireAdminPermission(PERMISSIONS.USERS_DELETE);
    expect(res).toEqual({ ok: false, code: 'FORBIDDEN', user });
  });

  it('returns FORBIDDEN when user has admin:access but lacks requested permission', async () => {
    const user = { id: 'u-1' };
    mockGetAuthenticatedUser.mockResolvedValue({
      user,
      permissions: [PERMISSIONS.ADMIN_ACCESS],
    });
    const res = await requireAdminPermission(PERMISSIONS.USERS_DELETE);
    expect(res).toEqual({ ok: false, code: 'FORBIDDEN', user });
  });

  it('returns ok with user and permissions when both admin:access and requested permission are present', async () => {
    const user = { id: 'u-1' };
    const permissions = [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE];
    mockGetAuthenticatedUser.mockResolvedValue({ user, permissions });
    const res = await requireAdminPermission(PERMISSIONS.USERS_DELETE);
    expect(res).toEqual({ ok: true, user, permissions });
  });
});
