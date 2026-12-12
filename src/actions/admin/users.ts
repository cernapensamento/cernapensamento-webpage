'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminPermission } from './auth';
import { createClient } from '@/lib/supabase/server';
import {
  PERMISSIONS,
  VALID_ROLE_SET,
  type UserRoleValue,
} from '@/lib/db/schema';
import {
  countUserPublications,
  countUsersWithRole,
  deleteUserRole,
  getUserAvatarUrl,
  getUserRoleIds,
  getUserSlug,
  insertUserRole,
  isLastAdminUser,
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

interface RevalidateAdminUsersOptions {
  includeHome?: boolean;
  includePublicAuthors?: boolean;
  includeAdminComments?: boolean;
  authorSlug?: string | null;
}

function revalidateAdminUsersPaths(options: RevalidateAdminUsersOptions = {}): void {
  const slug = options.authorSlug?.trim() || null;
  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}/admin/users`);
    if (options.includeHome) {
      revalidatePath(`/${loc}`);
    }
    if (options.includePublicAuthors) {
      revalidatePath(`/${loc}/autores`);
      if (slug) {
        revalidatePath(`/${loc}/autor/${slug}`);
      }
    }
    if (options.includeAdminComments) {
      revalidatePath(`/${loc}/admin/comments`);
    }
  }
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

  const auth = await requireAdminPermission(PERMISSIONS.USERS_ASSIGN_ROLE);
  if (!auth.ok) {
    if (auth.code === 'FORBIDDEN') {
      logAdminAction({
        actorId: auth.user.id,
        action: PERMISSIONS.USERS_ASSIGN_ROLE,
        entityType: 'user',
        entityId: input?.targetUserId?.trim() ?? '',
        status: 'blocked',
        metadata: { role: input?.role, reason: 'forbidden' },
      });
    }
    return {
      success: false,
      code: auth.code,
      error: auth.code === 'UNAUTHORIZED' ? errors.unauthorized : errors.forbiddenAssign,
    };
  }
  const { user } = auth;

  const targetUserId = input?.targetUserId?.trim() ?? '';
  const role = input?.role;
  if (!isValidUuid(targetUserId) || !VALID_ROLE_SET.has(role)) {
    return { success: false, code: 'INVALID_INPUT', error: errors.invalidInput };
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

  const [{ roles }, { slug: authorSlug }] = await Promise.all([
    getUserRoleIds(targetUserId, supabase),
    getUserSlug(targetUserId, supabase),
  ]);

  logAdminAction({
    actorId: user.id,
    action: PERMISSIONS.USERS_ASSIGN_ROLE,
    entityType: 'user',
    entityId: targetUserId,
    status: 'success',
    metadata: { role },
  });

  revalidateAdminUsersPaths({
    includeHome: true,
    includePublicAuthors: true,
    authorSlug,
  });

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

  const auth = await requireAdminPermission(PERMISSIONS.USERS_REVOKE_ROLE);
  if (!auth.ok) {
    if (auth.code === 'FORBIDDEN') {
      logAdminAction({
        actorId: auth.user.id,
        action: PERMISSIONS.USERS_REVOKE_ROLE,
        entityType: 'user',
        entityId: input?.targetUserId?.trim() ?? '',
        status: 'blocked',
        metadata: { role: input?.role, reason: 'forbidden' },
      });
    }
    return {
      success: false,
      code: auth.code,
      error: auth.code === 'UNAUTHORIZED' ? errors.unauthorized : errors.forbiddenRevoke,
    };
  }
  const { user } = auth;

  const targetUserId = input?.targetUserId?.trim() ?? '';
  const role = input?.role;
  if (!isValidUuid(targetUserId) || !VALID_ROLE_SET.has(role)) {
    return { success: false, code: 'INVALID_INPUT', error: errors.invalidInput };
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
  const { slug: authorSlug } = await getUserSlug(targetUserId, supabase);

  logAdminAction({
    actorId: user.id,
    action: PERMISSIONS.USERS_REVOKE_ROLE,
    entityType: 'user',
    entityId: targetUserId,
    status: 'success',
    metadata: { role },
  });

  revalidateAdminUsersPaths({
    includeHome: true,
    includePublicAuthors: true,
    authorSlug,
  });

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

  const auth = await requireAdminPermission(PERMISSIONS.USERS_DELETE);
  if (!auth.ok) {
    if (auth.code === 'FORBIDDEN') {
      logAdminAction({
        actorId: auth.user.id,
        action: PERMISSIONS.USERS_DELETE,
        entityType: 'user',
        entityId: input?.targetUserId?.trim() ?? '',
        status: 'blocked',
        metadata: { reason: 'forbidden' },
      });
    }
    return {
      success: false,
      code: auth.code,
      error: auth.code === 'UNAUTHORIZED' ? baseErrors.unauthorized : deleteErrors.forbidden,
    };
  }
  const { user } = auth;

  const targetUserId = input?.targetUserId?.trim() ?? '';
  if (!isValidUuid(targetUserId)) {
    return { success: false, code: 'INVALID_INPUT', error: baseErrors.invalidInput };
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

  // (b) Last-admin pre-check via SECURITY DEFINER RPC (works for narrow users:delete roles without users:read)
  const { isLastAdmin, error: lastAdminError } = await isLastAdminUser(targetUserId, supabase);
  if (lastAdminError) {
    logAdminAction({
      actorId: user.id,
      action: PERMISSIONS.USERS_DELETE,
      entityType: 'user',
      entityId: targetUserId,
      status: 'error',
      metadata: { step: 'check_last_admin', code: lastAdminError.code },
    });
    return { success: false, code: 'DB_ERROR', error: deleteErrors.unexpectedError };
  }

  if (isLastAdmin) {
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

  // Capture legacy avatar URL and author slug before deletion cascades public.users
  const [{ avatarUrl }, { slug: authorSlug }] = await Promise.all([
    getUserAvatarUrl(targetUserId, supabase),
    getUserSlug(targetUserId, supabase),
  ]);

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

  revalidateAdminUsersPaths({
    includePublicAuthors: true,
    includeAdminComments: true,
    authorSlug,
  });

  return { success: true };
}
