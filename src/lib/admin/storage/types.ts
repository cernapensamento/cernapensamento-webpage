export const STORAGE_SORT_OPTIONS = ['newest', 'largest'] as const;
export type StorageSortOption = (typeof STORAGE_SORT_OPTIONS)[number];

export const STORAGE_PREFIX_FILTERS = ['users/', 'publications/'] as const;
export type StoragePrefixFilter = (typeof STORAGE_PREFIX_FILTERS)[number];

export const STORAGE_BUCKET_CAPACITY_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB

export type StorageObjectCategory =
  | 'user_avatar'
  | 'publication_cover'
  | 'publication_inline'
  | 'publication_asset'
  | 'legacy';

export interface StorageAdapterCapabilities {
  readonly supportsSort: boolean;
  readonly supportsSearch: boolean;
}

export interface StorageCategoryStats {
  readonly count: number;
  readonly bytes: number;
}

export interface StorageFileTypeStats {
  readonly images: number;
  readonly other: number;
}

export interface StorageStats {
  readonly totalCount: number;
  readonly totalBytes: number;
  readonly categories: {
    readonly users: StorageCategoryStats;
    readonly publications: StorageCategoryStats;
    readonly legacy: StorageCategoryStats;
  };
  readonly fileTypes: StorageFileTypeStats;
}

export interface ParsedStorageEntityRef {
  readonly kind: 'user' | 'publication';
  readonly id: string;
}

export interface ResolvedStorageEntity {
  readonly kind: 'user' | 'publication';
  readonly id: string;
  readonly status: 'found' | 'missing' | 'unknown';
  readonly label?: string;
  readonly slug?: string;
}

export interface StorageObjectItem {
  readonly id: string;
  readonly path: string;
  readonly filename: string;
  readonly category: StorageObjectCategory;
  readonly sizeBytes: number;
  readonly mimeType: string | null;
  readonly createdAt: string | null;
  readonly publicUrl: string;
  readonly entityRef: ParsedStorageEntityRef | null;
}

export interface StorageObjectWithEntity extends StorageObjectItem {
  readonly resolvedEntity: ResolvedStorageEntity | null;
}

export interface ListStorageObjectsParams {
  readonly prefix?: string;
  readonly search?: string;
  readonly sort?: StorageSortOption;
  readonly cursor?: string | null;
  readonly pageSize?: number;
}

export interface ListStorageObjectsResult {
  readonly items: StorageObjectItem[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/**
 * Provider-agnostic storage admin contract (ADR 0005).
 * v1 is backed by Supabase SQL RPCs (`supportsSort: true, supportsSearch: true`);
 * future Cloudflare R2 adapters implement the same contract with `ListObjectsV2`
 * continuation tokens (`supportsSort: false, supportsSearch: false`).
 */
export interface StorageAdminAdapter {
  readonly provider: string;
  readonly capabilities: StorageAdapterCapabilities;
  getStorageStats(): Promise<StorageStats>;
  listStorageObjects(params: ListStorageObjectsParams): Promise<ListStorageObjectsResult>;
}
