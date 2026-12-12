/**
 * Admin Users Data Access Queries
 * Typed DAL wrappers around `admin_list_users` RPC and `user_roles` mutations.
 */

import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { resolveClient } from '../resolveClient';
import {
  DB_RPCS,
  DB_TABLES,
  USER_COLS,
  USER_ROLES,
  USER_ROLE_COLS,
  VALID_ROLE_SET,
} from '../schema';
import type { AdminUserListItem, AdminUsersPageResult, UserRole } from '../types';
import { formatDbError } from '../formatDbError';
import { ADMIN_PAGE_SIZES, clampPageSize } from '@/lib/admin/searchParams';

/**
 * Canonical display order for roles in the Admin Panel.
 */
export const CANONICAL_ROLE_DISPLAY_ORDER: readonly UserRole[] = [
  USER_ROLES.ADMIN,
  USER_ROLES.FOUNDER,
  USER_ROLES.MEMBER,
  USER_ROLES.GUEST,
  USER_ROLES.READER,
] as const;

/**
 * Identifies the protected `admin` role for self-demotion and last-admin invariants.
 * Never use this to gate authorization; always check atomic `PERMISSIONS` instead.
 */
export function isProtectedAdminRole(role: UserRole | string | null | undefined): boolean {
  return role === USER_ROLES.ADMIN;
}

export function sortUserRoles(roles: readonly (UserRole | string)[] | null | undefined): UserRole[] {
  if (!Array.isArray(roles) || roles.length === 0) return [];
  const validSet = new Set<UserRole>();
  for (const role of roles) {
    if (typeof role === 'string' && VALID_ROLE_SET.has(role)) {
      validSet.add(role as UserRole);
    }
  }
  return CANONICAL_ROLE_DISPLAY_ORDER.filter((role) => validSet.has(role));
}

export interface GetAdminUsersOptions {
  search?: string;
  role?: UserRole | string;
  newsletterSubscribed?: boolean;
  page?: number;
  pageSize?: number;
}

interface RawAdminListUserRow {
  id: string;
  full_name: string | null;
  slug: string | null;
  avatar_url: string | null;
  newsletter_subscribed: boolean | null;
  email: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  email_confirmed_at: string | null;
  roles: string[] | null;
  draft_count: number | string | null;
  in_review_count: number | string | null;
  published_count: number | string | null;
  comments_count: number | string | null;
  total_count: number | string | null;
}

/**
 * Lists users for the Admin Panel via the `admin_list_users` SECURITY DEFINER RPC.
 * The RPC enforces `has_permission('users:read')` internally and escapes ILIKE wildcards.
 */
export async function getAdminUsers(
  options: GetAdminUsersOptions = {},
  client?: SupabaseClient
): Promise<AdminUsersPageResult> {
  const safePage =
    typeof options.page === 'number' && Number.isSafeInteger(options.page) && options.page >= 1
      ? options.page
      : 1;
  const pageSize = clampPageSize(options.pageSize, ADMIN_PAGE_SIZES.USERS);
  const offset = (safePage - 1) * pageSize;

  const trimmedSearch = options.search?.trim() ?? '';
  const safeSearch = trimmedSearch.length > 0 ? trimmedSearch : null;
  const safeRole =
    typeof options.role === 'string' && VALID_ROLE_SET.has(options.role) ? options.role : null;
  const safeNewsletter =
    typeof options.newsletterSubscribed === 'boolean' ? options.newsletterSubscribed : null;

  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase.rpc(DB_RPCS.ADMIN_LIST_USERS, {
      p_search: safeSearch,
      p_role: safeRole,
      p_newsletter_subscribed: safeNewsletter,
      p_limit: pageSize,
      p_offset: offset,
    });

    if (error) {
      console.warn('[DAL:adminUsers] admin_list_users RPC failed:', formatDbError(error));
      return {
        items: [],
        totalCount: 0,
        page: safePage,
        pageSize,
        totalPages: 0,
      };
    }

    const rows = Array.isArray(data) ? (data as RawAdminListUserRow[]) : [];
    const totalCount = rows.length > 0 ? Number(rows[0].total_count ?? 0) : 0;
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;

    const items: AdminUserListItem[] = rows.map((row) => ({
      id: row.id,
      full_name: row.full_name ?? '',
      slug: row.slug ?? null,
      avatar_url: row.avatar_url ?? null,
      newsletter_subscribed: Boolean(row.newsletter_subscribed),
      email: row.email ?? '',
      created_at: row.created_at,
      last_sign_in_at: row.last_sign_in_at ?? null,
      email_confirmed_at: row.email_confirmed_at ?? null,
      roles: sortUserRoles(row.roles),
      draft_count: Number(row.draft_count ?? 0),
      in_review_count: Number(row.in_review_count ?? 0),
      published_count: Number(row.published_count ?? 0),
      comments_count: Number(row.comments_count ?? 0),
    }));

    return {
      items,
      totalCount,
      page: safePage,
      pageSize,
      totalPages,
    };
  } catch (err) {
    console.warn('[DAL:adminUsers] Unexpected error in getAdminUsers:', formatDbError(err));
    return {
      items: [],
      totalCount: 0,
      page: safePage,
      pageSize,
      totalPages: 0,
    };
  }
}

/**
 * Fetches the canonical role IDs currently assigned to a specific user.
 */
