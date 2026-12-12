/**
 * Comments Data Access Queries
 * Typed queries for user discussions and feedback on publications.
 */

import { resolveClient } from '../resolveClient';
import type { SupabaseClient, PostgrestError } from '@supabase/supabase-js';
import {
  DB_TABLES,
  COMMENT_COLS,
  USER_COLS,
  PUBLICATION_COLS,
  type PublicationStatusValue,
} from '../schema';
import type { CommentItem, CommentRow, LocalizedString } from '../types';
import { formatDbError } from '../formatDbError';
import {
  ADMIN_PAGE_SIZES,
  clampPageSize,
  escapeIlikePattern,
} from '@/lib/admin/searchParams';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

interface RawCommentRow {
  id: string;
  publication_id: string;
  author_id: string;
  content: string;
  updated_at: string;
  author: {
    id: string;
    full_name: string;
    avatar_url: string | null;
    slug: string | null;
  } | null;
}

/**
 * Fetch all comments for a publication, ordered by update time from earliest to latest.
 * Missing authors receive a placeholder profile. Query errors and caught exceptions
 * return an empty array. Uses the supplied client or a request-bound server client.
 */
export async function getCommentsForPublication(
  publicationId: string,
  client?: SupabaseClient
): Promise<CommentItem[]> {
  try {
    const supabase = await resolveClient(client);

    const { data, error } = await supabase
      .from(DB_TABLES.COMMENTS)
      .select(`
        ${COMMENT_COLS.ID},
        ${COMMENT_COLS.PUBLICATION_ID},
        ${COMMENT_COLS.AUTHOR_ID},
        ${COMMENT_COLS.CONTENT},
        ${COMMENT_COLS.UPDATED_AT},
        author:${DB_TABLES.USERS} (
          ${USER_COLS.ID},
          ${USER_COLS.FULL_NAME},
          ${USER_COLS.AVATAR_URL},
          ${USER_COLS.SLUG}
        )
      `)
      .eq(COMMENT_COLS.PUBLICATION_ID, publicationId)
      .order(COMMENT_COLS.UPDATED_AT, { ascending: true });

    if (error || !data) {
      console.warn('[DAL:comments] Failed to fetch comments:', formatDbError(error));
      return [];
    }

    const rawRows = data as unknown as RawCommentRow[];

    return rawRows.map((row) => ({
      id: row.id,
      publication_id: row.publication_id,
      author_id: row.author_id,
      content: row.content,
      updated_at: row.updated_at,
      author: row.author || {
        id: row.author_id,
        full_name: 'Usuario',
        avatar_url: null,
        slug: null,
      },
    }));
  } catch (err) {
    console.warn('[DAL:comments] Unexpected error fetching comments:', formatDbError(err));
    return [];
  }
}

/**
 * Insert a new user comment (enforces unique constraints instead of upserting).
 */
export async function createComment(
  publicationId: string,
  authorId: string,
  content: string,
  client?: SupabaseClient
): Promise<{ data: CommentRow | null; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);

  const { data, error } = await supabase
    .from(DB_TABLES.COMMENTS)
    .insert({
      [COMMENT_COLS.PUBLICATION_ID]: publicationId,
      [COMMENT_COLS.AUTHOR_ID]: authorId,
      [COMMENT_COLS.CONTENT]: content,
    })
    .select()
    .single();

  return { data: (data as CommentRow) || null, error };
}

/**
 * Add or upsert a user comment.
 */
export async function addComment(
  publicationId: string,
  authorId: string,
  content: string,
  client?: SupabaseClient
): Promise<{ data: CommentRow | null; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);

  const { data, error } = await supabase
    .from(DB_TABLES.COMMENTS)
    .upsert({
      [COMMENT_COLS.PUBLICATION_ID]: publicationId,
      [COMMENT_COLS.AUTHOR_ID]: authorId,
      [COMMENT_COLS.CONTENT]: content,
    })
    .select()
    .single();

  return { data: (data as CommentRow) || null, error };
}

/**
 * Update an existing comment.
 */
