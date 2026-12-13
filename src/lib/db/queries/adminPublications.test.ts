import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ADMIN_NEWSLETTER_FILTERS,
  ADMIN_PUBLICATION_SORTS,
  deriveAdminLanguageBadge,
  deriveAdminNewsletterInfo,
  getAdminEligibleAuthorOptions,
  getAdminPublications,
  parseAdminPublicationsSearchParams,
  resolveAdminPublicationTitle,
  sanitizePostgrestIlikeTerm,
} from './adminPublications';
import {
  DB_TABLES,
  NEWSLETTER_DISPATCH_COLS,
  NEWSLETTER_DISPATCH_STATUSES,
  PUBLICATION_COLS,
  PUBLICATION_STATUSES,
  PUBLICATION_TYPES,
  USER_ROLES,
  USER_ROLE_COLS,
} from '../schema';

interface RecordedQuery {
  table: string;
  selectClause?: string;
  selectOptions?: Record<string, unknown>;
  orCalls: string[];
  eqCalls: Array<[string, unknown]>;
  isCalls: Array<[string, unknown]>;
  notCalls: Array<[string, string, unknown]>;
  inCalls: Array<[string, unknown[]]>;
  orderCalls: Array<[string, Record<string, unknown> | undefined]>;
  rangeCalls: Array<[number, number]>;
  limitCalls: number[];
}

function createMockSupabase(options: {
  rows?: unknown[];
  count?: number | null;
  error?: { message: string } | null;
  dispatchIds?: Array<{ publication_id: string }>;
}) {
  const recorded: RecordedQuery[] = [];

  const from = vi.fn((table: string) => {
    const entry: RecordedQuery = {
      table,
      orCalls: [],
      eqCalls: [],
      isCalls: [],
      notCalls: [],
      inCalls: [],
      orderCalls: [],
      rangeCalls: [],
      limitCalls: [],
    };
    recorded.push(entry);

    const isDispatchLookup = table === DB_TABLES.NEWSLETTER_DISPATCHES;

    const builder: Record<string, unknown> = {
      select: vi.fn((clause: string, opts?: Record<string, unknown>) => {
        entry.selectClause = clause;
        entry.selectOptions = opts;
        return builder;
      }),
      or: vi.fn((clause: string) => {
        entry.orCalls.push(clause);
        return builder;
      }),
      eq: vi.fn((col: string, val: unknown) => {
        entry.eqCalls.push([col, val]);
        return builder;
      }),
      is: vi.fn((col: string, val: unknown) => {
        entry.isCalls.push([col, val]);
        return builder;
      }),
      not: vi.fn((col: string, op: string, val: unknown) => {
        entry.notCalls.push([col, op, val]);
        return builder;
      }),
      in: vi.fn((col: string, vals: unknown[]) => {
        entry.inCalls.push([col, vals]);
        return builder;
      }),
      order: vi.fn((col: string, opts?: Record<string, unknown>) => {
        entry.orderCalls.push([col, opts]);
        return builder;
      }),
      range: vi.fn((fromIdx: number, toIdx: number) => {
        entry.rangeCalls.push([fromIdx, toIdx]);
        return builder;
      }),
      limit: vi.fn((count: number) => {
        entry.limitCalls.push(count);
        return builder;
      }),
      then: (resolve: (val: unknown) => void) => {
        if (isDispatchLookup) {
          resolve({ data: options.dispatchIds ?? [], error: null });
        } else {
          resolve({
            data: options.rows ?? [],
            count: options.count ?? (options.rows?.length ?? 0),
            error: options.error ?? null,
          });
        }
      },
    };

    return builder;
  });

  return {
    client: { from } as unknown as SupabaseClient,
    recorded,
  };
}