export async function getUserRoleIds(
  userId: string,
  client?: SupabaseClient
): Promise<{ roles: UserRole[]; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { data, error } = await supabase
    .from(DB_TABLES.USER_ROLES)
    .select(USER_ROLE_COLS.ROLE_ID)
    .eq(USER_ROLE_COLS.USER_ID, userId);

  if (error) {
    return { roles: [], error };
  }

  const rawRoles = Array.isArray(data)
    ? data.map((row) => (row as Record<string, unknown>)[USER_ROLE_COLS.ROLE_ID] as string)
    : [];

  return { roles: sortUserRoles(rawRoles), error: null };
}

/**
 * Counts how many distinct user assignments currently exist for a given role.
 */
export async function countUsersWithRole(
  roleId: UserRole,
  client?: SupabaseClient
): Promise<{ count: number; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { count, error } = await supabase
    .from(DB_TABLES.USER_ROLES)
    .select(USER_ROLE_COLS.USER_ID, { count: 'exact', head: true })
    .eq(USER_ROLE_COLS.ROLE_ID, roleId);

  if (error) {
    return { count: 0, error };
  }

  return { count: count ?? 0, error: null };
}

/**
 * Inserts a role assignment row in `public.user_roles` (enforced by RLS `users:assign_role`).
 */
export async function insertUserRole(
  userId: string,
  roleId: UserRole,
  client?: SupabaseClient
): Promise<{ error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { error } = await supabase.from(DB_TABLES.USER_ROLES).insert({
    [USER_ROLE_COLS.USER_ID]: userId,
    [USER_ROLE_COLS.ROLE_ID]: roleId,
  });

  return { error };
}

/**
 * Deletes a role assignment row in `public.user_roles` (enforced by RLS `users:revoke_role`
 * and the `prevent_removing_last_admin` trigger).
 */
export async function deleteUserRole(
  userId: string,
  roleId: UserRole,
  client?: SupabaseClient
): Promise<{ deletedCount: number; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { data, error } = await supabase
    .from(DB_TABLES.USER_ROLES)
    .delete()
    .eq(USER_ROLE_COLS.USER_ID, userId)
    .eq(USER_ROLE_COLS.ROLE_ID, roleId)
    .select(USER_ROLE_COLS.ROLE_ID);

  if (error) {
    return { deletedCount: 0, error };
  }

  return { deletedCount: Array.isArray(data) ? data.length : 0, error: null };
}

/**
 * Counts all publications owned by a user across every status (`draft`, `in_review`, `published`)
 * via the `admin_count_user_publications` SECURITY DEFINER RPC (guarded by `has_permission('users:delete')`).
 * Works accurately even for narrow roles lacking `publications:read_all`.
 */
export async function countUserPublications(
  userId: string,
  client?: SupabaseClient
): Promise<{ count: number; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { data, error } = await supabase.rpc(DB_RPCS.ADMIN_COUNT_USER_PUBLICATIONS, {
    target_user_id: userId,
  });

  if (error) {
    return { count: 0, error };
  }

  const parsed = Number(data ?? 0);
  return { count: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0, error: null };
}

/**
 * Checks whether the target user is the last remaining `admin` in `public.user_roles`
 * via the `admin_is_last_admin` SECURITY DEFINER RPC (guarded by `has_permission('users:delete')`).
 * Works accurately even for narrow `users:delete` roles lacking `users:read`.
 */
export async function isLastAdminUser(
  userId: string,
  client?: SupabaseClient
): Promise<{ isLastAdmin: boolean; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { data, error } = await supabase.rpc(DB_RPCS.ADMIN_IS_LAST_ADMIN, {
    target_user_id: userId,
  });

  if (error) {
    return { isLastAdmin: false, error };
  }

  return { isLastAdmin: Boolean(data), error: null };
}

/**
 * Fetches a target user's stored `avatar_url` before account deletion so legacy
 * avatar paths can be swept alongside `users/{userId}/`.
 */
export async function getUserAvatarUrl(
  userId: string,
  client?: SupabaseClient
): Promise<{ avatarUrl: string | null; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { data, error } = await supabase
    .from(DB_TABLES.USERS)
    .select(USER_COLS.AVATAR_URL)
    .eq(USER_COLS.ID, userId)
    .maybeSingle();

  if (error) {
    return { avatarUrl: null, error };
  }

  const avatarUrl =
    data && typeof (data as Record<string, unknown>)[USER_COLS.AVATAR_URL] === 'string'
      ? ((data as Record<string, unknown>)[USER_COLS.AVATAR_URL] as string)
      : null;

  return { avatarUrl, error: null };
}

/**
 * Fetches a target user's public author `slug` so role changes and account
 * deletions can revalidate `/[lang]/autor/[slug]`.
 */
export async function getUserSlug(
  userId: string,
  client?: SupabaseClient
): Promise<{ slug: string | null; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);
  const { data, error } = await supabase
    .from(DB_TABLES.USERS)
    .select(USER_COLS.SLUG)
    .eq(USER_COLS.ID, userId)
    .maybeSingle();

  if (error) {
    return { slug: null, error };
  }

  const slug =
    data && typeof (data as Record<string, unknown>)[USER_COLS.SLUG] === 'string'
      ? ((data as Record<string, unknown>)[USER_COLS.SLUG] as string)
      : null;

  return { slug, error: null };
}
