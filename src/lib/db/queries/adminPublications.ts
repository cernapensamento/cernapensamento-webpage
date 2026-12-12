/**
 * Admin Panel Publications Data Access Layer
 * Strictly omits `publications.content` JSONB and `newsletter_dispatches.request_id`
 * to protect egress bandwidth and avoid exposing internal pg_net identifiers.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveClient } from '../resolveClient';
import { formatDbError } from '../formatDbError';
import {
  DB_TABLES,
  NEWSLETTER_DISPATCH_COLS,
  NEWSLETTER_DISPATCH_STATUSES,
  PERMISSIONS,
  PUBLICATION_COLS,
  PUBLICATION_STATUSES,
  PUBLICATION_TYPES,
  ROLE_PERMISSIONS,
  USER_COLS,
  USER_ROLE_COLS,
  hasPermission,
  type NewsletterDispatchStatusValue,
  type UserRoleValue,
} from '../schema';
import type { LocalizedString, PublicationStatus, PublicationType } from '../types';
import {
  ADMIN_PAGE_SIZES,
  ADMIN_QUERY_KEYS,
  clampPageSize,
  escapeIlikePattern,
  parseAdminSearchParams,
  type RawSearchParams,
} from '@/lib/admin/searchParams';
import { isValidUuid } from '@/lib/admin/validation';
import { i18n, resolveLocale, type Locale } from '@/i18n-config';
import { getAvailablePublicationLocales, resolvePublicationLocale } from '@/lib/i18n/publicationLanguage';

export const ADMIN_PUBLICATION_SORTS = {
  UPDATED: 'updated',
  PUBLISHED: 'published',
} as const;

export type AdminPublicationSort =
  (typeof ADMIN_PUBLICATION_SORTS)[keyof typeof ADMIN_PUBLICATION_SORTS];

export const ADMIN_NEWSLETTER_FILTERS = {
  SENT: 'sent',
  PENDING: 'pending',
  FAILED: 'failed',
  NOT_SENT: 'not_sent',
} as const;

export type AdminNewsletterStatus =
  (typeof ADMIN_NEWSLETTER_FILTERS)[keyof typeof ADMIN_NEWSLETTER_FILTERS];

export type AdminLanguageBadge = 'GL+ES' | 'GL' | 'ES';

export const NEWSLETTER_MAX_ATTEMPTS = 5;

const PENDING_DISPATCH_STATUSES: readonly NewsletterDispatchStatusValue[] = [
  NEWSLETTER_DISPATCH_STATUSES.PENDING,
  NEWSLETTER_DISPATCH_STATUSES.DISPATCHED,
  NEWSLETTER_DISPATCH_STATUSES.CLAIMED,
];

const ADMIN_DISPATCH_EXCLUSION_LIMIT = 5000;
const ADMIN_AUTHOR_OPTIONS_LIMIT = 500;

export interface RawNewsletterDispatch {
  status?: string | null;
  attempts?: number | null;
  last_status_code?: number | null;
  next_attempt_at?: string | null;
}

export interface AdminPublicationNewsletterInfo {
  status: AdminNewsletterStatus;
  sentAt: string | null;
  attempts: number;
  maxAttempts: number;
  lastStatusCode: number | null;
  nextAttemptAt: string | null;
  dispatchStatus: NewsletterDispatchStatusValue | null;
}

export interface AdminPublicationRow {
  id: string;
  slug: string;
  title: LocalizedString;
  status: PublicationStatus;
  type: PublicationType;
  originalLanguage: string;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  newsletterSentAt: string | null;
  author: {
    id: string;
    fullName: string;
    slug: string | null;
  };
  newsletter: AdminPublicationNewsletterInfo;
  commentCount: number;
  tagCount: number;
}

export interface AdminPublicationsSearchParams {
  q: string;
  page: number;
  sort: AdminPublicationSort;
  status?: PublicationStatus;
  type?: PublicationType;
  author?: string;
  pinned?: boolean;
  newsletter?: AdminNewsletterStatus;
}

export interface AdminPublicationsPageResult {
  items: AdminPublicationRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminAuthorOption {
  id: string;
  fullName: string;
}

/**
 * Derives language mode badge (`GL+ES`, `GL`, or `ES`) strictly from `title` JSONB keys.
 */
export function deriveAdminLanguageBadge(
  title: LocalizedString | null | undefined,
  originalLanguage?: string | null
): AdminLanguageBadge {
  const locales = getAvailablePublicationLocales({ title: title ?? {} });
  if (locales.length >= 2) return 'GL+ES';
  if (locales.length === 1) {
    return locales[0] === 'es' ? 'ES' : 'GL';
  }
  return originalLanguage === 'es' ? 'ES' : 'GL';
}

