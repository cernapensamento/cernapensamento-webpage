'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import { resolveRoleLabel, type UserRoleValue } from '@/lib/db/schema';
import type { AdminUserListItem, AdminUsersPageResult } from '@/lib/db/types';
import {
  CANONICAL_ROLE_DISPLAY_ORDER,
  isProtectedAdminRole,
} from '@/lib/db/queries/adminUsers';
import {
  ADMIN_QUERY_KEYS,
  buildAdminPageHref,
  buildAdminQueryString,
} from '@/lib/admin/searchParams';
import {
  deleteUserAction,
  grantUserRoleAction,
  revokeUserRoleAction,
} from '@/actions/adminUsers';
import AdminSearchBar from './AdminSearchBar';
import AdminConfirmModal, { type AdminConfirmImpactItem } from './AdminConfirmModal';

export interface AdminUsersTableProps {
  lang: Locale;
  usersResult: AdminUsersPageResult;
  currentUserId: string;
  canAssignRole: boolean;
  canRevokeRole: boolean;
  canDeleteUser?: boolean;
  adminCount?: number;
  /** Optional hook for additional per-row actions. */
  renderRowActions?: (user: AdminUserListItem) => React.ReactNode;
}

interface PendingRoleChange {
  kind: 'grant' | 'revoke';
  user: AdminUserListItem;
  role: UserRoleValue;
  blockedReason?: string | null;
}

interface PendingUserDeletion {
  user: AdminUserListItem;
  blockedReason?: string | null;
}

function formatDateTime(value: string | null, lang: Locale, fallback: string): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat(lang === 'gl' ? 'gl-ES' : 'es-ES', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return value;
  }
}

function formatShortDate(value: string | null, lang: Locale, fallback: string): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat(lang === 'gl' ? 'gl-ES' : 'es-ES', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(date);
  } catch {
    return value;
  }
}

