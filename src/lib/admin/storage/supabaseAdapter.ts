import type { SupabaseClient } from '@supabase/supabase-js';
import { DB_RPCS } from '@/lib/db/schema';
import { STORAGE_BUCKET } from '@/lib/storage/constants';
import {
  ADMIN_PAGE_SIZES,
  MAX_SEARCH_QUERY_LENGTH,
  clampPageSize,
} from '@/lib/admin/searchParams';
import {
  classifyStoragePath,
  decodeStorageCursor,
  encodeStorageCursor,
  extractFilename,
  parseStorageEntityRef,
} from './helpers';
import type {
  ListStorageObjectsParams,
  ListStorageObjectsResult,
  StorageAdminAdapter,
  StorageObjectItem,
  StorageSortOption,
  StorageStats,
} from './types';

interface RawStorageStatsRow {
  total_count: number | string | null;
  total_bytes: number | string | null;
  users_count: number | string | null;
  users_bytes: number | string | null;
  publications_count: number | string | null;
  publications_bytes: number | string | null;
  legacy_count: number | string | null;
  legacy_bytes: number | string | null;
  image_count?: number | string | null;
  other_count?: number | string | null;
}

interface RawStorageObjectRow {
  id: string;
  name: string;
  size_bytes: number | string | null;
  mime_type: string | null;
  created_at: string | null;
  updated_at: string | null;
}

function toSafeNumber(value: number | string | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }
  return 0;
}

/**
 * v1 Supabase SQL implementation of `StorageAdminAdapter` (ADR 0005).
 * Backed by read-only `SECURITY DEFINER` RPCs over `storage.objects` (`bucket_id = 'media'`)
 * guarded internally by `has_permission('storage:read')`.
 */
export function createSupabaseStorageAdminAdapter(
  client: SupabaseClient
): StorageAdminAdapter {
  return {
    provider: 'supabase',
    capabilities: {
      supportsSort: true,
      supportsSearch: true,
    },

    async getStorageStats(): Promise<StorageStats> {
      const { data, error } = await client.rpc(DB_RPCS.ADMIN_GET_STORAGE_STATS);
      if (error) {
        throw new Error(`Failed to fetch storage stats: ${error.message}`);
      }

      const row: RawStorageStatsRow | undefined = Array.isArray(data)
        ? (data[0] as RawStorageStatsRow | undefined)
        : (data as RawStorageStatsRow | undefined);

      return {
        totalCount: toSafeNumber(row?.total_count),
        totalBytes: toSafeNumber(row?.total_bytes),
        categories: {
          users: {
            count: toSafeNumber(row?.users_count),
            bytes: toSafeNumber(row?.users_bytes),
          },
          publications: {
            count: toSafeNumber(row?.publications_count),
            bytes: toSafeNumber(row?.publications_bytes),
          },
          legacy: {
            count: toSafeNumber(row?.legacy_count),
            bytes: toSafeNumber(row?.legacy_bytes),
          },
        },
        fileTypes: {
          images: toSafeNumber(row?.image_count),
          other: toSafeNumber(row?.other_count),
        },
      };
    },

    async listStorageObjects(
      params: ListStorageObjectsParams = {}
    ): Promise<ListStorageObjectsResult> {
      const safeLimit = clampPageSize(params.pageSize, ADMIN_PAGE_SIZES.STORAGE);
      const sort: StorageSortOption = params.sort === 'largest' ? 'largest' : 'newest';
      const prefix = params.prefix?.trim().slice(0, MAX_SEARCH_QUERY_LENGTH) || null;
      const search = params.search?.trim().slice(0, MAX_SEARCH_QUERY_LENGTH) || null;

      const decodedCursor = decodeStorageCursor(params.cursor, sort);

      const { data, error } = await client.rpc(DB_RPCS.ADMIN_LIST_STORAGE_OBJECTS, {
        p_prefix: prefix,
        p_search: search,
        p_sort: sort,
        p_cursor_created_at:
          decodedCursor && decodedCursor.sort === 'newest' ? decodedCursor.createdAt : null,
        p_cursor_size:
          decodedCursor && decodedCursor.sort === 'largest' ? decodedCursor.sizeBytes : null,
        p_cursor_id: decodedCursor ? decodedCursor.id : null,
        p_limit: safeLimit,
      });

      if (error) {
        throw new Error(`Failed to list storage objects: ${error.message}`);
      }

      const rows = (Array.isArray(data) ? data : []) as RawStorageObjectRow[];
      const hasMore = rows.length > safeLimit;
      const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
      const storageBucket = client.storage.from(STORAGE_BUCKET);

      const items: StorageObjectItem[] = pageRows.map((row) => {
        const { data: urlData } = storageBucket.getPublicUrl(row.name);
        return {
          id: row.id,
          path: row.name,
          filename: extractFilename(row.name),
          category: classifyStoragePath(row.name),
          sizeBytes: toSafeNumber(row.size_bytes),
          mimeType: row.mime_type || null,
          createdAt: row.created_at || null,
          publicUrl: urlData.publicUrl,
          entityRef: parseStorageEntityRef(row.name),
        };
      });

      let nextCursor: string | null = null;
      if (hasMore && items.length > 0) {
        const lastItem = items[items.length - 1];
        nextCursor =
          sort === 'largest'
            ? encodeStorageCursor({
                sort: 'largest',
                id: lastItem.id,
                sizeBytes: lastItem.sizeBytes,
              })
            : encodeStorageCursor({
                sort: 'newest',
                id: lastItem.id,
                createdAt: lastItem.createdAt ?? new Date(0).toISOString(),
              });
      }

      return {
        items,
        nextCursor,
        hasMore,
      };
    },
  };
}