/**
 * Resolves localized display title using active UI language with `original_language` fallback.
 */
export function resolveAdminPublicationTitle(
  title: LocalizedString | null | undefined,
  activeLang: Locale | string,
  originalLanguage?: string | null,
  fallbackSlug = ''
): string {
  const safeTitle = title ?? {};
  const locale = resolveLocale(activeLang);
  const { actualLocale } = resolvePublicationLocale(
    { title: safeTitle, original_language: originalLanguage },
    locale
  );
  const primary = safeTitle[actualLocale]?.trim();
  if (primary) return primary;
  const alt = (actualLocale === 'gl' ? safeTitle.es : safeTitle.gl)?.trim();
  return alt || fallbackSlug;
}

/**
 * Combines `publications.newsletter_sent_at` and left-joined `newsletter_dispatches`
 * metadata into a single normalized status object for inline badge + popover display.
 */
export function deriveAdminNewsletterInfo(
  newsletterSentAt: string | null | undefined,
  rawDispatch: RawNewsletterDispatch | RawNewsletterDispatch[] | null | undefined
): AdminPublicationNewsletterInfo {
  const dispatch = Array.isArray(rawDispatch) ? (rawDispatch[0] ?? null) : (rawDispatch ?? null);
  const dispatchStatus = (dispatch?.status as NewsletterDispatchStatusValue | null) ?? null;
  const attempts = typeof dispatch?.attempts === 'number' ? dispatch.attempts : 0;
  const lastStatusCode =
    typeof dispatch?.last_status_code === 'number' ? dispatch.last_status_code : null;
  const nextAttemptAt = dispatch?.next_attempt_at ?? null;
  const sentAt = newsletterSentAt ?? null;

  if (sentAt || dispatchStatus === NEWSLETTER_DISPATCH_STATUSES.COMPLETED) {
    return {
      status: ADMIN_NEWSLETTER_FILTERS.SENT,
      sentAt,
      attempts,
      maxAttempts: NEWSLETTER_MAX_ATTEMPTS,
      lastStatusCode,
      nextAttemptAt: null,
      dispatchStatus,
    };
  }

  if (dispatchStatus === NEWSLETTER_DISPATCH_STATUSES.FAILED) {
    return {
      status: ADMIN_NEWSLETTER_FILTERS.FAILED,
      sentAt: null,
      attempts,
      maxAttempts: NEWSLETTER_MAX_ATTEMPTS,
      lastStatusCode,
      nextAttemptAt: null,
      dispatchStatus,
    };
  }

  if (dispatchStatus && PENDING_DISPATCH_STATUSES.includes(dispatchStatus)) {
    return {
      status: ADMIN_NEWSLETTER_FILTERS.PENDING,
      sentAt: null,
      attempts,
      maxAttempts: NEWSLETTER_MAX_ATTEMPTS,
      lastStatusCode,
      nextAttemptAt,
      dispatchStatus,
    };
  }

  return {
    status: ADMIN_NEWSLETTER_FILTERS.NOT_SENT,
    sentAt: null,
    attempts: 0,
    maxAttempts: NEWSLETTER_MAX_ATTEMPTS,
    lastStatusCode: null,
    nextAttemptAt: null,
    dispatchStatus: null,
  };
}

/**
 * Strips PostgREST `.or()` syntax delimiters and escapes PostgreSQL ILIKE wildcards.
 */