function getUserInitials(name: string, email: string): string {
  const source = name.trim() || email.trim() || '?';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function AdminUsersTable({
  lang,
  usersResult,
  currentUserId,
  canAssignRole,
  canRevokeRole,
  canDeleteUser = false,
  adminCount,
  renderRowActions,
}: AdminUsersTableProps) {
  const dict = getDictionaryClient(lang);
  const t = dict.admin.users;
  const paginationDict = dict.admin.pagination;

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [users, setUsers] = useState<AdminUserListItem[]>(usersResult.items);
  const [prevItems, setPrevItems] = useState<AdminUserListItem[]>(usersResult.items);
  if (prevItems !== usersResult.items) {
    setPrevItems(usersResult.items);
    setUsers(usersResult.items);
  }

  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [openAddMenuUserId, setOpenAddMenuUserId] = useState<string | null>(null);
  const [pendingChange, setPendingChange] = useState<PendingRoleChange | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<PendingUserDeletion | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const addMenuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openAddMenuUserId) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        addMenuContainerRef.current &&
        !addMenuContainerRef.current.contains(event.target as Node)
      ) {
        setOpenAddMenuUserId(null);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenAddMenuUserId(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openAddMenuUserId]);

  const activeRoleFilter = searchParams.get(ADMIN_QUERY_KEYS.ROLE) ?? '';
  const activeSubscribedFilter = searchParams.get(ADMIN_QUERY_KEYS.SUBSCRIBED) ?? '';

  const updateFilterParam = (key: string, value: string) => {
    const query = buildAdminQueryString(
      searchParams,
      { [key]: value || null },
      { resetPagination: true }
    );
    const nextHref = query ? `${pathname}?${query}` : pathname;
    router.replace(nextHref, { scroll: false });
  };

  const requestGrantRole = (user: AdminUserListItem, role: UserRoleValue) => {
    setOpenAddMenuUserId(null);
    setModalError(null);
    setPendingChange({
      kind: 'grant',
      user,
      role,
    });
  };

  const requestRevokeRole = (user: AdminUserListItem, role: UserRoleValue) => {
    setOpenAddMenuUserId(null);
    setModalError(null);

    let blockedReason: string | null = null;
    if (user.id === currentUserId && isProtectedAdminRole(role)) {
      blockedReason = t.errors.selfDemotionBlocked;
    } else if (user.roles.length <= 1) {
      blockedReason = t.errors.lastRoleBlocked;
    }

    setPendingChange({
      kind: 'revoke',
      user,
      role,
      blockedReason,
    });
  };

  const handleConfirmRoleChange = async () => {
    if (!pendingChange || pendingChange.blockedReason) return;
    setIsMutating(true);
    setModalError(null);

    try {
      const result =
        pendingChange.kind === 'grant'
          ? await grantUserRoleAction({
              targetUserId: pendingChange.user.id,
              role: pendingChange.role,
              lang,
            })
          : await revokeUserRoleAction({
              targetUserId: pendingChange.user.id,
              role: pendingChange.role,
              lang,
            });

      if (!result.success) {
        setModalError(result.error ?? t.errors.unexpectedError);
        return;
      }

      if (result.roles) {
        const updatedRoles = result.roles;
        setUsers((prev) =>
          prev.map((item) =>
            item.id === pendingChange.user.id ? { ...item, roles: updatedRoles } : item
          )
        );
      }

      const roleLabel = resolveRoleLabel(pendingChange.role, t.roles);
      const displayName = pendingChange.user.full_name || pendingChange.user.email || t.noName;
      const successTemplate =
        pendingChange.kind === 'grant'
          ? t.roleManagement.grantSuccess
          : t.roleManagement.revokeSuccess;
      setStatusMessage(
        successTemplate.replace('{role}', roleLabel).replace('{name}', displayName)
      );
      setPendingChange(null);
      router.refresh();
    } catch {
      setModalError(t.errors.unexpectedError);
    } finally {
      setIsMutating(false);
    }
  };

  const requestDeleteUser = (user: AdminUserListItem) => {
    setOpenAddMenuUserId(null);
    setDeleteModalError(null);

    const totalPubs = user.draft_count + user.in_review_count + user.published_count;
    const isLastAdmin =
      user.roles.some((r) => isProtectedAdminRole(r)) &&
      typeof adminCount === 'number' &&
      adminCount <= 1;

    let blockedReason: string | null = null;
    if (user.id === currentUserId) {
      blockedReason = t.deleteErrors.selfDeletionBlocked;
    } else if (totalPubs > 0) {
      blockedReason = t.deleteErrors.hasPublicationsBlocked.replace('{count}', String(totalPubs));
    } else if (isLastAdmin) {
      blockedReason = t.deleteErrors.lastAdminBlocked;
    }

    setPendingDeletion({
      user,
      blockedReason,
    });
  };

  const handleConfirmDeleteUser = async () => {
    if (!pendingDeletion || pendingDeletion.blockedReason) return;
    setIsDeleting(true);
    setDeleteModalError(null);

    try {
      const result = await deleteUserAction({
        targetUserId: pendingDeletion.user.id,
        lang,
      });

      if (!result.success) {
        setDeleteModalError(result.error ?? t.deleteErrors.unexpectedError);
        return;
      }

      const deletedId = pendingDeletion.user.id;
      const displayName = pendingDeletion.user.full_name || pendingDeletion.user.email || t.noName;
      setUsers((prev) => prev.filter((item) => item.id !== deletedId));
      setExpandedUserId((prev) => (prev === deletedId ? null : prev));
      setStatusMessage(t.deleteModal.success.replace('{name}', displayName));
      setPendingDeletion(null);
      router.refresh();
    } catch {
      setDeleteModalError(t.deleteErrors.unexpectedError);
    } finally {
      setIsDeleting(false);
    }
  };

  const basePath = `/${lang}/admin/users`;
  const isOutOfRange = users.length === 0 && usersResult.page > 1;
  const currentSearchParamsString = searchParams.toString();

  const pendingRoleLabel = pendingChange ? resolveRoleLabel(pendingChange.role, t.roles) : '';
  const pendingDisplayName = pendingChange
    ? pendingChange.user.full_name || pendingChange.user.email || t.noName
    : '';

  const pendingDeleteDisplayName = pendingDeletion
    ? pendingDeletion.user.full_name || pendingDeletion.user.email || t.noName
    : '';

  const pendingDeleteImpactItems: AdminConfirmImpactItem[] = pendingDeletion
    ? [
        {
          label: t.deleteModal.rolesLabel,
          value:
            pendingDeletion.user.roles.length > 0
              ? pendingDeletion.user.roles
                  .map((role) => resolveRoleLabel(role, t.roles))
                  .join(', ')
              : t.deleteModal.noRoles,
        },
        {
          label: t.deleteModal.commentsLabel,
          value: pendingDeletion.user.comments_count,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Header + Filters Toolbar */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-xl md:text-2xl font-bold text-charcoal">{t.heading}</h2>
          <span className="text-xs font-mono text-charcoal/60">
            {t.summaryCount.replace('{count}', String(usersResult.totalCount))}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <AdminSearchBar lang={lang} placeholder={t.searchPlaceholder} />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t.filters.roleLabel}
              value={activeRoleFilter}
              onChange={(e) => updateFilterParam(ADMIN_QUERY_KEYS.ROLE, e.target.value)}
              className="px-3 py-2 text-xs font-sans bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none"
            >
              <option value="">{t.filters.allRoles}</option>
              {CANONICAL_ROLE_DISPLAY_ORDER.map((role) => (
                <option key={role} value={role}>
                  {resolveRoleLabel(role, t.roles)}
                </option>
              ))}
            </select>

            <select
              aria-label={t.filters.newsletterLabel}
              value={activeSubscribedFilter}
              onChange={(e) => updateFilterParam(ADMIN_QUERY_KEYS.SUBSCRIBED, e.target.value)}
              className="px-3 py-2 text-xs font-sans bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none"
            >
              <option value="">{t.filters.newsletterAll}</option>
              <option value="true">{t.filters.newsletterSubscribed}</option>
              <option value="false">{t.filters.newsletterUnsubscribed}</option>
            </select>
          </div>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border border-gold/50 bg-gold/10 px-4 py-2.5 text-xs font-sans text-charcoal"
        >
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            aria-label={dict.admin.modal.close}
            className="text-charcoal/60 hover:text-charcoal cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* Out-of-range or Empty State */}
      {isOutOfRange ? (
        <div className="border border-lines bg-surface p-8 text-center space-y-4">
          <p className="font-sans text-sm text-charcoal/70">{paginationDict.outOfRange}</p>
          <Link
            href={buildAdminPageHref(basePath, currentSearchParamsString, 1)}
            className="inline-flex items-center px-4 py-2 border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors text-xs font-sans font-bold uppercase tracking-[0.14em]"
          >
            {paginationDict.backToFirstPage}
          </Link>
        </div>
      ) : users.length === 0 ? (
        <div className="border border-lines bg-surface p-8 text-center">
          <p className="font-sans text-sm text-charcoal/70">{paginationDict.noResults}</p>
        </div>
      ) : (
        /* Users Data Table */
        <div className="border border-lines bg-parchment overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="border-b border-lines bg-surface text-[10px] font-sans font-bold uppercase tracking-[0.16em] text-charcoal/60">
                <th className="px-4 py-3">{t.columns.user}</th>
                <th className="px-4 py-3">{t.columns.roles}</th>
                <th className="px-4 py-3">{t.columns.activity}</th>
                <th className="px-4 py-3">{t.columns.newsletter}</th>
                <th className="px-4 py-3">{t.columns.lastSignIn}</th>
                <th className="px-4 py-3 text-right">{t.columns.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lines">
              {users.map((item) => {
                const isExpanded = expandedUserId === item.id;
                const isSelf = item.id === currentUserId;
                const displayName = item.full_name || t.noName;
                const totalPubs =
                  item.draft_count + item.in_review_count + item.published_count;
                const unassignedRoles = CANONICAL_ROLE_DISPLAY_ORDER.filter(
                  (role) => !item.roles.includes(role)
                );
                const isAddMenuOpen = openAddMenuUserId === item.id;

                return (
                  <React.Fragment key={item.id}>
                    <tr className="hover:bg-surface/60 transition-colors align-middle">
                      {/* User cell */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="relative w-8 h-8 shrink-0 rounded-full overflow-hidden border border-lines bg-surface flex items-center justify-center text-[11px] font-mono font-bold text-charcoal/70">
                            {item.avatar_url ? (
                              <Image
                                src={item.avatar_url}
                                alt={displayName}
                                fill
                                sizes="32px"
                                className="object-cover"
                              />
                            ) : (
                              <span aria-hidden="true">
                                {getUserInitials(item.full_name, item.email)}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedUserId((prev) => (prev === item.id ? null : item.id))
                              }
                              className="group inline-flex items-center gap-1.5 text-left font-sans text-sm font-semibold text-charcoal hover:text-gold transition-colors cursor-pointer"
                            >
                              <span className="text-[11px] font-mono text-gold" aria-hidden="true">
                                {isExpanded ? '▾' : '▸'}
                              </span>
                              <span className="truncate">{displayName}</span>
                              {isSelf && (
                                <span className="text-[10px] font-mono uppercase tracking-wider text-gold border border-gold/40 px-1 py-0.25">
                                  {t.youBadge}
                                </span>
                              )}
                            </button>
                            <p className="text-xs font-mono text-charcoal/55 truncate">
                              {item.email}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* Roles cell */}
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.roles.map((role) => {
                            const roleLabel = resolveRoleLabel(role, t.roles);
                            if (canRevokeRole) {
                              return (
                                <button
                                  key={role}
                                  type="button"
                                  aria-label={t.roleManagement.revokeRoleAria
                                    .replace('{role}', roleLabel)
                                    .replace('{name}', displayName)}
                                  onClick={() => requestRevokeRole(item, role)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-sans font-bold uppercase tracking-wider border border-lines bg-surface text-charcoal hover:border-red-500/60 hover:text-red-700 dark:hover:text-red-300 transition-colors cursor-pointer"
                                >
                                  <span>{roleLabel}</span>
                                  <span aria-hidden="true" className="opacity-60">
                                    ×
                                  </span>
                                </button>
                              );
                            }

                            return (
                              <span
                                key={role}
                                className="inline-flex items-center px-2 py-0.5 text-[10px] font-sans font-bold uppercase tracking-wider border border-lines bg-surface text-charcoal/80"
                              >
                                {roleLabel}
                              </span>
                            );
                          })}

                          {canAssignRole && unassignedRoles.length > 0 && (
                            <div
                              className="relative"
                              ref={isAddMenuOpen ? addMenuContainerRef : undefined}
                            >
                              <button
                                type="button"
                                aria-label={t.roleManagement.addRoleAria.replace(
                                  '{name}',
                                  displayName
                                )}
                                aria-haspopup="menu"
                                aria-expanded={isAddMenuOpen}
                                title={t.roleManagement.addRoleTitle}
                                onClick={() =>
                                  setOpenAddMenuUserId((prev) =>
                                    prev === item.id ? null : item.id
                                  )
                                }
                                className="inline-flex items-center justify-center w-6 h-5 text-xs font-mono font-bold border border-dashed border-lines text-charcoal/70 hover:border-gold hover:text-gold transition-colors cursor-pointer"
                              >
                                +
                              </button>

                              {isAddMenuOpen && (
                                <div
                                  role="menu"
                                  className="absolute left-0 top-full mt-1 z-30 min-w-[140px] border border-lines bg-parchment shadow-lg py-1"
                                >
                                  {unassignedRoles.map((role) => (
                                    <button
                                      key={role}
                                      type="button"
                                      role="menuitem"
                                      onClick={() => requestGrantRole(item, role)}
                                      className="w-full text-left px-3 py-1.5 text-xs font-sans text-charcoal hover:bg-surface hover:text-gold transition-colors cursor-pointer"
                                    >
                                      {resolveRoleLabel(role, t.roles)}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Activity cell */}
                      <td className="px-4 py-3 text-xs font-mono text-charcoal/70 whitespace-nowrap">
                        <span>
                          {t.publicationsCount.replace('{count}', String(totalPubs))}
                        </span>
                        <span className="mx-1.5 text-charcoal/30">·</span>
                        <span>
                          {t.commentsCount.replace('{count}', String(item.comments_count))}
                        </span>
                      </td>

                      {/* Newsletter cell */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-sans font-bold uppercase tracking-wider border ${
                            item.newsletter_subscribed
                              ? 'border-gold/50 bg-gold/10 text-charcoal'
                              : 'border-lines bg-surface text-charcoal/50'
                          }`}
                        >
                          <span
                            className="material-symbols-outlined text-[13px]"
                            aria-hidden="true"
                          >
                            {item.newsletter_subscribed ? 'mark_email_read' : 'mail_off'}
                          </span>
                          <span>
                            {item.newsletter_subscribed ? t.newsletterYes : t.newsletterNo}
                          </span>
                        </span>
                      </td>

                      {/* Last sign-in cell */}
                      <td className="px-4 py-3 text-xs font-mono text-charcoal/65 whitespace-nowrap">
                        {formatShortDate(item.last_sign_in_at, lang, t.neverSignedIn)}
                      </td>

                      {/* Actions cell */}
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedUserId((prev) => (prev === item.id ? null : item.id))
                            }
                            className="px-2.5 py-1 text-[11px] font-sans font-bold uppercase tracking-wider border border-lines text-charcoal/70 hover:border-gold hover:text-charcoal transition-colors cursor-pointer"
                          >
                            {t.details.toggleLabel}
                          </button>
                          {canDeleteUser && (
                            <button
                              type="button"
                              aria-label={t.deleteActionAria.replace('{name}', displayName)}
                              onClick={() => requestDeleteUser(item)}
                              className="px-2.5 py-1 text-[11px] font-sans font-bold uppercase tracking-wider border border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-600 hover:border-red-600 hover:text-white transition-colors cursor-pointer"
                            >
                              {t.deleteAction}
                            </button>
                          )}
                          {renderRowActions?.(item)}
                        </div>
                      </td>
                    </tr>

                    {/* Lightweight Inline Expand Panel (zero extra server round-trips) */}
                    {isExpanded && (
                      <tr className="bg-surface/80">
                        <td colSpan={6} className="px-6 py-4">
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1 text-xs font-mono">
                              <div className="p-2.5 bg-parchment border border-lines">
                                <dt className="text-[10px] font-sans font-bold uppercase tracking-wider text-charcoal/50">
                                  {t.details.createdAt}
                                </dt>
                                <dd className="mt-1 text-charcoal">
                                  {formatDateTime(item.created_at, lang, '—')}
                                </dd>
                              </div>
                              <div className="p-2.5 bg-parchment border border-lines">
                                <dt className="text-[10px] font-sans font-bold uppercase tracking-wider text-charcoal/50">
                                  {t.details.lastSignInAt}
                                </dt>
                                <dd className="mt-1 text-charcoal">
                                  {formatDateTime(item.last_sign_in_at, lang, t.neverSignedIn)}
                                </dd>
                              </div>
                              <div className="p-2.5 bg-parchment border border-lines">
                                <dt className="text-[10px] font-sans font-bold uppercase tracking-wider text-charcoal/50">
                                  {t.details.emailConfirmedAt}
                                </dt>
                                <dd className="mt-1 text-charcoal">
                                  {formatDateTime(item.email_confirmed_at, lang, t.unconfirmed)}
                                </dd>
                              </div>
                              <div className="p-2.5 bg-parchment border border-lines">
                                <dt className="text-[10px] font-sans font-bold uppercase tracking-wider text-charcoal/50">
                                  {t.details.publicationsBreakdown}
                                </dt>
                                <dd className="mt-1 text-charcoal">
                                  {`${item.published_count} / ${item.in_review_count} / ${item.draft_count}`}
                                </dd>
                              </div>
                            </dl>

                            {item.slug && (
                              <Link
                                href={`/${lang}/autor/${item.slug}`}
                                className="inline-flex items-center gap-1.5 px-3 py-2 border border-lines bg-parchment text-xs font-sans font-bold uppercase tracking-wider text-charcoal hover:border-gold hover:text-gold transition-colors shrink-0 self-start lg:self-center"
                              >
                                <span>{t.details.viewAuthorProfile}</span>
                                <span aria-hidden="true">→</span>
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Bar */}
      {usersResult.totalPages > 1 && !isOutOfRange && (
        <div className="flex items-center justify-between gap-4 pt-2 text-xs font-sans">
          <span className="text-charcoal/60 font-mono">
            {paginationDict.pageOf
              .replace('{page}', String(usersResult.page))
              .replace('{total}', String(usersResult.totalPages))}
          </span>

          <div className="flex items-center gap-2">
            {usersResult.page > 1 ? (
              <Link
                href={buildAdminPageHref(
                  basePath,
                  currentSearchParamsString,
                  usersResult.page - 1
                )}
                className="px-3 py-1.5 border border-lines bg-surface text-charcoal hover:border-gold transition-colors font-bold uppercase tracking-wider"
              >
                {paginationDict.previous}
              </Link>
            ) : (
              <span className="px-3 py-1.5 border border-lines bg-surface/40 text-charcoal/35 font-bold uppercase tracking-wider cursor-not-allowed">
                {paginationDict.previous}
              </span>
            )}

            {usersResult.page < usersResult.totalPages ? (
              <Link
                href={buildAdminPageHref(
                  basePath,
                  currentSearchParamsString,
                  usersResult.page + 1
                )}
                className="px-3 py-1.5 border border-lines bg-surface text-charcoal hover:border-gold transition-colors font-bold uppercase tracking-wider"
              >
                {paginationDict.next}
              </Link>
            ) : (
              <span className="px-3 py-1.5 border border-lines bg-surface/40 text-charcoal/35 font-bold uppercase tracking-wider cursor-not-allowed">
                {paginationDict.next}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Role Grant / Revoke Confirmation Modal */}
      <AdminConfirmModal
        open={Boolean(pendingChange)}
        lang={lang}
        eyebrow={
          pendingChange?.kind === 'grant'
            ? t.roleManagement.grantEyebrow
            : t.roleManagement.revokeEyebrow
        }
        title={
          pendingChange
            ? (pendingChange.kind === 'grant'
                ? t.roleManagement.grantTitle
                : t.roleManagement.revokeTitle
              ).replace('{role}', pendingRoleLabel)
            : ''
        }
        description={
          pendingChange
            ? (pendingChange.kind === 'grant'
                ? t.roleManagement.grantDescription
                : t.roleManagement.revokeDescription
              )
                .replace('{role}', pendingRoleLabel)
                .replace('{name}', pendingDisplayName)
                .replace('{email}', pendingChange.user.email)
            : undefined
        }
        variant={pendingChange?.kind === 'revoke' ? 'warning' : 'default'}
        blockedReason={pendingChange?.blockedReason}
        confirmLabel={
          pendingChange?.kind === 'grant'
            ? t.roleManagement.grantConfirm
            : t.roleManagement.revokeConfirm
        }
        isPending={isMutating}
        errorMessage={modalError}
        onClose={() => {
          setPendingChange(null);
          setModalError(null);
        }}
        onConfirm={handleConfirmRoleChange}
      />

      {/* High-Impact User Deletion Confirmation Modal */}
      <AdminConfirmModal
        open={Boolean(pendingDeletion)}
        lang={lang}
        eyebrow={t.deleteModal.eyebrow}
        title={t.deleteModal.title}
        description={
          pendingDeletion
            ? t.deleteModal.description
                .replace('{name}', pendingDeleteDisplayName)
                .replace('{email}', pendingDeletion.user.email)
            : undefined
        }
        variant="danger"
        impactItems={pendingDeleteImpactItems}
        confirmPhrase={pendingDeletion?.user.email}
        blockedReason={pendingDeletion?.blockedReason}
        confirmLabel={t.deleteModal.confirmLabel}
        isPending={isDeleting}
        errorMessage={deleteModalError}
        onClose={() => {
          setPendingDeletion(null);
          setDeleteModalError(null);
        }}
        onConfirm={handleConfirmDeleteUser}
      />
    </div>
  );
}