describe('adminPublications helpers', () => {
  it('derives language mode badge strictly from title JSONB keys', () => {
    expect(deriveAdminLanguageBadge({ gl: 'Título', es: 'Título' })).toBe('GL+ES');
    expect(deriveAdminLanguageBadge({ gl: 'Só galego' })).toBe('GL');
    expect(deriveAdminLanguageBadge({ es: 'Solo español' })).toBe('ES');
    expect(deriveAdminLanguageBadge({ gl: 'Só galego', es: '   ' })).toBe('GL');
    expect(deriveAdminLanguageBadge({})).toBe('GL');
  });

  it('resolves localized title using active UI language with original_language fallback', () => {
    expect(
      resolveAdminPublicationTitle({ gl: 'Galego', es: 'Español' }, 'es', 'gl', 'slug-x')
    ).toBe('Español');
    expect(
      resolveAdminPublicationTitle({ gl: 'Só galego' }, 'es', 'gl', 'slug-x')
    ).toBe('Só galego');
    expect(
      resolveAdminPublicationTitle({ es: 'Solo español' }, 'gl', 'es', 'slug-x')
    ).toBe('Solo español');
    expect(resolveAdminPublicationTitle({}, 'gl', 'gl', 'fallback-slug')).toBe('fallback-slug');
  });

  it('derives inline newsletter status from newsletter_sent_at and newsletter_dispatches', () => {
    expect(deriveAdminNewsletterInfo('2026-10-01T12:00:00Z', null)).toMatchObject({
      status: ADMIN_NEWSLETTER_FILTERS.SENT,
      sentAt: '2026-10-01T12:00:00Z',
      maxAttempts: 5,
    });

    expect(
      deriveAdminNewsletterInfo(null, {
        status: NEWSLETTER_DISPATCH_STATUSES.PENDING,
        attempts: 2,
        last_status_code: 503,
        next_attempt_at: '2026-10-01T12:05:00Z',
      })
    ).toEqual({
      status: ADMIN_NEWSLETTER_FILTERS.PENDING,
      sentAt: null,
      attempts: 2,
      maxAttempts: 5,
      lastStatusCode: 503,
      nextAttemptAt: '2026-10-01T12:05:00Z',
      dispatchStatus: NEWSLETTER_DISPATCH_STATUSES.PENDING,
    });

    expect(
      deriveAdminNewsletterInfo(null, {
        status: NEWSLETTER_DISPATCH_STATUSES.FAILED,
        attempts: 5,
        last_status_code: 500,
        next_attempt_at: null,
      })
    ).toMatchObject({
      status: ADMIN_NEWSLETTER_FILTERS.FAILED,
      attempts: 5,
      lastStatusCode: 500,
    });

    expect(deriveAdminNewsletterInfo(null, null)).toEqual({
      status: ADMIN_NEWSLETTER_FILTERS.NOT_SENT,
      sentAt: null,
      attempts: 0,
      maxAttempts: 5,
      lastStatusCode: null,
      nextAttemptAt: null,
      dispatchStatus: null,
    });
  });

  it('escapes PostgreSQL ILIKE wildcards and strips PostgREST OR delimiters', () => {
    expect(sanitizePostgrestIlikeTerm('100%_test\\path')).toBe('100\\%\\_test\\\\path');
    expect(sanitizePostgrestIlikeTerm('foo,bar(baz)"qux\'')).toBe('foobarbazqux');
    expect(sanitizePostgrestIlikeTerm('   ')).toBe('');
  });

  it('sanitizes URL searchParams with safe fallbacks for invalid enums, page, and author UUID', () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';
    expect(
      parseAdminPublicationsSearchParams({
        q: '  ensaio  ',
        page: '3',
        sort: 'published',
        status: 'in_review',
        type: 'essay',
        author: validUuid,
        pinned: 'true',
        newsletter: 'failed',
      })
    ).toEqual({
      q: 'ensaio',
      page: 3,
      sort: ADMIN_PUBLICATION_SORTS.PUBLISHED,
      status: PUBLICATION_STATUSES.IN_REVIEW,
      type: PUBLICATION_TYPES.ESSAY,
      author: validUuid,
      pinned: true,
      newsletter: ADMIN_NEWSLETTER_FILTERS.FAILED,
    });

    expect(
      parseAdminPublicationsSearchParams({
        page: '-5',
        sort: 'invalid_sort',
        status: 'rejected',
        type: 'unknown',
        author: 'not-a-uuid',
        pinned: 'maybe',
        newsletter: 'bogus',
      })
    ).toEqual({
      q: '',
      page: 1,
      sort: ADMIN_PUBLICATION_SORTS.UPDATED,
      status: undefined,
      type: undefined,
      author: undefined,
      pinned: undefined,
      newsletter: undefined,
    });
  });
});

