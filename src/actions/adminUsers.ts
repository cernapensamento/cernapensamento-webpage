'use server';

import { revalidatePath } from 'next/cache';
import { getAuthenticatedUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import {
  PERMISSIONS,
  VALID_ROLE_SET,
  hasPermission,
  type PermissionValue,
  type UserRoleValue,
} from '@/lib/db/schema';
import {
  countUserPublications,
  countUsersWithRole,
  deleteUserRole,
  getUserAvatarUrl,
  getUserRoleIds,
  insertUserRole,
  isProtectedAdminRole,
  sortUserRoles,
} from '@/lib/db/queries/adminUsers';
import { deleteAuthUserAsAdmin } from '@/lib/supabase/authAdmin';
import { sweepUserAvatarStorageFolder } from '@/lib/storage';
import { logAdminAction } from '@/lib/admin/logger';
import { isValidUuid } from '@/lib/admin/validation';
import { getDictionary } from '@/dictionaries';
import { i18n, resolveLocale } from '@/i18n-config';

export type AdminRoleActionErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INVALID_INPUT'
  | 'SELF_DEMOTION_BLOCKED'
  | 'LAST_ROLE_BLOCKED'
  | 'LAST_ADMIN_BLOCKED'
  | 'ROLE_ALREADY_ASSIGNED'
  | 'ROLE_NOT_ASSIGNED'
  | 'DB_ERROR';

export interface AdminRoleActionResult {
  success: boolean;
  roles?: UserRoleValue[];
  error?: string;
  code?: AdminRoleActionErrorCode;
}

export interface AdminRoleMutationInput {
  targetUserId: string;
  role: UserRoleValue;
  lang?: string;
}

function revalidateAdminUsersPaths(): void {
  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}/admin/users`);
  }
}

function hasAdminUserPermission(
  permissions: readonly (PermissionValue | string)[] | null | undefined,
  required: PermissionValue
): boolean {
  return (
    hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS) &&
    hasPermission(permissions, required)
  );
}

function isLastAdminTriggerError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'P0001' && /last remaining admin/i.test(error.message ?? '');
}

/**
 * Grants a canonical Role to a target user.
 * Enforces `admin:access` + `users:assign_role`, emits structured admin logs, and revalidates `/[lang]/admin/users`.
 */
export async function grantUserRoleAction(
  input: AdminRoleMutationInput
): Promise<AdminRoleActionResult> {
  const lang = resolveLocale(input?.lang);
  const dict = await getDictionary(lang);
  const errors = dict.admin.users.errors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user) {
    return { success: false, code: 'UNAUTHORIZED', error: errors.unauthorized };
  }

  const targetUserId = input?.targetUserId?.trim() ?? '';
  const role = input?.role;
  if (!isValidUuid(targetUserId) || !VALID_ROLE_SET.has(role)) {
    return { success: false, code: 'INVALID_INPUT', error: errors.invalidInput };
  }

  if (!hasAdminUserPermission(permissions, PERMISSIONS.USERS_ASSIGN_ROLE)) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_ASSIGN_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { role, reason: 'forbidden' },
    });
    return { success: false, code: 'FORBIDDEN', error: errors.forbiddenAssign };
  }

  const supabase = await createClient();
  const { error } = await insertUserRole(targetUserId, role, supabase);

  if (error) {
    if (error.code === '23505') {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_ASSIGN_ROLE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'blocked',
        metadata: { role, reason: 'already_assigned' },
      });
      return { success: false, code: 'ROLE_ALREADY_ASSIGNED', error: errors.roleAlreadyAssigned };
    }

    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_ASSIGN_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { role, code: error.code },
    });
    return { success: false, code: 'DB_ERROR', error: errors.unexpectedError };
  }

  const { roles } = await getUserRoleIds(targetUserId, supabase);

  logAdminAction({
    actorId: user.id,
    action: PERMISSIONS.USERS_ASSIGN_ROLE,
    entityType: 'user',
    entityId: targetUserId,
    status: 'success',
    metadata: { role },
  });

  revalidateAdminUsersPaths();

  return {
    success: true,
    roles,
  };
}

/**
 * Revokes a canonical Role from a target user.
 * Enforces:
 * - `admin:access` and `users:revoke_role` permissions
 * - Self-demotion guard (`actor.id === targetUserId && role === 'admin'`)
 * - Minimum-1-Role invariant (target must retain at least 1 assigned role)
 * - Last-`admin` pre-check (backing ADR 0003's DB trigger with a localized error)
 */
export async function revokeUserRoleAction(
  input: AdminRoleMutationInput
): Promise<AdminRoleActionResult> {
  const lang = resolveLocale(input?.lang);
  const dict = await getDictionary(lang);
  const errors = dict.admin.users.errors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user) {
    return { success: false, code: 'UNAUTHORIZED', error: errors.unauthorized };
  }

  const targetUserId = input?.targetUserId?.trim() ?? '';
  const role = input?.role;
  if (!isValidUuid(targetUserId) || !VALID_ROLE_SET.has(role)) {
    return { success: false, code: 'INVALID_INPUT', error: errors.invalidInput };
  }

  if (!hasAdminUserPermission(permissions, PERMISSIONS.USERS_REVOKE_ROLE)) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_REVOKE_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { role, reason: 'forbidden' },
    });
    return { success: false, code: 'FORBIDDEN', error: errors.forbiddenRevoke };
  }

  // Self-demotion guard
  if (user.id === targetUserId && isProtectedAdminRole(role)) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_REVOKE_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { role, reason: 'self_demotion' },
    });
    return { success: false, code: 'SELF_DEMOTION_BLOCKED', error: errors.selfDemotionBlocked };
  }

  const supabase = await createClient();
  const { roles: currentRoles, error: rolesError } = await getUserRoleIds(targetUserId, supabase);
  if (rolesError) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_REVOKE_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { role, code: rolesError.code },
    });
    return { success: false, code: 'DB_ERROR', error: errors.unexpectedError };
  }

  if (!currentRoles.includes(role)) {
    return { success: false, code: 'ROLE_NOT_ASSIGNED', error: errors.roleNotAssigned };
  }

  // Minimum-1-Role invariant
  if (currentRoles.length <= 1) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_REVOKE_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { role, reason: 'minimum_one_role' },
    });
    return { success: false, code: 'LAST_ROLE_BLOCKED', error: errors.lastRoleBlocked };
  }

  // Last-admin pre-check
  if (isProtectedAdminRole(role)) {
    const { count: adminCount, error: countError } = await countUsersWithRole(role, supabase);
    if (countError) {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_REVOKE_ROLE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'error',
        metadata: { role, code: countError.code },
      });
      return { success: false, code: 'DB_ERROR', error: errors.unexpectedError };
    }

    if (adminCount <= 1) {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_REVOKE_ROLE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'blocked',
        metadata: { role, reason: 'last_admin' },
      });
      return { success: false, code: 'LAST_ADMIN_BLOCKED', error: errors.lastAdminBlocked };
    }
  }

  const { deletedCount, error: deleteError } = await deleteUserRole(targetUserId, role, supabase);
  if (deleteError) {
    if (isLastAdminTriggerError(deleteError)) {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_REVOKE_ROLE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'blocked',
        metadata: { role, reason: 'last_admin_db_trigger' },
      });
      return { success: false, code: 'LAST_ADMIN_BLOCKED', error: errors.lastAdminBlocked };
    }

    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_REVOKE_ROLE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { role, code: deleteError.code },
    });
    return { success: false, code: 'DB_ERROR', error: errors.unexpectedError };
  }

  if (deletedCount === 0) {
    return { success: false, code: 'ROLE_NOT_ASSIGNED', error: errors.roleNotAssigned };
  }

  const updatedRoles = sortUserRoles(currentRoles.filter((r) => r !== role));

  logAdminAction({
    actorId: user.id,
    action: PERMISSIONS.USERS_REVOKE_ROLE,
    entityType: 'user',
    entityId: targetUserId,
    status: 'success',
    metadata: { role },
  });

  revalidateAdminUsersPaths();

  return {
    success: true,
    roles: updatedRoles,
  };
}

export type AdminDeleteUserErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INVALID_INPUT'
  | 'SELF_DELETION_BLOCKED'
  | 'HAS_PUBLICATIONS_BLOCKED'
  | 'LAST_ADMIN_BLOCKED'
  | 'CONFIG_MISSING'
  | 'AUTH_ADMIN_ERROR'
  | 'DB_ERROR';

export interface AdminDeleteUserInput {
  targetUserId: string;
  lang?: string;
}

export interface AdminDeleteUserResult {
  success: boolean;
  error?: string;
  code?: AdminDeleteUserErrorCode;
  publicationCount?: number;
}

/**
 * Deletes an eligible user account (0 publications) via the isolated server-only
 * Auth Admin wrapper, then runs a best-effort Storage sweep of `users/{userId}/`
 * (and any owned legacy avatar URL) using the authenticated admin's RLS client.
 */
export async function deleteUserAction(
  input: AdminDeleteUserInput
): Promise<AdminDeleteUserResult> {
  const lang = resolveLocale(input?.lang);
  const dict = await getDictionary(lang);
  const baseErrors = dict.admin.users.errors;
  const deleteErrors = dict.admin.users.deleteErrors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user) {
    return { success: false, code: 'UNAUTHORIZED', error: baseErrors.unauthorized };
  }

  const targetUserId = input?.targetUserId?.trim() ?? '';
  if (!isValidUuid(targetUserId)) {
    return { success: false, code: 'INVALID_INPUT', error: baseErrors.invalidInput };
  }

  if (!hasAdminUserPermission(permissions, PERMISSIONS.USERS_DELETE)) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { reason: 'forbidden' },
    });
    return { success: false, code: 'FORBIDDEN', error: deleteErrors.forbidden };
  }

  // (a) Self-deletion guard
  if (user.id === targetUserId) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { reason: 'self_deletion' },
    });
    return {
      success: false,
      code: 'SELF_DELETION_BLOCKED',
      error: deleteErrors.selfDeletionBlocked,
    };
  }

  const supabase = await createClient();

  // (c) Publication ownership pre-check (any status: draft, in_review, published)
  const { count: publicationCount, error: pubCountError } = await countUserPublications(
    targetUserId,
    supabase
  );
  if (pubCountError) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { step: 'count_publications', code: pubCountError.code },
    });
    return { success: false, code: 'DB_ERROR', error: deleteErrors.unexpectedError };
  }

  if (publicationCount > 0) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'blocked',
      metadata: { reason: 'has_publications', publicationCount },
    });
    return {
      success: false,
      code: 'HAS_PUBLICATIONS_BLOCKED',
      publicationCount,
      error: deleteErrors.hasPublicationsBlocked.replace('{count}', String(publicationCount)),
    };
  }

  // (b) Last-admin pre-check
  const { roles: targetRoles, error: rolesError } = await getUserRoleIds(targetUserId, supabase);
  if (rolesError) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { step: 'get_target_roles', code: rolesError.code },
    });
    return { success: false, code: 'DB_ERROR', error: deleteErrors.unexpectedError };
  }

  const targetAdminRole = targetRoles.find((r) => isProtectedAdminRole(r));
  if (targetAdminRole) {
    const { count: adminCount, error: adminCountError } = await countUsersWithRole(
      targetAdminRole,
      supabase
    );
    if (adminCountError) {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_DELETE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'error',
        metadata: { step: 'count_admins', code: adminCountError.code },
      });
      return { success: false, code: 'DB_ERROR', error: deleteErrors.unexpectedError };
    }

    if (adminCount <= 1) {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_DELETE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'blocked',
        metadata: { reason: 'last_admin' },
      });
      return {
        success: false,
        code: 'LAST_ADMIN_BLOCKED',
        error: deleteErrors.lastAdminBlocked,
      };
    }
  }

  // Capture legacy avatar URL before deletion cascades public.users
  const { avatarUrl } = await getUserAvatarUrl(targetUserId, supabase);

  // Invoke isolated server-only Auth Admin wrapper (re-verifies session + users:delete)
  const authResult = await deleteAuthUserAsAdmin(targetUserId);
  if (!authResult.ok) {
    if (authResult.code === 'CONFIG_MISSING') {
      logAdminAction({
        actorId: user.id,
        action: PERMISSIONS.USERS_DELETE,
        entityType: 'user',
        entityId: targetUserId,
        status: 'error',
        metadata: { code: authResult.code },
      });
      return {
        success: false,
        code: 'CONFIG_MISSING',
        error: deleteErrors.configMissing,
      };
    }

    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { code: authResult.code, status: authResult.status },
    });
    return {
      success: false,
      code: 'AUTH_ADMIN_ERROR',
      error: deleteErrors.unexpectedError,
    };
  }

  // Best-effort Storage sweep via authenticated admin's RLS client (media:delete_any)
  let storageRemovedCount = 0;
  let storageSweepOk = true;
  let storageWarnings: string[] = [];

  try {
    const sweepResult = await sweepUserAvatarStorageFolder(supabase, targetUserId, avatarUrl);
    storageRemovedCount = sweepResult.removedCount;
    storageSweepOk = sweepResult.ok;
    storageWarnings = sweepResult.warnings;
  } catch (err) {
    storageSweepOk = false;
    storageWarnings = [err instanceof Error ? err.message : String(err)];
  }

  logAdminAction({
    actorId: user.id,
    action: PERMISSIONS.USERS_DELETE,
    entityType: 'user',
    entityId: targetUserId,
    status: 'success',
    metadata: {
      storageRemovedCount,
      storageSweepOk,
      ...(storageWarnings.length > 0 ? { storageWarnings } : {}),
    },
  });

  revalidateAdminUsersPaths();

  return { success: true };
}
