import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  listAdminTags,
  updateTagWithTranslations,
  deleteTagById,
  getPublicationSlugsByTagId,
} from './tags';
import { DB_TABLES, TAG_COLS, TAG_TRANSLATION_COLS } from '../schema';

describe('Admin tags DAL', () => {
  it('lists tags ordered by localized name ascending with live usage counts and pagination', async () => {
    const rawRows = [
      {
        id: 't-2',
        slug: 'historia',
        created_at: '2026-01-01T00:00:00Z',
        tag_translations: [
          { lang: 'gl', name: 'Historia' },
          { lang: 'es', name: 'Historia' },
        ],
        publication_tags: [{ count: 4 }],
      },
      {
        id: 't-1',
        slug: 'arte',
        created_at: '2026-01-02T00:00:00Z',
        tag_translations: [
          { lang: 'gl', name: 'Arte' },
          { lang: 'es', name: 'Zarzuela' },
        ],
        publication_tags: [{ count: 0 }],
      },
      {
        id: 't-3',
        slug: 'ensaio',
        created_at: '2026-01-03T00:00:00Z',
        tag_translations: [
          { lang: 'gl', name: 'Ensaio' },
          { lang: 'es', name: 'Ensayo' },
        ],
        publication_tags: [{ count: 12 }],
      },
    ];

    const rangeMock = vi.fn().mockResolvedValue({ data: rawRows, error: null });
    const orderMock = vi.fn().mockReturnValue({ range: rangeMock });
    const selectMock = vi.fn().mockReturnValue({ order: orderMock });
    const client = {
      from: vi.fn().mockReturnValue({ select: selectMock }),
    } as unknown as SupabaseClient;

    const glPage1 = await listAdminTags({ lang: 'gl', page: 1, pageSize: 2, client });
    expect(glPage1.totalCount).toBe(3);
    expect(glPage1.totalPages).toBe(2);
    expect(glPage1.page).toBe(1);
    expect(glPage1.pageSize).toBe(2);
    expect(glPage1.items.map((t) => t.slug)).toEqual(['arte', 'ensaio']);
    expect(glPage1.items.map((t) => t.usageCount)).toEqual([0, 12]);

    // Spanish ordering puts Ensayo -> Historia -> Zarzuela
    const esPage1 = await listAdminTags({ lang: 'es', page: 1, pageSize: 50, client });
    expect(esPage1.items.map((t) => t.slug)).toEqual(['ensaio', 'historia', 'arte']);
  });

  it('applies escaped ILIKE search across tags.slug and tag_translations.name', async () => {
    const ilikeCalls: Array<{ table: string; col: string; pattern: string }> = [];

    const client = {
      from: vi.fn((table: string) => {
        if (table === DB_TABLES.TAGS) {
          return {
            select: vi.fn((cols: string) => {
              if (cols === TAG_COLS.ID) {
                return {
                  ilike: vi.fn((col: string, pattern: string) => {
                    ilikeCalls.push({ table, col, pattern });
                    return {
                      limit: vi.fn().mockResolvedValue({ data: [{ id: 't-1' }], error: null }),
                    };
                  }),
                };
              }
              return {
                in: vi.fn().mockReturnValue({
                  order: vi.fn().mockReturnValue({
                    range: vi.fn().mockResolvedValue({
                      data: [
                        {
                          id: 't-1',
                          slug: '100-galego',
                          created_at: null,
                          tag_translations: [
                            { lang: 'gl', name: '100% Galego' },
                            { lang: 'es', name: '100% Gallego' },
                          ],
                          publication_tags: [{ count: 2 }],
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              };
            }),
          };
        }
        if (table === DB_TABLES.TAG_TRANSLATIONS) {
          return {
            select: vi.fn(() => ({
              ilike: vi.fn((col: string, pattern: string) => {
                ilikeCalls.push({ table, col, pattern });
                return {
                  limit: vi.fn().mockResolvedValue({ data: [{ tag_id: 't-1' }], error: null }),
                };
              }),
            })),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as SupabaseClient;

    const result = await listAdminTags({ lang: 'gl', q: '100%_test', page: 1, client });
    expect(ilikeCalls).toEqual([
      { table: DB_TABLES.TAGS, col: TAG_COLS.SLUG, pattern: '%100\\%\\_test%' },
      { table: DB_TABLES.TAG_TRANSLATIONS, col: TAG_TRANSLATION_COLS.NAME, pattern: '%100\\%\\_test%' },
    ]);
    expect(result.totalCount).toBe(1);
    expect(result.items[0].slug).toBe('100-galego');
  });

  it('clamps pageSize to MAX_PAGE_SIZE (100)', async () => {
    const client = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            range: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const result = await listAdminTags({ lang: 'gl', page: 1, pageSize: 500, client });
    expect(result.pageSize).toBe(100);
  });

  it('updates tag slug and both localized translations and detects silent RLS 0-row update', async () => {
    const emptyClient = {
      from: vi.fn().mockReturnValue({
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const rlsRejected = await updateTagWithTranslations(
      't-1',
      { slug: 'cultura', nameGl: 'Cultura', nameEs: 'Cultura' },
      emptyClient
    );
    expect(rlsRejected.success).toBe(false);

    const okClient = {
      from: vi.fn((table: string) => {
        if (table === DB_TABLES.TAGS) {
          return {
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                select: vi.fn().mockResolvedValue({ data: [{ id: 't-1' }], error: null }),
              }),
            }),
          };
        }
        if (table === DB_TABLES.TAG_TRANSLATIONS) {
          return {
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  select: vi.fn().mockResolvedValue({ data: [{ lang: 'gl' }], error: null }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as SupabaseClient;

    const ok = await updateTagWithTranslations(
      't-1',
      { slug: 'cultura', nameGl: 'Cultura', nameEs: 'Cultura' },
      okClient
    );
    expect(ok.success).toBe(true);
  });

  it('deletes a tag and detects 0-row silent RLS rejection', async () => {
    const emptyClient = {
      from: vi.fn().mockReturnValue({
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const failed = await deleteTagById('t-1', emptyClient);
    expect(failed.success).toBe(false);

    const okClient = {
      from: vi.fn().mockReturnValue({
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue({ data: [{ id: 't-1' }], error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const ok = await deleteTagById('t-1', okClient);
    expect(ok.success).toBe(true);
  });

  it('fetches distinct publication slugs for a tag without selecting content', async () => {
    let selectedExpr = '';
    const client = {
      from: vi.fn().mockReturnValue({
        select: vi.fn((expr: string) => {
          selectedExpr = expr;
          return {
            eq: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [
                  { publications: { slug: 'artigo-a' } },
                  { publications: { slug: 'artigo-b' } },
                  { publications: { slug: 'artigo-a' } },
                ],
                error: null,
              }),
            }),
          };
        }),
      }),
    } as unknown as SupabaseClient;

    const slugs = await getPublicationSlugsByTagId('t-1', client);
    expect(selectedExpr).not.toContain('content');
    expect(slugs).toEqual(['artigo-a', 'artigo-b']);
  });
});