describe('getAdminPublications DAL query', () => {
  it('strictly omits publications.content and newsletter_dispatches.request_id and clamps pageSize to 100', async () => {
    const { client, recorded } = createMockSupabase({
      rows: [
        {
          id: 'pub-1',
          slug: 'o-ensaio',
          title: { gl: 'O ensaio', es: 'El ensayo' },
          status: PUBLICATION_STATUSES.PUBLISHED,
          type: PUBLICATION_TYPES.ESSAY,
          original_language: 'gl',
          is_pinned: true,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-02T00:00:00Z',
          published_at: '2026-01-02T00:00:00Z',
          newsletter_sent_at: '2026-01-02T00:05:00Z',
          author: { id: 'u-1', full_name: 'María', slug: 'maria' },
          newsletter_dispatches: {
            status: NEWSLETTER_DISPATCH_STATUSES.COMPLETED,
            attempts: 1,
            last_status_code: 200,
            next_attempt_at: null,
          },
          comments: [{ count: 4 }],
          publication_tags: [{ count: 2 }],
        },
      ],
      count: 1,
    });

    const result = await getAdminPublications({
      page: 1,
      pageSize: 500, // exceeds MAX_PAGE_SIZE = 100
      client,
    });

    expect(recorded).toHaveLength(1);
    const selectClause = recorded[0].selectClause ?? '';
    expect(selectClause).not.toContain(PUBLICATION_COLS.CONTENT);
    expect(selectClause).not.toContain(NEWSLETTER_DISPATCH_COLS.REQUEST_ID);
    expect(recorded[0].selectOptions).toEqual({ count: 'exact' });
    expect(recorded[0].rangeCalls).toEqual([[0, 99]]);
    expect(recorded[0].orderCalls[0]).toEqual([
      PUBLICATION_COLS.UPDATED_AT,
      { ascending: false },
    ]);

    expect(result.pageSize).toBe(100);
    expect(result.totalCount).toBe(1);
    expect(result.items[0]).toMatchObject({
      id: 'pub-1',
      slug: 'o-ensaio',
      isPinned: true,
      commentCount: 4,
      tagCount: 2,
      author: { id: 'u-1', fullName: 'María', slug: 'maria' },
      newsletter: { status: ADMIN_NEWSLETTER_FILTERS.SENT, attempts: 1 },
    });
  });

  it('applies escaped ILIKE search across title gl, title es, and slug, plus filters and published sort', async () => {
    const authorId = '11111111-1111-4111-8111-111111111111';
    const { client, recorded } = createMockSupabase({ rows: [], count: 0 });

    await getAdminPublications({
      q: '100%_cerna',
      status: PUBLICATION_STATUSES.IN_REVIEW,
      type: PUBLICATION_TYPES.REPORTAGE,
      author: authorId,
      pinned: true,
      sort: ADMIN_PUBLICATION_SORTS.PUBLISHED,
      page: 2,
      pageSize: 25,
      client,
    });

    const query = recorded[0];
    expect(query.orCalls).toEqual([
      `${PUBLICATION_COLS.TITLE}->>gl.ilike.%100\\%\\_cerna%,${PUBLICATION_COLS.TITLE}->>es.ilike.%100\\%\\_cerna%,${PUBLICATION_COLS.SLUG}.ilike.%100\\%\\_cerna%`,
    ]);
    expect(query.eqCalls).toEqual(
      expect.arrayContaining([
        [PUBLICATION_COLS.STATUS, PUBLICATION_STATUSES.IN_REVIEW],
        [PUBLICATION_COLS.TYPE, PUBLICATION_TYPES.REPORTAGE],
        [PUBLICATION_COLS.AUTHOR_ID, authorId],
        [PUBLICATION_COLS.IS_PINNED, true],
      ])
    );
    expect(query.orderCalls[0]).toEqual([
      PUBLICATION_COLS.PUBLISHED_AT,
      { ascending: false, nullsFirst: false },
    ]);
    expect(query.rangeCalls).toEqual([[25, 49]]);
  });

  it('applies newsletter status filters (sent, pending, failed, not_sent)', async () => {
    // sent
    const sentMock = createMockSupabase({ rows: [], count: 0 });
    await getAdminPublications({ newsletter: ADMIN_NEWSLETTER_FILTERS.SENT, client: sentMock.client });
    expect(sentMock.recorded[0].notCalls).toEqual([
      [PUBLICATION_COLS.NEWSLETTER_SENT_AT, 'is', null],
    ]);

    // failed
    const failedMock = createMockSupabase({ rows: [], count: 0 });
    await getAdminPublications({ newsletter: ADMIN_NEWSLETTER_FILTERS.FAILED, client: failedMock.client });
    expect(failedMock.recorded[0].selectClause).toContain(`${DB_TABLES.NEWSLETTER_DISPATCHES}!inner`);
    expect(failedMock.recorded[0].isCalls).toEqual([[PUBLICATION_COLS.NEWSLETTER_SENT_AT, null]]);
    expect(failedMock.recorded[0].eqCalls).toEqual([
      [`${DB_TABLES.NEWSLETTER_DISPATCHES}.${NEWSLETTER_DISPATCH_COLS.STATUS}`, NEWSLETTER_DISPATCH_STATUSES.FAILED],
    ]);

    // not_sent filters via single-query native left-join null check (no 5000-UUID URL list)
    const notSentMock = createMockSupabase({
      rows: [],
      count: 0,
    });
    await getAdminPublications({ newsletter: ADMIN_NEWSLETTER_FILTERS.NOT_SENT, client: notSentMock.client });
    expect(notSentMock.recorded).toHaveLength(1);
    expect(notSentMock.recorded[0].isCalls).toEqual([
      [PUBLICATION_COLS.NEWSLETTER_SENT_AT, null],
      [DB_TABLES.NEWSLETTER_DISPATCHES, null],
    ]);
    expect(notSentMock.recorded[0].notCalls).toEqual([]);
  });

  it('strips * wildcards and caps q length in sanitizePostgrestIlikeTerm, and clamps oversized page numbers', async () => {
    expect(sanitizePostgrestIlikeTerm('  hello*world,()%_  ')).toBe('helloworld\\%\\_');
    expect(sanitizePostgrestIlikeTerm('a'.repeat(300))).toHaveLength(200);

    const hugePageMock = createMockSupabase({ rows: [], count: 0 });
    const res = await getAdminPublications({
      page: 999_999,
      pageSize: 25,
      client: hugePageMock.client,
    });
    expect(res.page).toBe(10_000);
    expect(hugePageMock.recorded[0].rangeCalls).toEqual([[249_975, 249_999]]);
  });
});