export async function updateComment(
  id: string,
  content: string,
  client?: SupabaseClient
): Promise<{ data: CommentRow | null; error: PostgrestError | null }> {
  const supabase = await resolveClient(client);

  const { data, error } = await supabase
    .from(DB_TABLES.COMMENTS)
    .update({ [COMMENT_COLS.CONTENT]: content })
    .eq(COMMENT_COLS.ID, id)
    .select()
    .single();

  return { data: (data as CommentRow) || null, error };
}

/**
 * Delete a comment and verify a row was deleted (detecting silent RLS rejections).
 */
export async function deleteComment(
  id: string,
  client?: SupabaseClient
): Promise<{ success: boolean; error: unknown | null }> {
  const supabase = await resolveClient(client);

  const { data, error } = await supabase
    .from(DB_TABLES.COMMENTS)
    .delete()
    .eq(COMMENT_COLS.ID, id)
    .select(COMMENT_COLS.ID);

  if (error) {
    return { success: false, error };
  }

  if (Array.isArray(data) && data.length === 0) {
    return { success: false, error: new Error('RLS blocked deletion or comment not found') };
  }

  return { success: true, error: null };
}

export interface AdminCommentAuthor {
  id: string;
  full_name: string;
  slug: string | null;
}

export interface AdminCommentPublication {
  id: string;
  slug: string;
  title: LocalizedString;
  status: PublicationStatusValue;
  original_language: string | null;
}

export interface AdminCommentRow {
  id: string;
  publication_id: string;
  author_id: string;
  content: string;
  updated_at: string;
  author: AdminCommentAuthor | null;
  publication: AdminCommentPublication | null;
}

