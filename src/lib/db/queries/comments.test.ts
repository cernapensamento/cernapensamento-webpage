import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getAdminComments,
  getAdminCommentFilterOptions,
} from './comments';
import { DB_TABLES, COMMENT_COLS, PUBLICATION_COLS } from '../schema';
import { MAX_PAGE_SIZE } from '@/lib/admin/searchParams';

interface MockChain {
  from: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
  ilike: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  range: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
}

function createMockSupabase(resolved: {
  data: unknown;
  count?: number | null;
  error: unknown;
}): { client: SupabaseClient; chain: MockChain } {
  const chain: MockChain = {
    from: vi.fn(),
    select: vi.fn(),
    ilike: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
    limit: vi.fn(),
  };

  chain.from.mockReturnValue(chain);
  chain.select.mockReturnValue(chain);
  chain.ilike.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.range.mockResolvedValue(resolved);
  chain.limit.mockResolvedValue(resolved);

  return { client: chain as unknown as SupabaseClient, chain };
}

describe('Admin Comments DAL queries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('queries cross-publication comments ordered by updated_at DESC with exact count and never selects publication content', async () => {
    const pubId = '11111111-1111-4111-8111-111111111111';
    const authorId = '22222222-2222-4222-8222-222222222222';
    const commentId = '33333333-3333-4333-8333-333333333333';

    const { client, chain } = createMockSupabase({
      data: [
        {
          id: commentId,
          publication_id: pubId,
          author_id: authorId,
          content: 'Unha reflexión moi interesante sobre o texto.',
          updated_at: '2026-12-10T14:30:00.000Z',
          author: {
            id: authorId,
            full_name: 'Ana Silva',
            slug: 'ana-silva',
          },
          publication: {
            id: pubId,
            slug: 'ensaio-filosofico',
            title: { gl: 'Ensaio filosófico', es: 'Ensayo filosófico' },
            status: 'draft',
            original_language: 'gl',
          },
        },
      ],
      count: 1,
      error: null,
    });

    const result = await getAdminComments({ page: 1 }, client);

    expect(chain.from).toHaveBeenCalledWith(DB_TABLES.COMMENTS);
    const [selectClause, selectOptions] = chain.select.mock.calls[0] as [string, { count: string }];
    expect(selectOptions).toEqual({ count: 'exact' });
    // Egress guardrail: never select publications.content inside publication relation
    const pubRelationMatch = selectClause.match(/publication:publications\s*\(([\s\S]*?)\)/);
    expect(pubRelationMatch).not.toBeNull();
    expect(pubRelationMatch![1]).not.toContain(PUBLICATION_COLS.CONTENT);

    expect(chain.order).toHaveBeenCalledWith(COMMENT_COLS.UPDATED_AT, { ascending: false });
    expect(chain.range).toHaveBeenCalledWith(0, 24);

    expect(result.total).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(25);
    expect(result.totalPages).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      id: commentId,
      publication_id: pubId,
      author_id: authorId,
      content: 'Unha reflexión moi interesante sobre o texto.',
      updated_at: '2026-12-10T14:30:00.000Z',
      author: {
        id: authorId,
        full_name: 'Ana Silva',
        slug: 'ana-silva',
      },
      publication: {
        id: pubId,
        slug: 'ensaio-filosofico',
        title: { gl: 'Ensaio filosófico', es: 'Ensayo filosófico' },
        status: 'draft',
        original_language: 'gl',
      },
    });
  });

  it('applies escaped ILIKE search, valid UUID publication/author filters, and clamps pageSize to MAX_PAGE_SIZE', async () => {
    const pubId = '11111111-1111-4111-8111-111111111111';
    const authorId = '22222222-2222-4222-8222-222222222222';
    const { client, chain } = createMockSupabase({ data: [], count: 0, error: null });

    const result = await getAdminComments(
      {
        q: '100%_test\\slash',
        publicationId: pubId,
        authorId,
        page: 2,
        pageSize: 500,
      },
      client
    );

    expect(chain.ilike).toHaveBeenCalledWith(
      COMMENT_COLS.CONTENT,
      '%100\\%\\_test\\\\slash%'
    );
    expect(chain.eq).toHaveBeenCalledWith(COMMENT_COLS.PUBLICATION_ID, pubId);
    expect(chain.eq).toHaveBeenCalledWith(COMMENT_COLS.AUTHOR_ID, authorId);
    expect(chain.range).toHaveBeenCalledWith(MAX_PAGE_SIZE, MAX_PAGE_SIZE * 2 - 1);
    expect(result.pageSize).toBe(MAX_PAGE_SIZE);
  });

  it('safely ignores non-UUID publicationId and authorId filter values', async () => {
    const { client, chain } = createMockSupabase({ data: [], count: 0, error: null });

    await getAdminComments(
      {
        publicationId: 'not-a-uuid',
        authorId: 'invalid-author',
      },
      client
    );

    expect(chain.eq).not.toHaveBeenCalled();
  });

  it('fetches lightweight filter options without selecting publication content', async () => {
    const pubRows = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'artigo-1',
        title: { gl: 'Artigo 1', es: 'Artículo 1' },
        original_language: 'gl',
        status: 'published',
      },
    ];
    const userRows = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        full_name: 'Ana Silva',
        slug: 'ana-silva',
      },
    ];

    const pubSelectSpy = vi.fn();
    const userSelectSpy = vi.fn();

    const mockClient = {
      from: vi.fn((table: string) => {
        if (table === DB_TABLES.PUBLICATIONS) {
          return {
            select: pubSelectSpy.mockReturnValue({
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({ data: pubRows, error: null }),
              }),
            }),
          };
        }
        return {
          select: userSelectSpy.mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: userRows, error: null }),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const options = await getAdminCommentFilterOptions(mockClient);

    expect(options.publications).toEqual(pubRows);
    expect(options.authors).toEqual(userRows);
    expect(pubSelectSpy.mock.calls[0][0]).not.toContain(PUBLICATION_COLS.CONTENT);
  });
});
