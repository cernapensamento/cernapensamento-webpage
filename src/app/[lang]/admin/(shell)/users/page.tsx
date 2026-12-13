import { notFound } from 'next/navigation';
import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, USER_ROLES, hasPermission } from '@/lib/db/schema';
import { countUsersWithRole, getAdminUsers } from '@/lib/db/queries/adminUsers';
import { ADMIN_SECTIONS, canAccessAdminSection } from '@/lib/admin/navigation';
import {
  ADMIN_PAGE_SIZES,
  ADMIN_QUERY_KEYS,
  parseAdminSearchParams,
  type RawSearchParams,
} from '@/lib/admin/searchParams';
import { resolveLocale } from '@/i18n-config';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import AdminUsersTable from '@/components/admin/AdminUsersTable';

interface AdminUsersPageProps {
  params: Promise<{ lang: string }>;
  searchParams: Promise<RawSearchParams>;
}

const ROLE_FILTER_VALUES = Object.values(USER_ROLES);
const SUBSCRIBED_FILTER_VALUES = ['true', 'false'] as const;

export default async function AdminUsersPage({ params, searchParams }: AdminUsersPageProps) {
  const [{ user, permissions }, resolvedParams, resolvedSearchParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
    searchParams,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);

  if (!hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS)) {
    notFound();
  }

  if (!user || !canAccessAdminSection(permissions, ADMIN_SECTIONS.USERS)) {
    return <AdminAccessDenied lang={lang} />;
  }

  const parsed = parseAdminSearchParams(resolvedSearchParams, {
    filters: {
      [ADMIN_QUERY_KEYS.ROLE]: ROLE_FILTER_VALUES,
      [ADMIN_QUERY_KEYS.SUBSCRIBED]: SUBSCRIBED_FILTER_VALUES,
    },
  });

  const newsletterSubscribed =
    parsed.filters[ADMIN_QUERY_KEYS.SUBSCRIBED] === 'true'
      ? true
      : parsed.filters[ADMIN_QUERY_KEYS.SUBSCRIBED] === 'false'
        ? false
        : undefined;

  const canAssignRole = hasPermission(permissions, PERMISSIONS.USERS_ASSIGN_ROLE);
  const canRevokeRole = hasPermission(permissions, PERMISSIONS.USERS_REVOKE_ROLE);
  const canDeleteUser = hasPermission(permissions, PERMISSIONS.USERS_DELETE);

  const [usersResult, adminCountResult] = await Promise.all([
    getAdminUsers({
      search: parsed.q,
      role: parsed.filters[ADMIN_QUERY_KEYS.ROLE],
      newsletterSubscribed,
      page: parsed.page,
      pageSize: ADMIN_PAGE_SIZES.USERS,
    }),
    canDeleteUser ? countUsersWithRole(USER_ROLES.ADMIN) : Promise.resolve(null),
  ]);

  const adminCount =
    adminCountResult && !adminCountResult.error ? adminCountResult.count : undefined;

  return (
    <AdminUsersTable
      lang={lang}
      usersResult={usersResult}
      currentUserId={user.id}
      canAssignRole={canAssignRole}
      canRevokeRole={canRevokeRole}
      canDeleteUser={canDeleteUser}
      adminCount={adminCount}
    />
  );
}