export function sanitizePostgrestIlikeTerm(raw: string): string {
  const cleaned = raw.trim().replace(/[,()"']/g, '').trim();
  if (!cleaned) return '';
  return escapeIlikePattern(cleaned);
}

/**
 * Parses and sanitizes `/[lang]/admin/publications` URL searchParams with safe fallbacks.
 */
export function parseAdminPublicationsSearchParams(
  raw: RawSearchParams | URLSearchParams
): AdminPublicationsSearchParams {
  const parsed = parseAdminSearchParams(raw, {
    allowedSorts: [ADMIN_PUBLICATION_SORTS.UPDATED, ADMIN_PUBLICATION_SORTS.PUBLISHED] as const,
    defaultSort: ADMIN_PUBLICATION_SORTS.UPDATED,
    filters: {
      [ADMIN_QUERY_KEYS.STATUS]: Object.values(PUBLICATION_STATUSES) as readonly PublicationStatus[],
      [ADMIN_QUERY_KEYS.TYPE]: Object.values(PUBLICATION_TYPES) as readonly PublicationType[],
      [ADMIN_QUERY_KEYS.AUTHOR]: 'string',
      [ADMIN_QUERY_KEYS.PINNED]: ['true', 'false'] as const,
      [ADMIN_QUERY_KEYS.NEWSLETTER]: Object.values(
        ADMIN_NEWSLETTER_FILTERS
      ) as readonly AdminNewsletterStatus[],
    },
  });

  const rawAuthor = parsed.filters[ADMIN_QUERY_KEYS.AUTHOR];
  const author = isValidUuid(rawAuthor) ? rawAuthor : undefined;

  const rawPinned = parsed.filters[ADMIN_QUERY_KEYS.PINNED];
  const pinned = rawPinned === 'true' ? true : rawPinned === 'false' ? false : undefined;

  return {
    q: parsed.q,
    page: parsed.page,
    sort: parsed.sort ?? ADMIN_PUBLICATION_SORTS.UPDATED,
    status: parsed.filters[ADMIN_QUERY_KEYS.STATUS] as PublicationStatus | undefined,
    type: parsed.filters[ADMIN_QUERY_KEYS.TYPE] as PublicationType | undefined,
    author,
    pinned,
    newsletter: parsed.filters[ADMIN_QUERY_KEYS.NEWSLETTER] as AdminNewsletterStatus | undefined,
  };
}

interface RawAdminPublicationRow {
  id: string;
  slug: string | null;
  title: LocalizedString | null;
  status: PublicationStatus;
  type: PublicationType;
  original_language: string | null;
  is_pinned: boolean | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  newsletter_sent_at: string | null;
  author_id: string;
  author?:
    | { id: string; full_name: string | null; slug: string | null }
    | Array<{ id: string; full_name: string | null; slug: string | null }>
    | null;
  newsletter_dispatches?: RawNewsletterDispatch | RawNewsletterDispatch[] | null;
  comments?: Array<{ count: number }> | null;
  publication_tags?: Array<{ count: number }> | null;
}

function buildAdminPublicationsSelect(useInnerNewsletterJoin: boolean): string {
  const dispatchRelation = useInnerNewsletterJoin
    ? `${DB_TABLES.NEWSLETTER_DISPATCHES}!inner`
    : DB_TABLES.NEWSLETTER_DISPATCHES;

  // Strictly omits PUBLICATION_COLS.CONTENT and NEWSLETTER_DISPATCH_COLS.REQUEST_ID
  return [
    PUBLICATION_COLS.ID,
    PUBLICATION_COLS.SLUG,
    PUBLICATION_COLS.TITLE,
    PUBLICATION_COLS.STATUS,
    PUBLICATION_COLS.TYPE,
    PUBLICATION_COLS.ORIGINAL_LANGUAGE,
    PUBLICATION_COLS.IS_PINNED,
    PUBLICATION_COLS.AUTHOR_ID,
    PUBLICATION_COLS.CREATED_AT,
    PUBLICATION_COLS.UPDATED_AT,
    PUBLICATION_COLS.PUBLISHED_AT,
    PUBLICATION_COLS.NEWSLETTER_SENT_AT,
    `author:${DB_TABLES.USERS} (${USER_COLS.ID}, ${USER_COLS.FULL_NAME}, ${USER_COLS.SLUG})`,
    `${dispatchRelation} (${NEWSLETTER_DISPATCH_COLS.STATUS}, ${NEWSLETTER_DISPATCH_COLS.ATTEMPTS}, ${NEWSLETTER_DISPATCH_COLS.LAST_STATUS_CODE}, ${NEWSLETTER_DISPATCH_COLS.NEXT_ATTEMPT_AT})`,
    `${DB_TABLES.COMMENTS} (count)`,
    `${DB_TABLES.PUBLICATION_TAGS} (count)`,
  ].join(', ');
}

function normalizeCountRelation(relation: Array<{ count: number }> | null | undefined): number {
  if (!Array.isArray(relation) || relation.length === 0) return 0;
  const val = relation[0]?.count;
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

export interface GetAdminPublicationsOptions {
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: AdminPublicationSort;
  status?: PublicationStatus;
  type?: PublicationType;
  author?: string;
  pinned?: boolean;
  newsletter?: AdminNewsletterStatus;
  client?: SupabaseClient;
}

/**
 * Fetches a paginated, filtered, sorted page of publications for `/[lang]/admin/publications`.
 * Runs under the caller's authenticated RLS session (`publications:read_all`) and never selects
 * `publications.content` or `newsletter_dispatches.request_id`.
 */
export async function getAdminPublications(
  options: GetAdminPublicationsOptions = {}
): Promise<AdminPublicationsPageResult> {
  const pageSize = clampPageSize(options.pageSize, ADMIN_PAGE_SIZES.PUBLICATIONS);
  const page = typeof options.page === 'number' && options.page >= 1 ? Math.floor(options.page) : 1;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  try {
    const supabase = await resolveClient(options.client);

    // For `not_sent`, collect publication IDs that have an active/failed dispatch row so we can exclude them.
    let excludedDispatchIds: string[] = [];
    if (options.newsletter === ADMIN_NEWSLETTER_FILTERS.NOT_SENT) {
      const { data: dispatchRows, error: dispatchError } = await supabase
        .from(DB_TABLES.NEWSLETTER_DISPATCHES)
        .select(NEWSLETTER_DISPATCH_COLS.PUBLICATION_ID)
        .in(NEWSLETTER_DISPATCH_COLS.STATUS, [
          ...PENDING_DISPATCH_STATUSES,
          NEWSLETTER_DISPATCH_STATUSES.FAILED,
          NEWSLETTER_DISPATCH_STATUSES.COMPLETED,
        ])
        .limit(ADMIN_DISPATCH_EXCLUSION_LIMIT);

      if (dispatchError) {
        console.warn(
          '[DAL:adminPublications] Failed to query newsletter_dispatches for not_sent filter:',
          formatDbError(dispatchError)
        );
        return {
          items: [],
          totalCount: 0,
          page,
          pageSize,
          totalPages: 0,
        };
      }

      if (Array.isArray(dispatchRows)) {
        excludedDispatchIds = dispatchRows
          .map((row) => (row as { publication_id?: string }).publication_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0);
      }
    }

    const useInnerNewsletterJoin =
      options.newsletter === ADMIN_NEWSLETTER_FILTERS.PENDING ||
      options.newsletter === ADMIN_NEWSLETTER_FILTERS.FAILED;

    let query = supabase
      .from(DB_TABLES.PUBLICATIONS)
      .select(buildAdminPublicationsSelect(useInnerNewsletterJoin), { count: 'exact' });

    if (options.q) {
      const safeTerm = sanitizePostgrestIlikeTerm(options.q);
      if (safeTerm) {
        const clauses = [
          `${PUBLICATION_COLS.TITLE}->>gl.ilike.%${safeTerm}%`,
          `${PUBLICATION_COLS.TITLE}->>es.ilike.%${safeTerm}%`,
          `${PUBLICATION_COLS.SLUG}.ilike.%${safeTerm}%`,
        ];
        query = query.or(clauses.join(','));
      }
    }

    if (options.status) {
      query = query.eq(PUBLICATION_COLS.STATUS, options.status);
    }
    if (options.type) {
      query = query.eq(PUBLICATION_COLS.TYPE, options.type);
    }
    if (options.author) {
      query = query.eq(PUBLICATION_COLS.AUTHOR_ID, options.author);
    }
    if (typeof options.pinned === 'boolean') {
      query = query.eq(PUBLICATION_COLS.IS_PINNED, options.pinned);
    }

    if (options.newsletter === ADMIN_NEWSLETTER_FILTERS.SENT) {
      query = query.not(PUBLICATION_COLS.NEWSLETTER_SENT_AT, 'is', null);
    } else if (options.newsletter === ADMIN_NEWSLETTER_FILTERS.FAILED) {
      query = query
        .is(PUBLICATION_COLS.NEWSLETTER_SENT_AT, null)
        .eq(
          `${DB_TABLES.NEWSLETTER_DISPATCHES}.${NEWSLETTER_DISPATCH_COLS.STATUS}`,
          NEWSLETTER_DISPATCH_STATUSES.FAILED
        );
    } else if (options.newsletter === ADMIN_NEWSLETTER_FILTERS.PENDING) {
      query = query
        .is(PUBLICATION_COLS.NEWSLETTER_SENT_AT, null)
        .in(
          `${DB_TABLES.NEWSLETTER_DISPATCHES}.${NEWSLETTER_DISPATCH_COLS.STATUS}`,
          [...PENDING_DISPATCH_STATUSES]
        );
    } else if (options.newsletter === ADMIN_NEWSLETTER_FILTERS.NOT_SENT) {
      query = query.is(PUBLICATION_COLS.NEWSLETTER_SENT_AT, null);
      if (excludedDispatchIds.length > 0) {
        query = query.not(PUBLICATION_COLS.ID, 'in', `(${excludedDispatchIds.join(',')})`);
      }
    }

    if (options.sort === ADMIN_PUBLICATION_SORTS.PUBLISHED) {
      query = query
        .order(PUBLICATION_COLS.PUBLISHED_AT, { ascending: false, nullsFirst: false })
        .order(PUBLICATION_COLS.UPDATED_AT, { ascending: false });
    } else {
      query = query
        .order(PUBLICATION_COLS.UPDATED_AT, { ascending: false })
        .order(PUBLICATION_COLS.ID, { ascending: false });
    }

    query = query.range(from, to);

    const { data, count, error } = await query;

    if (error) {
      console.warn('[DAL:adminPublications] Failed to query publications:', formatDbError(error));
      return { items: [], totalCount: 0, page, pageSize, totalPages: 0 };
    }

    const totalCount = typeof count === 'number' ? count : 0;
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;

    const rows = ((data ?? []) as unknown as RawAdminPublicationRow[]).map((row) => {
      const rawAuthor = Array.isArray(row.author) ? row.author[0] : row.author;
      return {
        id: row.id,
        slug: row.slug ?? '',
        title: row.title ?? {},
        status: row.status,
        type: row.type,
        originalLanguage: row.original_language ?? i18n.defaultLocale,
        isPinned: Boolean(row.is_pinned),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        publishedAt: row.published_at ?? null,
        newsletterSentAt: row.newsletter_sent_at ?? null,
        author: {
          id: rawAuthor?.id ?? row.author_id,
          fullName: rawAuthor?.full_name ?? '',
          slug: rawAuthor?.slug ?? null,
        },
        newsletter: deriveAdminNewsletterInfo(row.newsletter_sent_at, row.newsletter_dispatches),
        commentCount: normalizeCountRelation(row.comments),
        tagCount: normalizeCountRelation(row.publication_tags),
      };
    });

    return {
      items: rows,
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  } catch (err) {
    console.warn('[DAL:adminPublications] Unexpected error:', formatDbError(err));
    return { items: [], totalCount: 0, page, pageSize, totalPages: 0 };
  }
}

/**
 * Fetches a lightweight list of users (id, full_name) for the Admin Publications author filter.
 */
export async function getAdminPublicationAuthorOptions(
  client?: SupabaseClient
): Promise<AdminAuthorOption[]> {
  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase
      .from(DB_TABLES.USERS)
      .select(`${USER_COLS.ID}, ${USER_COLS.FULL_NAME}`)
      .order(USER_COLS.FULL_NAME, { ascending: true })
      .limit(ADMIN_AUTHOR_OPTIONS_LIMIT);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data
      .map((row) => ({
        id: String((row as Record<string, unknown>)[USER_COLS.ID] ?? ''),
        fullName: String((row as Record<string, unknown>)[USER_COLS.FULL_NAME] ?? '').trim(),
      }))
      .filter((opt) => opt.id.length > 0 && opt.fullName.length > 0);
  } catch {
    return [];
  }
}

const ELIGIBLE_AUTHOR_ROLES: readonly UserRoleValue[] = (
  Object.entries(ROLE_PERMISSIONS) as Array<[UserRoleValue, readonly string[]]>
)
  .filter(([, perms]) => hasPermission(perms, PERMISSIONS.PUBLICATIONS_CREATE))
  .map(([role]) => role);

interface RawEligibleAuthorRow {
  user_id?: string | null;
  user?:
    | { id?: string | null; full_name?: string | null }
    | Array<{ id?: string | null; full_name?: string | null }>
    | null;
}

/**
 * Fetches eligible publication authors — users holding `publications:create`
 * (e.g., `founder`, `member`, `guest`, `admin`) — deduplicated and sorted by name.
 */
export async function getAdminEligibleAuthorOptions(
  client?: SupabaseClient
): Promise<AdminAuthorOption[]> {
  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase
      .from(DB_TABLES.USER_ROLES)
      .select(
        `${USER_ROLE_COLS.USER_ID}, user:${DB_TABLES.USERS} (${USER_COLS.ID}, ${USER_COLS.FULL_NAME})`
      )
      .in(USER_ROLE_COLS.ROLE_ID, [...ELIGIBLE_AUTHOR_ROLES])
      .limit(ADMIN_AUTHOR_OPTIONS_LIMIT);

    if (error || !Array.isArray(data)) {
      return [];
    }

    const byId = new Map<string, string>();
    for (const raw of data as unknown as RawEligibleAuthorRow[]) {
      const userObj = Array.isArray(raw.user) ? raw.user[0] : raw.user;
      const id = String(userObj?.id ?? raw.user_id ?? '').trim();
      const fullName = String(userObj?.full_name ?? '').trim();
      if (id && fullName && !byId.has(id)) {
        byId.set(id, fullName);
      }
    }

    return Array.from(byId.entries())
      .map(([id, fullName]) => ({ id, fullName }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  } catch {
    return [];
  }
}
