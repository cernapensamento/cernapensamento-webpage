import type {
  ParsedStorageEntityRef,
  StorageObjectCategory,
  StorageSortOption,
} from './types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DecodedNewestCursor {
  readonly sort: 'newest';
  readonly id: string;
  readonly createdAt: string;
}

export interface DecodedLargestCursor {
  readonly sort: 'largest';
  readonly id: string;
  readonly sizeBytes: number;
}

export type DecodedStorageCursor = DecodedNewestCursor | DecodedLargestCursor;

/**
 * Classifies a `media` bucket object path into an operational display category.
 */
export function classifyStoragePath(path: string): StorageObjectCategory {
  if (path.startsWith('users/')) return 'user_avatar';
  if (path.startsWith('publications/')) {
    const segments = path.split('/');
    if (segments[2] === 'inline') return 'publication_inline';
    const filename = segments[segments.length - 1] ?? '';
    if (filename.startsWith('cover-')) return 'publication_cover';
    return 'publication_asset';
  }
  if (path.startsWith('_orphans/')) return 'orphan';
  return 'legacy';
}

/**
 * Extracts the trailing filename segment from a storage object path.
 */
export function extractFilename(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

/**
 * Parses `{userId}` or `{publicationId}` UUIDs from canonical entity-grouped paths:
 * - `users/{uuid}/...`
 * - `publications/{uuid}/...`
 */
export function parseStorageEntityRef(path: string): ParsedStorageEntityRef | null {
  const segments = path.split('/');
  if (segments.length < 3) return null;

  const [root, candidateId] = segments;
  if (!candidateId || !UUID_REGEX.test(candidateId)) return null;

  if (root === 'users') {
    return { kind: 'user', id: candidateId.toLowerCase() };
  }
  if (root === 'publications') {
    return { kind: 'publication', id: candidateId.toLowerCase() };
  }

  return null;
}

/**
 * Formats a non-negative byte total into a human-readable unit string (B, KB, MB, GB).
 */
export function formatStorageBytes(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safeBytes < 1024) return `${Math.round(safeBytes)} B`;
  const kb = safeBytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/**
 * Encodes a Supabase SQL keyset cursor into an opaque URL-safe string.
 */
export function encodeStorageCursor(payload: DecodedStorageCursor): string {
  const json = JSON.stringify({ v: 1, ...payload });
  return Buffer.from(json, 'utf8').toString('base64url');
}

/**
 * Decodes and validates an opaque keyset cursor for the active sort mode.
 * Returns null on any malformed, tampered, or sort-mismatched cursor so callers
 * safely fall back to the start of the listing.
 */
export function decodeStorageCursor(
  cursor: string | null | undefined,
  expectedSort: StorageSortOption
): DecodedStorageCursor | null {
  if (!cursor || typeof cursor !== 'string' || cursor.length > 512) {
    return null;
  }

  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object') return null;

    const record = parsed as Record<string, unknown>;
    if (record.v !== 1 || record.sort !== expectedSort) return null;
    if (typeof record.id !== 'string' || !UUID_REGEX.test(record.id)) return null;

    if (expectedSort === 'newest') {
      if (typeof record.createdAt !== 'string' || Number.isNaN(Date.parse(record.createdAt))) {
        return null;
      }
      return {
        sort: 'newest',
        id: record.id,
        createdAt: record.createdAt,
      };
    }

    if (
      typeof record.sizeBytes !== 'number' ||
      !Number.isSafeInteger(record.sizeBytes) ||
      record.sizeBytes < 0
    ) {
      return null;
    }

    return {
      sort: 'largest',
      id: record.id,
      sizeBytes: record.sizeBytes,
    };
  } catch {
    return null;
  }
}
