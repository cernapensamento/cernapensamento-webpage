import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PERMISSIONS, USER_ROLES } from '@/lib/db/schema';
import { getDictionaryClient } from '@/dictionaries/client';

const mockGetAuthenticatedUser = vi.fn();
const mockCreateClient = vi.fn();
const mockRevalidatePath = vi.fn();
const mockLogAdminAction = vi.fn();

const mockGetUserRoleIds = vi.fn();
const mockCountUsersWithRole = vi.fn();
const mockInsertUserRole = vi.fn();
const mockDeleteUserRole = vi.fn();
const mockCountUserPublications = vi.fn();
const mockIsLastAdminUser = vi.fn();
const mockGetUserAvatarUrl = vi.fn();
const mockGetUserSlug = vi.fn();
const mockDeleteAuthUserAsAdmin = vi.fn();
const mockSweepUserAvatarStorageFolder = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: (...args: unknown[]) => mockCreateClient(...args),
}));

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock('@/lib/admin/logger', () => ({
  logAdminAction: (...args: unknown[]) => mockLogAdminAction(...args),
}));

vi.mock('@/lib/db/queries/adminUsers', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/queries/adminUsers')>(
    '@/lib/db/queries/adminUsers'
  );
  return {
    ...actual,
    getUserRoleIds: (...args: unknown[]) => mockGetUserRoleIds(...args),
    countUsersWithRole: (...args: unknown[]) => mockCountUsersWithRole(...args),
    insertUserRole: (...args: unknown[]) => mockInsertUserRole(...args),
    deleteUserRole: (...args: unknown[]) => mockDeleteUserRole(...args),
    countUserPublications: (...args: unknown[]) => mockCountUserPublications(...args),
    isLastAdminUser: (...args: unknown[]) => mockIsLastAdminUser(...args),
    getUserAvatarUrl: (...args: unknown[]) => mockGetUserAvatarUrl(...args),
    getUserSlug: (...args: unknown[]) => mockGetUserSlug(...args),
  };
});

vi.mock('@/lib/supabase/authAdmin', () => ({
  deleteAuthUserAsAdmin: (...args: unknown[]) => mockDeleteAuthUserAsAdmin(...args),
}));

vi.mock('@/lib/storage', () => ({
  sweepUserAvatarStorageFolder: (...args: unknown[]) => mockSweepUserAvatarStorageFolder(...args),
}));

import {
  deleteUserAction,
  grantUserRoleAction,
  revokeUserRoleAction,
} from './users';

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TARGET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FAKE_CLIENT = { __client: true };