describe('getAdminEligibleAuthorOptions DAL query', () => {
  it('queries user_roles for roles holding publications:create, deduplicates multi-role users, and sorts alphabetically', async () => {
    const { client, recorded } = createMockSupabase({
      rows: [
        { user_id: 'u-2', user: { id: 'u-2', full_name: 'Xoán Pérez' } },
        { user_id: 'u-1', user: { id: 'u-1', full_name: 'Ana Silva' } },
        { user_id: 'u-1', user: { id: 'u-1', full_name: 'Ana Silva' } },
        { user_id: 'u-3', user: [{ id: 'u-3', full_name: 'Beatriz Souto' }] },
      ],
    });

    const options = await getAdminEligibleAuthorOptions(client);

    expect(recorded).toHaveLength(1);
    expect(recorded[0].table).toBe(DB_TABLES.USER_ROLES);
    expect(recorded[0].inCalls).toHaveLength(1);
    expect(recorded[0].inCalls[0][0]).toBe(USER_ROLE_COLS.ROLE_ID);
    const queriedRoles = recorded[0].inCalls[0][1];
    expect(queriedRoles).toEqual(
      expect.arrayContaining([
        USER_ROLES.GUEST,
        USER_ROLES.MEMBER,
        USER_ROLES.FOUNDER,
        USER_ROLES.ADMIN,
      ])
    );
    expect(queriedRoles).not.toContain(USER_ROLES.READER);

    expect(options).toEqual([
      { id: 'u-1', fullName: 'Ana Silva' },
      { id: 'u-3', fullName: 'Beatriz Souto' },
      { id: 'u-2', fullName: 'Xoán Pérez' },
    ]);
  });

  it('returns an empty list on database error', async () => {
    const { client } = createMockSupabase({ error: { message: 'db error' } });
    const options = await getAdminEligibleAuthorOptions(client);
    expect(options).toEqual([]);
  });
});
