import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, hasPermission } from '@/lib/db/schema';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AuthAdminErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INVALID_INPUT'
  | 'SELF_DELETION_BLOCKED'
  | 'CONFIG_MISSING'
  | 'AUTH_ADMIN_ERROR';

export type AuthAdminDeleteResult =
  | { ok: true; actorId: string }
  | { ok: false; code: AuthAdminErrorCode; message: string; status?: number };

/**
 * Isolated server-only Auth Admin wrapper (ADR 0004).
 *
 * Encapsulates `SUPABASE_SERVICE_ROLE_KEY` exclusively for `auth.admin.deleteUser`
 * and explicitly re-verifies the caller's authenticated session, `users:delete`
 * permission, and self-deletion guard before every Service Role invocation.
 */
export async function deleteAuthUserAsAdmin(
  targetUserId: string
): Promise<AuthAdminDeleteResult> {
  const { user, permissions } = await getAuthenticatedUser();
  if (!user) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required for Auth Admin operations.',
    };
  }

  if (!hasPermission(permissions, PERMISSIONS.USERS_DELETE)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'Caller lacks required users:delete permission.',
    };
  }

  const normalizedTargetId = targetUserId?.trim() ?? '';
  if (!UUID_REGEX.test(normalizedTargetId)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Invalid target user identifier.',
    };
  }

  if (user.id === normalizedTargetId) {
    return {
      ok: false,
      code: 'SELF_DELETION_BLOCKED',
      message: 'Administrators cannot delete their own account.',
    };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return {
      ok: false,
      code: 'CONFIG_MISSING',
      message: 'Supabase Auth Admin environment configuration is missing.',
    };
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { error } = await serviceClient.auth.admin.deleteUser(normalizedTargetId);
    if (error) {
      return {
        ok: false,
        code: 'AUTH_ADMIN_ERROR',
        message: error.message || 'Auth Admin deleteUser failed.',
        status: error.status,
      };
    }

    return { ok: true, actorId: user.id };
  } catch (err) {
    return {
      ok: false,
      code: 'AUTH_ADMIN_ERROR',
      message: err instanceof Error ? err.message : 'Unexpected Auth Admin error.',
    };
  }
}