describe('Admin Users Role Management Server Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateClient.mockResolvedValue(FAKE_CLIENT);
    mockGetUserSlug.mockResolvedValue({ slug: 'target-author', error: null });
  });

  describe('grantUserRoleAction', () => {
    it('rejects unauthenticated callers', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({ user: null, profile: null, roles: [], permissions: [] });
      const res = await grantUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('UNAUTHORIZED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.unauthorized);
      expect(mockInsertUserRole).not.toHaveBeenCalled();
    });

    it('rejects callers lacking users:assign_role and emits a blocked log', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.FOUNDER],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ],
      });

      const res = await grantUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'es' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('FORBIDDEN');
      expect(res.error).toBe(getDictionaryClient('es').admin.users.errors.forbiddenAssign);
      expect(mockInsertUserRole).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:assign_role',
          entityType: 'user',
          entityId: TARGET_ID,
          status: 'blocked',
        })
      );
    });

    it('grants a valid role, logs success, revalidates both locales, and returns updated roles', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ, PERMISSIONS.USERS_ASSIGN_ROLE],
      });
      mockInsertUserRole.mockResolvedValue({ error: null });
      mockGetUserRoleIds.mockResolvedValue({
        roles: [USER_ROLES.MEMBER, USER_ROLES.READER],
        error: null,
      });

      const res = await grantUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });

      expect(res).toEqual({
        success: true,
        roles: [USER_ROLES.MEMBER, USER_ROLES.READER],
      });
      expect(mockInsertUserRole).toHaveBeenCalledWith(TARGET_ID, USER_ROLES.MEMBER, FAKE_CLIENT);
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/users');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/users');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autor/target-author');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autor/target-author');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:assign_role',
          entityType: 'user',
          entityId: TARGET_ID,
          status: 'success',
          metadata: { role: USER_ROLES.MEMBER },
        })
      );
    });

    it('rejects callers holding users:assign_role without admin:access', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.MEMBER],
        permissions: [PERMISSIONS.USERS_ASSIGN_ROLE],
      });

      const res = await grantUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('FORBIDDEN');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.forbiddenAssign);
      expect(mockInsertUserRole).not.toHaveBeenCalled();
    });

    it('returns localized error on duplicate role assignment (23505)', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_ASSIGN_ROLE],
      });
      mockInsertUserRole.mockResolvedValue({
        error: { code: '23505', message: 'duplicate key value violates unique constraint' },
      });

      const res = await grantUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });
      expect(res.success).toBe(false);
      expect(res.code).toBe('ROLE_ALREADY_ASSIGNED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.roleAlreadyAssigned);
    });
  });

  describe('revokeUserRoleAction', () => {
    it('rejects callers lacking users:revoke_role', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.FOUNDER],
        permissions: [PERMISSIONS.USERS_READ],
      });

      const res = await revokeUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('FORBIDDEN');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.forbiddenRevoke);
      expect(mockDeleteUserRole).not.toHaveBeenCalled();
    });

    it('rejects callers holding users:revoke_role without admin:access', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.MEMBER],
        permissions: [PERMISSIONS.USERS_REVOKE_ROLE],
      });

      const res = await revokeUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('FORBIDDEN');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.forbiddenRevoke);
      expect(mockDeleteUserRole).not.toHaveBeenCalled();
    });

    it('blocks self-demotion when actor attempts to revoke their own admin role', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN, USER_ROLES.FOUNDER],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_REVOKE_ROLE],
      });

      const res = await revokeUserRoleAction({ targetUserId: ACTOR_ID, role: USER_ROLES.ADMIN, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('SELF_DEMOTION_BLOCKED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.selfDemotionBlocked);
      expect(mockDeleteUserRole).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:revoke_role',
          entityId: ACTOR_ID,
          status: 'blocked',
          metadata: expect.objectContaining({ role: USER_ROLES.ADMIN, reason: 'self_demotion' }),
        })
      );
    });

    it('blocks revoking a user’s last remaining role (minimum-1-Role invariant)', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_REVOKE_ROLE],
      });
      mockGetUserRoleIds.mockResolvedValue({ roles: [USER_ROLES.READER], error: null });

      const res = await revokeUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.READER, lang: 'es' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('LAST_ROLE_BLOCKED');
      expect(res.error).toBe(getDictionaryClient('es').admin.users.errors.lastRoleBlocked);
      expect(mockDeleteUserRole).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'blocked',
          metadata: expect.objectContaining({ reason: 'minimum_one_role' }),
        })
      );
    });

    it('pre-checks and blocks revoking admin from the last remaining administrator', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_REVOKE_ROLE],
      });
      mockGetUserRoleIds.mockResolvedValue({
        roles: [USER_ROLES.ADMIN, USER_ROLES.FOUNDER],
        error: null,
      });
      mockCountUsersWithRole.mockResolvedValue({ count: 1, error: null });

      const res = await revokeUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.ADMIN, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('LAST_ADMIN_BLOCKED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.lastAdminBlocked);
      expect(mockDeleteUserRole).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'blocked',
          metadata: expect.objectContaining({ reason: 'last_admin' }),
        })
      );
    });

    it('maps DB last-admin trigger P0001 error to localized lastAdminBlocked error', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_REVOKE_ROLE],
      });
      mockGetUserRoleIds.mockResolvedValue({
        roles: [USER_ROLES.ADMIN, USER_ROLES.FOUNDER],
        error: null,
      });
      mockCountUsersWithRole.mockResolvedValue({ count: 2, error: null });
      mockDeleteUserRole.mockResolvedValue({
        deletedCount: 0,
        error: { code: 'P0001', message: 'Cannot remove the last remaining admin role assignment.' },
      });

      const res = await revokeUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.ADMIN, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('LAST_ADMIN_BLOCKED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.lastAdminBlocked);
    });

    it('revokes a role when target holds multiple roles and invariants hold, revalidating both locales', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_REVOKE_ROLE],
      });
      mockGetUserRoleIds.mockResolvedValue({
        roles: [USER_ROLES.MEMBER, USER_ROLES.READER],
        error: null,
      });
      mockDeleteUserRole.mockResolvedValue({ deletedCount: 1, error: null });

      const res = await revokeUserRoleAction({ targetUserId: TARGET_ID, role: USER_ROLES.MEMBER, lang: 'gl' });

      expect(res).toEqual({
        success: true,
        roles: [USER_ROLES.READER],
      });
      expect(mockDeleteUserRole).toHaveBeenCalledWith(TARGET_ID, USER_ROLES.MEMBER, FAKE_CLIENT);
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/users');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/users');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autor/target-author');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autor/target-author');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:revoke_role',
          entityType: 'user',
          entityId: TARGET_ID,
          status: 'success',
          metadata: { role: USER_ROLES.MEMBER },
        })
      );
    });
  });

  describe('deleteUserAction', () => {
    it('rejects unauthenticated callers', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({ user: null, profile: null, roles: [], permissions: [] });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('UNAUTHORIZED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.errors.unauthorized);
      expect(mockDeleteAuthUserAsAdmin).not.toHaveBeenCalled();
    });

    it('rejects callers lacking users:delete and emits a blocked log', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.FOUNDER],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ],
      });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'es' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('FORBIDDEN');
      expect(res.error).toBe(getDictionaryClient('es').admin.users.deleteErrors.forbidden);
      expect(mockDeleteAuthUserAsAdmin).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityType: 'user',
          entityId: TARGET_ID,
          status: 'blocked',
          metadata: { reason: 'forbidden' },
        })
      );
    });

    it('rejects callers holding users:delete without admin:access', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.MEMBER],
        permissions: [PERMISSIONS.USERS_DELETE],
      });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('FORBIDDEN');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.deleteErrors.forbidden);
      expect(mockDeleteAuthUserAsAdmin).not.toHaveBeenCalled();
    });

    it('blocks self-deletion with localized error and blocked log', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE],
      });

      const res = await deleteUserAction({ targetUserId: ACTOR_ID, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('SELF_DELETION_BLOCKED');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.deleteErrors.selfDeletionBlocked);
      expect(mockDeleteAuthUserAsAdmin).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityId: ACTOR_ID,
          status: 'blocked',
          metadata: { reason: 'self_deletion' },
        })
      );
    });

    it('blocks deletion when target user owns publications in any status and reports exact count', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE],
      });
      mockCountUserPublications.mockResolvedValue({ count: 3, error: null });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('HAS_PUBLICATIONS_BLOCKED');
      expect(res.publicationCount).toBe(3);
      expect(res.error).toBe(
        getDictionaryClient('gl').admin.users.deleteErrors.hasPublicationsBlocked.replace('{count}', '3')
      );
      expect(mockDeleteAuthUserAsAdmin).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityId: TARGET_ID,
          status: 'blocked',
          metadata: { reason: 'has_publications', publicationCount: 3 },
        })
      );
    });

    it('blocks deletion when target user is the last remaining admin', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE],
      });
      mockCountUserPublications.mockResolvedValue({ count: 0, error: null });
      mockIsLastAdminUser.mockResolvedValue({ isLastAdmin: true, error: null });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'es' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('LAST_ADMIN_BLOCKED');
      expect(res.error).toBe(getDictionaryClient('es').admin.users.deleteErrors.lastAdminBlocked);
      expect(mockDeleteAuthUserAsAdmin).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityId: TARGET_ID,
          status: 'blocked',
          metadata: { reason: 'last_admin' },
        })
      );
    });

    it('deletes eligible 0-publication user via Auth Admin wrapper, sweeps avatars via RLS client, logs success, and revalidates both locales', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE, PERMISSIONS.MEDIA_DELETE_ANY],
      });
      mockCountUserPublications.mockResolvedValue({ count: 0, error: null });
      mockIsLastAdminUser.mockResolvedValue({ isLastAdmin: false, error: null });
      mockGetUserAvatarUrl.mockResolvedValue({
        avatarUrl: 'https://cdn.example/media/profiles/legacy/avatar.webp',
        error: null,
      });
      mockDeleteAuthUserAsAdmin.mockResolvedValue({ ok: true, actorId: ACTOR_ID });
      mockSweepUserAvatarStorageFolder.mockResolvedValue({ ok: true, removedCount: 2, warnings: [] });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'gl' });

      expect(res).toEqual({ success: true });
      expect(mockDeleteAuthUserAsAdmin).toHaveBeenCalledWith(TARGET_ID);
      expect(mockSweepUserAvatarStorageFolder).toHaveBeenCalledWith(
        FAKE_CLIENT,
        TARGET_ID,
        'https://cdn.example/media/profiles/legacy/avatar.webp'
      );
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/users');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/users');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autor/target-author');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autor/target-author');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/comments');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/comments');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityType: 'user',
          entityId: TARGET_ID,
          status: 'success',
          metadata: expect.objectContaining({ storageRemovedCount: 2, storageSweepOk: true }),
        })
      );
    });

    it('keeps deletion successful when best-effort Storage sweep fails or throws', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE],
      });
      mockCountUserPublications.mockResolvedValue({ count: 0, error: null });
      mockIsLastAdminUser.mockResolvedValue({ isLastAdmin: false, error: null });
      mockGetUserAvatarUrl.mockResolvedValue({ avatarUrl: null, error: null });
      mockDeleteAuthUserAsAdmin.mockResolvedValue({ ok: true, actorId: ACTOR_ID });
      mockSweepUserAvatarStorageFolder.mockRejectedValue(new Error('Storage timeout'));

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'gl' });

      expect(res).toEqual({ success: true });
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/users');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityId: TARGET_ID,
          status: 'success',
          metadata: expect.objectContaining({
            storageSweepOk: false,
            storageWarnings: ['Storage timeout'],
          }),
        })
      );
    });

    it('does not sweep storage and logs error when Auth Admin deletion fails', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: ACTOR_ID },
        roles: [USER_ROLES.ADMIN],
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_DELETE],
      });
      mockCountUserPublications.mockResolvedValue({ count: 0, error: null });
      mockIsLastAdminUser.mockResolvedValue({ isLastAdmin: false, error: null });
      mockGetUserAvatarUrl.mockResolvedValue({ avatarUrl: null, error: null });
      mockDeleteAuthUserAsAdmin.mockResolvedValue({
        ok: false,
        code: 'AUTH_ADMIN_ERROR',
        message: 'Database error deleting user',
      });

      const res = await deleteUserAction({ targetUserId: TARGET_ID, lang: 'gl' });

      expect(res.success).toBe(false);
      expect(res.code).toBe('AUTH_ADMIN_ERROR');
      expect(res.error).toBe(getDictionaryClient('gl').admin.users.deleteErrors.unexpectedError);
      expect(mockSweepUserAvatarStorageFolder).not.toHaveBeenCalled();
      expect(mockRevalidatePath).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ACTOR_ID,
          action: 'users:delete',
          entityId: TARGET_ID,
          status: 'error',
        })
      );
    });
  });
});