export interface GetAdminCommentsOptions {
  q?: string;
  publicationId?: string;
  authorId?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminCommentsPage {
  items: AdminCommentRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminCommentPublicationOption {
  id: string;
  slug: string;
  title: LocalizedString;
  original_language: string | null;
  status: PublicationStatusValue;
}

export interface AdminCommentAuthorOption {
  id: string;
  full_name: string;
  slug: string | null;
}

export interface AdminCommentFilterOptions {
  publications: AdminCommentPublicationOption[];
  authors: AdminCommentAuthorOption[];
}

interface RawAdminCommentRow {
  id: string;
  publication_id: string;
  author_id: string;
  content: string;
  updated_at: string;
  author: AdminCommentAuthor | AdminCommentAuthor[] | null;
  publication: AdminCommentPublication | AdminCommentPublication[] | null;
}

function unwrapSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

/**
 * Fetch cross-publication comments for Admin Panel moderation.
 * Ordered by `updated_at DESC`, paginated with exact total count,
 * escaped ILIKE search on `comments.content`, and optional publication/author filters.
 * Never selects `publications.content`.
 */
export async function getAdminComments(
  options: GetAdminCommentsOptions = {},
  client?: SupabaseClient
): Promise<AdminCommentsPage> {
  const safePageSize = clampPageSize(options.pageSize, ADMIN_PAGE_SIZES.COMMENTS);
  const safePage =
    typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1
      ? Math.floor(options.page)
      : 1;
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;

  try {
    const supabase = await resolveClient(client);

    let query = supabase
      .from(DB_TABLES.COMMENTS)
      .select(
        `
        ${COMMENT_COLS.ID},
        ${COMMENT_COLS.PUBLICATION_ID},
        ${COMMENT_COLS.AUTHOR_ID},
        ${COMMENT_COLS.CONTENT},
        ${COMMENT_COLS.UPDATED_AT},
        author:${DB_TABLES.USERS} (
          ${USER_COLS.ID},
          ${USER_COLS.FULL_NAME},
          ${USER_COLS.SLUG}
        ),
        publication:${DB_TABLES.PUBLICATIONS} (
          ${PUBLICATION_COLS.ID},
          ${PUBLICATION_COLS.SLUG},
          ${PUBLICATION_COLS.TITLE},
          ${PUBLICATION_COLS.STATUS},
          ${PUBLICATION_COLS.ORIGINAL_LANGUAGE}
        )
      `,
        { count: 'exact' }
      );

    const trimmedQ = options.q?.trim() ?? '';
    if (trimmedQ.length > 0) {
      query = query.ilike(COMMENT_COLS.CONTENT, `%${escapeIlikePattern(trimmedQ)}%`);
    }

    if (isValidUuid(options.publicationId)) {
      query = query.eq(COMMENT_COLS.PUBLICATION_ID, options.publicationId.trim());
    }

    if (isValidUuid(options.authorId)) {
      query = query.eq(COMMENT_COLS.AUTHOR_ID, options.authorId.trim());
    }

    const { data, count, error } = await query
      .order(COMMENT_COLS.UPDATED_AT, { ascending: false })
      .range(from, to);

    if (error || !data) {
      console.warn('[DAL:comments] Failed to fetch admin comments:', formatDbError(error));
      return {
        items: [],
        total: 0,
        page: safePage,
        pageSize: safePageSize,
        totalPages: 0,
      };
    }

    const rawRows = data as unknown as RawAdminCommentRow[];
    const total = count ?? 0;
    const totalPages = total > 0 ? Math.ceil(total / safePageSize) : 0;

    return {
      items: rawRows.map((row) => ({
        id: row.id,
        publication_id: row.publication_id,
        author_id: row.author_id,
        content: row.content,
        updated_at: row.updated_at,
        author: unwrapSingle(row.author),
        publication: unwrapSingle(row.publication),
      })),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  } catch (err) {
    console.warn('[DAL:comments] Unexpected error fetching admin comments:', formatDbError(err));
    return {
      items: [],
      total: 0,
      page: safePage,
      pageSize: safePageSize,
      totalPages: 0,
    };
  }
}

/**
 * Fetches lightweight publication (never `content`) and author options for
 * Admin Comments filter dropdowns.
 */
export async function getAdminCommentFilterOptions(
  client?: SupabaseClient
): Promise<AdminCommentFilterOptions> {
  try {
    const supabase = await resolveClient(client);

    const [pubsResult, usersResult] = await Promise.all([
      supabase
        .from(DB_TABLES.PUBLICATIONS)
        .select(
          `${PUBLICATION_COLS.ID}, ${PUBLICATION_COLS.SLUG}, ${PUBLICATION_COLS.TITLE}, ${PUBLICATION_COLS.ORIGINAL_LANGUAGE}, ${PUBLICATION_COLS.STATUS}`
        )
        .order(PUBLICATION_COLS.UPDATED_AT, { ascending: false })
        .limit(250),
      supabase
        .from(DB_TABLES.USERS)
        .select(`${USER_COLS.ID}, ${USER_COLS.FULL_NAME}, ${USER_COLS.SLUG}`)
        .order(USER_COLS.FULL_NAME, { ascending: true })
        .limit(250),
    ]);

    return {
      publications:
        !pubsResult.error && pubsResult.data
          ? (pubsResult.data as unknown as AdminCommentPublicationOption[])
          : [],
      authors:
        !usersResult.error && usersResult.data
          ? (usersResult.data as unknown as AdminCommentAuthorOption[])
          : [],
    };
  } catch (err) {
    console.warn(
      '[DAL:comments] Unexpected error fetching admin comment filter options:',
      formatDbError(err)
    );
    return { publications: [], authors: [] };
  }
}

/**
 * Looks up the parent publication slug for a comment so moderation deletions
 * can revalidate localized article paths.
 */
export async function getCommentPublicationSlug(
  commentId: string,
  client?: SupabaseClient
): Promise<string | null> {
  if (!isValidUuid(commentId)) return null;
  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase
      .from(DB_TABLES.COMMENTS)
      .select(
        `
        ${COMMENT_COLS.ID},
        publication:${DB_TABLES.PUBLICATIONS} (
          ${PUBLICATION_COLS.SLUG}
        )
      `
      )
      .eq(COMMENT_COLS.ID, commentId)
      .maybeSingle();

    if (error || !data) return null;
    const raw = data as unknown as { publication: { slug: string } | { slug: string }[] | null };
    const pub = unwrapSingle(raw.publication);
    return pub?.slug ?? null;
  } catch {
    return null;
  }
}
