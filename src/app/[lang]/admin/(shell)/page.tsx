import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, hasPermission } from '@/lib/db/schema';
import { resolveFirstPermittedAdminPath } from '@/lib/admin/navigation';
import { resolveLocale } from '@/i18n-config';
import AdminEmptySectionsState from '@/components/admin/AdminEmptySectionsState';

interface AdminLandingPageProps {
  params: Promise<{ lang: string }>;
}

/**
 * Admin Panel landing route (`/[lang]/admin`).
 * Performs a non-permanent (307) Server Component redirect to the first permitted section
 * in canonical tab order, or renders a clean bilingual empty state when zero sections match.
 */
export default async function AdminLandingPage({ params }: AdminLandingPageProps) {
  const [{ permissions }, resolvedParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);

  if (!hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS)) {
    notFound();
  }

  const firstPermittedPath = resolveFirstPermittedAdminPath(permissions, lang);
  if (firstPermittedPath) {
    redirect(firstPermittedPath);
  }

  return <AdminEmptySectionsState lang={lang} />;
}
