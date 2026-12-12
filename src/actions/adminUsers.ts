'use server';

import { revalidatePath } from 'next/cache';
import { getAuthenticatedUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import {
  PERMISSIONS,
  VALID_ROLE_SET,
  hasPermission,
  type UserRoleValue,
} from '@/lib/db/schema';
import {
  countUsersWithRole,
  deleteUserRole,
  getUserRoleIds,
  insertUserRole,
  isProtectedAdminRole,
  sortUserRoles,
} from '@/lib/db/queries/adminUsers';
import { logAdminAction } from '@/lib/admin/logger';
import { getDictionary } from '@/dictionaries';
import { i18n, resolveLocale } from '@/i18n-config';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function isLastAdminTriggerError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'P0001' && /last remaining admin/i.test(error.message ?? '');
}

/**
 * Grants a canonical Role to a target user.
 * Enforces `users:assign_role`, emits structured admin logs, and revalidates `/[lang]/admin/users`.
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
  if (!UUID_REGEX.test(targetUserId) || !VALID_ROLE_SET.has(role)) {
    return { success: false, code: 'INVALID_INPUT', error: errors.invalidInput };
  }

  if (!hasPermission(permissions, PERMISSIONS.USERS_ASSIGN_ROLE)) {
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
 * - `users:revoke_role` permission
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
  if (!UUID_REGEX.test(targetUserId) || !VALID_ROLE_SET.has(role)) {
    return { success: false, code: 'INVALID_INPUT', error: errors.invalidInput };
  }

  if (!hasPermission(permissions, PERMISSIONS.USERS_REVOKE_ROLE)) {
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
