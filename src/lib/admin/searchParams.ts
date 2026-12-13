/**
 * Standardized Admin Panel URL searchParams parsing, sanitization, and query building.
 * Shared across all entity sections (Publications, Users, Tags, Comments, Storage).
 */

export const MAX_PAGE_SIZE = 100;
export const MAX_ADMIN_PAGE = 10_000;
export const MAX_SEARCH_QUERY_LENGTH = 200;

export const ADMIN_PAGE_SIZES = {
  PUBLICATIONS: 25,
  USERS: 25,
  COMMENTS: 25,
  STORAGE: 25,
  TAGS: 50,
} as const;

export const ADMIN_QUERY_KEYS = {
  Q: 'q',
  PAGE: 'page',
  CURSOR: 'cursor',
  SORT: 'sort',
  STATUS: 'status',
  TYPE: 'type',
  AUTHOR: 'author',
  PINNED: 'pinned',
  NEWSLETTER: 'newsletter',
  ROLE: 'role',
  SUBSCRIBED: 'subscribed',
  PUBLICATION: 'publication',
  PREFIX: 'prefix',
} as const;

export type RawSearchParams = Record<string, string | string[] | undefined>;

/**
 * Bounds a requested 1-based page number to [1, MAX_ADMIN_PAGE], falling back to 1
 * for non-safe integers or values < 1.
 */
export function clampAdminPage(page: number | undefined): number {
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) {
    return 1;
  }
  return Math.min(page, MAX_ADMIN_PAGE);
}

/**
 * Bounds a requested page size to [1, MAX_PAGE_SIZE], falling back when invalid.
 */
export function clampPageSize(pageSize: number | undefined, fallback: number): number {
  const safeFallback = Math.min(Math.max(1, Math.floor(fallback)), MAX_PAGE_SIZE);
  if (typeof pageSize !== 'number' || !Number.isFinite(pageSize) || pageSize < 1) {
    return safeFallback;
  }
  return Math.min(Math.floor(pageSize), MAX_PAGE_SIZE);
}

/**
 * Escapes PostgreSQL ILIKE wildcard characters (`\`, `%`, `_`) so user search input
 * is matched literally inside `%...%` patterns.
 */
export function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function takeSingleParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export interface ParseAdminSearchParamsConfig<
  TSort extends string = string,
  TFilters extends Record<string, readonly string[] | 'string'> = Record<string, never>,
> {
  allowedSorts?: readonly TSort[];
  defaultSort?: TSort;
  filters?: TFilters;
}

export type ParsedFilters<
  TFilters extends Record<string, readonly string[] | 'string'>,
> = {
  [K in keyof TFilters]: TFilters[K] extends readonly (infer V extends string)[]
    ? V | undefined
    : string | undefined;
};

export interface ParsedAdminSearchParams<
  TSort extends string = string,
  TFilters extends Record<string, readonly string[] | 'string'> = Record<string, never>,
> {
  q: string;
  page: number;
  cursor: string | null;
  sort: TSort | undefined;
  filters: ParsedFilters<TFilters>;
}

/**
 * Parses and sanitizes standardized Admin Panel URL searchParams with safe fallbacks
 * for invalid page numbers, blank cursors, unknown sort keys, or unrecognized filter enums.
 */
export function parseAdminSearchParams<
  TSort extends string = string,
  TFilters extends Record<string, readonly string[] | 'string'> = Record<string, never>,
>(
  raw: RawSearchParams | URLSearchParams,
  config: ParseAdminSearchParamsConfig<TSort, TFilters> = {}
): ParsedAdminSearchParams<TSort, TFilters> {
  const getParam = (key: string): string | undefined => {
    if (raw instanceof URLSearchParams) {
      return raw.get(key) ?? undefined;
    }
    return takeSingleParam(raw[key]);
  };

  // Search query `q`
  const rawQ = getParam(ADMIN_QUERY_KEYS.Q)?.trim() ?? '';
  const q = rawQ.slice(0, MAX_SEARCH_QUERY_LENGTH);

  // Offset pagination `page` (positive integer in [1, MAX_ADMIN_PAGE])
  const rawPage = getParam(ADMIN_QUERY_KEYS.PAGE)?.trim();
  let page = 1;
  if (rawPage && /^\d+$/.test(rawPage)) {
    const parsed = Number.parseInt(rawPage, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 1) {
      page = Math.min(parsed, MAX_ADMIN_PAGE);
    }
  }

  // Opaque cursor pagination `cursor`
  const rawCursor = getParam(ADMIN_QUERY_KEYS.CURSOR)?.trim();
  const cursor = rawCursor && rawCursor.length > 0 ? rawCursor : null;

  // Sort enum
  const rawSort = getParam(ADMIN_QUERY_KEYS.SORT)?.trim();
  let sort: TSort | undefined = config.defaultSort;
  if (
    rawSort &&
    config.allowedSorts &&
    (config.allowedSorts as readonly string[]).includes(rawSort)
  ) {
    sort = rawSort as TSort;
  }

  // Entity-specific filters
  const parsedFilters: Record<string, string | undefined> = {};
  if (config.filters) {
    for (const [key, spec] of Object.entries(config.filters)) {
      const rawVal = getParam(key)?.trim();
      if (!rawVal) {
        parsedFilters[key] = undefined;
      } else if (spec === 'string') {
        parsedFilters[key] = rawVal.slice(0, MAX_SEARCH_QUERY_LENGTH);
      } else if (Array.isArray(spec) && spec.includes(rawVal)) {
        parsedFilters[key] = rawVal;
      } else {
        parsedFilters[key] = undefined;
      }
    }
  }

  return {
    q,
    page,
    cursor,
    sort,
    filters: parsedFilters as ParsedFilters<TFilters>,
  };
}

/**
 * Builds a clean URL query string by applying updates onto current params.
 * By default resets pagination (deletes `page` and `cursor`) when search/filter/sort changes,
 * and omits `page=1` and empty values.
 */
export function buildAdminQueryString(
  current: URLSearchParams | string,
  updates: Record<string, string | number | null | undefined>,
  options: { resetPagination?: boolean } = {}
): string {
  const { resetPagination = true } = options;
  const next = new URLSearchParams(typeof current === 'string' ? current : current.toString());

  if (resetPagination) {
    next.delete(ADMIN_QUERY_KEYS.PAGE);
    next.delete(ADMIN_QUERY_KEYS.CURSOR);
  }

  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined) {
      next.delete(key);
      continue;
    }
    const stringVal = String(value).trim();
    if (!stringVal || (key === ADMIN_QUERY_KEYS.PAGE && stringVal === '1')) {
      next.delete(key);
    } else {
      next.set(key, stringVal);
    }
  }

  return next.toString();
}

/**
 * Builds a localized pagination href for a target page number (omitting `page=1`).
 */
export function buildAdminPageHref(
  basePath: string,
  current: URLSearchParams | string,
  targetPage: number
): string {
  const safePage =
    Number.isFinite(targetPage) && targetPage > 1
      ? Math.min(Math.floor(targetPage), MAX_ADMIN_PAGE)
      : 1;
  const query = buildAdminQueryString(
    current,
    {
      [ADMIN_QUERY_KEYS.PAGE]: safePage === 1 ? null : safePage,
      [ADMIN_QUERY_KEYS.CURSOR]: null,
    },
    { resetPagination: false }
  );
  return query ? `${basePath}?${query}` : basePath;
}
