import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, hasPermission, type PermissionValue } from '@/lib/db/schema';

type AuthenticatedUser = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedUser>>['user']
>;

export type AdminAuthResult =
  | {
      ok: true;
      user: AuthenticatedUser;
      permissions: readonly (PermissionValue | string)[];
    }
  | { ok: false; code: 'UNAUTHORIZED' }
  | { ok: false; code: 'FORBIDDEN'; user: AuthenticatedUser };

/**
 * Verifies the caller is authenticated and holds both `PERMISSIONS.ADMIN_ACCESS`
 * and the requested `permission`.
 */
export async function requireAdminPermission(
  permission: PermissionValue
): Promise<AdminAuthResult> {
  const { user, permissions } = await getAuthenticatedUser();
  if (!user) {
    return { ok: false, code: 'UNAUTHORIZED' };
  }
  if (
    !hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS) ||
    !hasPermission(permissions, permission)
  ) {
    return { ok: false, code: 'FORBIDDEN', user };
  }
  return { ok: true, user, permissions: permissions ?? [] };
}
