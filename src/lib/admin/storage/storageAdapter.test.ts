import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DB_RPCS, DB_TABLES, PUBLICATION_COLS } from '@/lib/db/schema';
import {
  classifyStoragePath,
  parseStorageEntityRef,
  formatStorageBytes,
  encodeStorageCursor,
  decodeStorageCursor,
  createSupabaseStorageAdminAdapter,
  resolveStorageEntities,
  type StorageObjectItem,
} from './index';

const USER_UUID_1 = '11111111-1111-4111-8111-111111111111';
const USER_UUID_MISSING = '22222222-2222-4222-8222-222222222222';
const PUB_UUID_1 = '33333333-3333-4333-8333-333333333333';
const PUB_UUID_MISSING = '44444444-4444-4444-8444-444444444444';
const OBJ_UUID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OBJ_UUID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OBJ_UUID_3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('storage helpers', () => {
  it('classifies canonical and legacy media paths', () => {
    expect(classifyStoragePath(`users/${USER_UUID_1}/avatar-123.webp`)).toBe('user_avatar');
    expect(classifyStoragePath(`publications/${PUB_UUID_1}/cover-123.webp`)).toBe(
      'publication_cover'
    );
    expect(classifyStoragePath(`publications/${PUB_UUID_1}/inline/fig-123.webp`)).toBe(
      'publication_inline'
    );
    expect(classifyStoragePath(`publications/${PUB_UUID_1}/misc-123.webp`)).toBe(
      'publication_asset'
    );
    expect(classifyStoragePath('profiles/abc/avatar.webp')).toBe('legacy');
    expect(classifyStoragePath('portadas/old-cover.webp')).toBe('legacy');
  });

  it('parses valid user and publication UUIDs from entity-grouped paths and ignores non-UUID segments', () => {
    expect(parseStorageEntityRef(`users/${USER_UUID_1}/avatar-1.webp`)).toEqual({
      kind: 'user',
      id: USER_UUID_1,
    });
    expect(
      parseStorageEntityRef(`publications/${PUB_UUID_1.toUpperCase()}/inline/fig-1.webp`)
    ).toEqual({
      kind: 'publication',
      id: PUB_UUID_1,
    });
    expect(parseStorageEntityRef('users/general/avatar.webp')).toBeNull();
    expect(parseStorageEntityRef('portadas/media/file.webp')).toBeNull();
    expect(parseStorageEntityRef('profiles/11111111-1111-4111-8111-111111111111/a.webp')).toBeNull();
  });

  it('formats byte counts cleanly into B, KB, MB, and GB', () => {
    expect(formatStorageBytes(0)).toBe('0 B');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(1536)).toBe('1.5 KB');
    expect(formatStorageBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatStorageBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');
  });

  it('encodes and decodes opaque cursors and rejects malformed or mismatched-sort cursors', () => {
    const newestCursor = encodeStorageCursor({
      sort: 'newest',
      id: OBJ_UUID_1,
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    expect(decodeStorageCursor(newestCursor, 'newest')).toEqual({
      sort: 'newest',
      id: OBJ_UUID_1,
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    expect(decodeStorageCursor(newestCursor, 'largest')).toBeNull();

    const largestCursor = encodeStorageCursor({
      sort: 'largest',
      id: OBJ_UUID_2,
      sizeBytes: 42000,
    });
    expect(decodeStorageCursor(largestCursor, 'largest')).toEqual({
      sort: 'largest',
      id: OBJ_UUID_2,
      sizeBytes: 42000,
    });
    expect(decodeStorageCursor(largestCursor, 'newest')).toBeNull();

    // Malformed / tampered cursors fall back safely to null
    expect(decodeStorageCursor('', 'newest')).toBeNull();
    expect(decodeStorageCursor('not-valid-base64!!!', 'newest')).toBeNull();
    expect(
      decodeStorageCursor(Buffer.from('{"v":1,"sort":"newest","id":"not-a-uuid"}').toString('base64url'), 'newest')
    ).toBeNull();
    expect(
      decodeStorageCursor(Buffer.from('{"v":1,"sort":"largest","id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","sizeBytes":-5}').toString('base64url'), 'largest')
    ).toBeNull();
  });
});

describe('createSupabaseStorageAdminAdapter', () => {
  function buildMockSupabaseClient(rpcImpl: ReturnType<typeof vi.fn>) {
    return {
      rpc: rpcImpl,
      storage: {
        from: vi.fn(() => ({
          getPublicUrl: vi.fn((path: string) => ({
            data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/media/${path}` },
          })),
        })),
      },
    } as unknown as SupabaseClient;
  }

  it('declares full v1 SQL capabilities (supportsSort and supportsSearch)', () => {
    const adapter = createSupabaseStorageAdminAdapter(buildMockSupabaseClient(vi.fn()));
    expect(adapter.capabilities).toEqual({
      supportsSort: true,
      supportsSearch: true,
    });
  });

  it('returns exact aggregate stats across users, publications, and legacy prefixes', async () => {
    const rpcMock = vi.fn().mockResolvedValue({
      data: [
        {
          total_count: '12',
          total_bytes: '1048576',
          users_count: '5',
          users_bytes: '200000',
          publications_count: '6',
          publications_bytes: '800000',
          legacy_count: '1',
          legacy_bytes: '48576',
          image_count: '10',
          other_count: '2',
        },
      ],
      error: null,
    });
    const adapter = createSupabaseStorageAdminAdapter(buildMockSupabaseClient(rpcMock));

    const stats = await adapter.getStorageStats();

    expect(rpcMock).toHaveBeenCalledWith(DB_RPCS.ADMIN_GET_STORAGE_STATS);
    expect(stats).toEqual({
      totalCount: 12,
      totalBytes: 1048576,
      categories: {
        users: { count: 5, bytes: 200000 },
        publications: { count: 6, bytes: 800000 },
        legacy: { count: 1, bytes: 48576 },
      },
      fileTypes: {
        images: 10,
        other: 2,
      },
    });
  });

  it('paginates with opaque keyset cursors, clamps pageSize, and falls back on malformed cursor', async () => {
    const rpcMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: OBJ_UUID_1,
          name: `users/${USER_UUID_1}/avatar-1.webp`,
          size_bytes: '1200',
          mime_type: 'image/webp',
          created_at: '2026-12-10T12:00:00.000Z',
          updated_at: '2026-12-10T12:00:00.000Z',
        },
        {
          id: OBJ_UUID_2,
          name: `publications/${PUB_UUID_1}/cover-2.webp`,
          size_bytes: '3400',
          mime_type: 'image/webp',
          created_at: '2026-12-09T12:00:00.000Z',
          updated_at: '2026-12-09T12:00:00.000Z',
        },
        {
          id: OBJ_UUID_3,
          name: 'portadas/old-3.webp',
          size_bytes: '900',
          mime_type: 'image/webp',
          created_at: '2026-12-08T12:00:00.000Z',
          updated_at: '2026-12-08T12:00:00.000Z',
        },
      ],
      error: null,
    });

    const adapter = createSupabaseStorageAdminAdapter(buildMockSupabaseClient(rpcMock));

    // Page 1 with malformed cursor -> falls back cleanly to null cursor params
    const page1 = await adapter.listStorageObjects({
      prefix: 'users/',
      search: 'avatar',
      sort: 'newest',
      cursor: 'corrupted-cursor-string',
      pageSize: 2,
    });

    expect(rpcMock).toHaveBeenCalledWith(DB_RPCS.ADMIN_LIST_STORAGE_OBJECTS, {
      p_prefix: 'users/',
      p_search: 'avatar',
      p_sort: 'newest',
      p_cursor_created_at: null,
      p_cursor_size: null,
      p_cursor_id: null,
      p_limit: 2,
    });
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    // Page 2 using the opaque nextCursor from page 1
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          id: OBJ_UUID_3,
          name: 'portadas/old-3.webp',
          size_bytes: '900',
          mime_type: 'image/webp',
          created_at: '2026-12-08T12:00:00.000Z',
          updated_at: '2026-12-08T12:00:00.000Z',
        },
      ],
      error: null,
    });

    const page2 = await adapter.listStorageObjects({
      sort: 'newest',
      cursor: page1.nextCursor,
      pageSize: 2,
    });

    expect(rpcMock).toHaveBeenLastCalledWith(DB_RPCS.ADMIN_LIST_STORAGE_OBJECTS, {
      p_prefix: null,
      p_search: null,
      p_sort: 'newest',
      p_cursor_created_at: '2026-12-09T12:00:00.000Z',
      p_cursor_size: null,
      p_cursor_id: OBJ_UUID_2,
      p_limit: 2,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();
  });

  it('clamps requested pageSize to MAX_PAGE_SIZE (100)', async () => {
    const rpcMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const adapter = createSupabaseStorageAdminAdapter(buildMockSupabaseClient(rpcMock));

    await adapter.listStorageObjects({ pageSize: 500 });

    expect(rpcMock).toHaveBeenCalledWith(
      DB_RPCS.ADMIN_LIST_STORAGE_OBJECTS,
      expect.objectContaining({ p_limit: 100 })
    );
  });
});

describe('resolveStorageEntities', () => {
  function makeItem(path: string, id: string): StorageObjectItem {
    return {
      id,
      path,
      filename: path.split('/').pop() ?? path,
      category: classifyStoragePath(path),
      sizeBytes: 1024,
      mimeType: 'image/webp',
      createdAt: '2026-12-10T10:00:00.000Z',
      publicUrl: `https://example.supabase.co/storage/v1/object/public/media/${path}`,
      entityRef: parseStorageEntityRef(path),
    };
  }

  it('batch-resolves current-page user and publication UUIDs without selecting content and flags missing entities', async () => {
    const selectedByTable: Record<string, string> = {};
    const inIdsByTable: Record<string, string[]> = {};

    const mockClient = {
      from: vi.fn((table: string) => ({
        select: vi.fn((cols: string) => {
          selectedByTable[table] = cols;
          return {
            in: vi.fn((_col: string, ids: string[]) => {
              inIdsByTable[table] = ids;
              if (table === DB_TABLES.USERS) {
                return Promise.resolve({
                  data: [{ id: USER_UUID_1, full_name: 'Rosalía de Castro', slug: 'rosalia' }],
                  error: null,
                });
              }
              if (table === DB_TABLES.PUBLICATIONS) {
                return Promise.resolve({
                  data: [
                    {
                      id: PUB_UUID_1,
                      title: { gl: 'Ensaio en Galego', es: 'Ensayo en Español' },
                      slug: 'ensaio-en-galego',
                      original_language: 'gl',
                    },
                  ],
                  error: null,
                });
              }
              return Promise.resolve({ data: [], error: null });
            }),
          };
        }),
      })),
    } as unknown as SupabaseClient;

    const items: StorageObjectItem[] = [
      makeItem(`users/${USER_UUID_1}/avatar-1.webp`, OBJ_UUID_1),
      makeItem(`users/${USER_UUID_MISSING}/avatar-2.webp`, OBJ_UUID_2),
      makeItem(`publications/${PUB_UUID_1}/cover-1.webp`, OBJ_UUID_3),
      makeItem(`publications/${PUB_UUID_MISSING}/inline/fig.webp`, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
      makeItem('portadas/old.webp', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
    ];

    const resolved = await resolveStorageEntities(mockClient, items, 'es');

    // Egress guardrail: never select publications.content
    expect(selectedByTable[DB_TABLES.PUBLICATIONS]).not.toContain(PUBLICATION_COLS.CONTENT);
    expect(inIdsByTable[DB_TABLES.USERS]).toEqual([USER_UUID_1, USER_UUID_MISSING]);
    expect(inIdsByTable[DB_TABLES.PUBLICATIONS]).toEqual([PUB_UUID_1, PUB_UUID_MISSING]);

    expect(resolved[0].resolvedEntity).toEqual({
      kind: 'user',
      id: USER_UUID_1,
      status: 'found',
      label: 'Rosalía de Castro',
      slug: 'rosalia',
    });
    expect(resolved[1].resolvedEntity).toEqual({
      kind: 'user',
      id: USER_UUID_MISSING,
      status: 'missing',
    });
    expect(resolved[2].resolvedEntity).toEqual({
      kind: 'publication',
      id: PUB_UUID_1,
      status: 'found',
      label: 'Ensayo en Español',
      slug: 'ensaio-en-galego',
    });
    expect(resolved[3].resolvedEntity).toEqual({
      kind: 'publication',
      id: PUB_UUID_MISSING,
      status: 'missing',
    });
    expect(resolved[4].resolvedEntity).toBeNull();
  });

  it('makes zero DB queries when current page has no resolvable entity UUIDs', async () => {
    const fromMock = vi.fn();
    const mockClient = { from: fromMock } as unknown as SupabaseClient;

    const items = [makeItem('portadas/media/file.webp', OBJ_UUID_1)];
    const resolved = await resolveStorageEntities(mockClient, items, 'gl');

    expect(fromMock).not.toHaveBeenCalled();
    expect(resolved[0].resolvedEntity).toBeNull();
  });

  it('marks entities as status: unknown instead of missing when batch DB queries error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mockClient = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          in: vi.fn().mockResolvedValue({
            data: null,
            error: { message: 'connection timeout' },
          }),
        })),
      })),
    } as unknown as SupabaseClient;

    const items: StorageObjectItem[] = [
      makeItem(`users/${USER_UUID_1}/avatar-1.webp`, OBJ_UUID_1),
      makeItem(`publications/${PUB_UUID_1}/cover-1.webp`, OBJ_UUID_2),
    ];

    const resolved = await resolveStorageEntities(mockClient, items, 'gl');

    expect(resolved[0].resolvedEntity).toEqual({
      kind: 'user',
      id: USER_UUID_1,
      status: 'unknown',
    });
    expect(resolved[1].resolvedEntity).toEqual({
      kind: 'publication',
      id: PUB_UUID_1,
      status: 'unknown',
    });
    warnSpy.mockRestore();
  });
});
