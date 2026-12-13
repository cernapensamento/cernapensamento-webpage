import {
  type StorageCategory,
  STORAGE_BUCKET,
  STORAGE_FOLDERS,
} from './constants';

/**
 * Returns up to six base-36 characters from Math.random() for a filename suffix;
 * the suffix is neither cryptographically secure nor guaranteed to be unique.
 */
function generateShortSlug(): string {
  return Math.random().toString(36).substring(2, 8);
}

/**
 * Builds an entity-grouped path with a millisecond timestamp and random suffix:
 * - profile_avatar: `users/{userId}/avatar-{timestamp}-{slug}.{ext}`
 * - publication_cover: `publications/{publicationId}/cover-{timestamp}-{slug}.{ext}`
 * - publication_inline: `publications/{publicationId}/inline/{name}-{timestamp}-{slug}.{ext}`
 * Trims `entityId`, using `general` when empty. Only inline image names use
 * `originalFilename`, cleaning and truncating its stem to at most 24 characters.
 */
export function buildStoragePath(
  category: StorageCategory,
  entityId: string,
  extension: 'webp' | 'jpeg' = 'webp',
  originalFilename?: string
): string {
  const folder = STORAGE_FOLDERS[category];
  const timestamp = Date.now();
  const slug = generateShortSlug();

  const safeEntityId = entityId.trim() || 'general';

  if (category === 'profile_avatar') {
    return `${folder}/${safeEntityId}/avatar-${timestamp}-${slug}.${extension}`;
  }

  if (category === 'publication_cover') {
    return `${folder}/${safeEntityId}/cover-${timestamp}-${slug}.${extension}`;
  }

  // Publication inline image
  let safeBase = 'figure';
  if (originalFilename) {
    const rawName = originalFilename.split('.')[0] || '';
    const clean = rawName
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 24);
    if (clean) safeBase = clean;
  }

  return `${folder}/${safeEntityId}/inline/${safeBase}-${timestamp}-${slug}.${extension}`;
}

/**
 * Extracts the canonical `media` bucket and its following path, stripping query
 * and fragment suffixes. Also accepts canonical folder-relative paths (`users/`,
 * `publications/`, `_orphans/`), assigning them to `media`. Returns null for empty
 * or unrecognized input. Matching is based on string markers; URL origin and
 * ownership are not validated.
 */
export function extractBucketAndPathFromUrl(
  url: string | null | undefined
): { bucket: string; path: string } | null {
  if (!url || typeof url !== 'string') return null;

  // Check relative storage paths first so paths like `_orphans/media/...` are not misparsed by bucket markers
  const validFolders = ['users/', 'publications/', '_orphans/'];
  if (validFolders.some((f) => url.startsWith(f))) {
    return { bucket: STORAGE_BUCKET, path: url.split('?')[0].split('#')[0] };
  }

  const bucketMarker = `${STORAGE_BUCKET}/`;
  const markerIndex = url.indexOf(bucketMarker);
  if (markerIndex !== -1) {
    const afterMarker = url.substring(markerIndex + bucketMarker.length);
    const cleanPath = afterMarker.split('?')[0].split('#')[0];
    if (cleanPath) {
      return { bucket: STORAGE_BUCKET, path: cleanPath };
    }
  }

  return null;
}

/**
 * Returns only the path from a recognized bucket URL or supported relative path,
 * stripping query and fragment suffixes. Returns null for unrecognized input;
 * URL origin and ownership are not validated.
 */
export function extractStoragePathFromUrl(url: string | null | undefined): string | null {
  const result = extractBucketAndPathFromUrl(url);
  return result ? result.path : null;
}

/**
 * Extracts unique recognized storage paths from quoted img src attributes in HTML,
 * including supported relative paths. Bucket identities are discarded;
 * empty input or no recognized images returns an empty array.
 */
export function extractInlineStoragePaths(html: string | null | undefined): string[] {
  if (!html || typeof html !== 'string') return [];

  // Match any src attribute containing the storage bucket path
  const regex = /<img[^>]+src=["']([^"']+)["']/gi;
  const paths = new Set<string>();

  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const src = match[1];
    const path = extractStoragePathFromUrl(src);
    if (path) {
      paths.add(path);
    }
  }

  return Array.from(paths);
}

/**
 * Decodes and validates a storage object path against traversal, backslash, and
 * percent-encoded dot/separator attacks (`%2e`, `%2f`, `%5c`).
 * Returns the decoded path if safe, or `null` otherwise.
 */
export function decodeSafeStoragePath(path: string | null | undefined): string | null {
  if (!path || typeof path !== 'string') return null;
  if (path.includes('\\') || /%2e|%2f|%5c/i.test(path)) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }

  if (decoded.includes('\\')) return null;
  const segments = decoded.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.')) return null;

  return decoded;
}

/**
 * Verifies that a storage URL or relative path belongs to the given publication
 * (`publications/{publicationId}/...`) or legacy author-scoped folder
 * (`publications/covers/{authorId}/...`, `publications/inline/{authorId}/...`)
 * inside the canonical `media` bucket, rejecting traversal and encoded separators.
 */
export function isOwnedPublicationAssetUrl(
  url: string,
  publicationId: string,
  authorId: string | null
): boolean {
  const safePubId = publicationId.trim();
  if (!safePubId) return false;

  const extracted = extractBucketAndPathFromUrl(url);
  if (!extracted || extracted.bucket !== STORAGE_BUCKET) return false;

  const decoded = decodeSafeStoragePath(extracted.path);
  if (!decoded) return false;

  const segments = decoded.split('/').filter(Boolean);
  if (segments.length === 0) return false;

  if (
    segments.length >= 3 &&
    segments[0] === 'publications' &&
    segments[1] === safePubId &&
    safePubId !== 'covers' &&
    safePubId !== 'inline'
  ) {
    return true;
  }

  if (!authorId) return false;

  if (
    segments.length >= 4 &&
    segments[0] === 'publications' &&
    (segments[1] === 'covers' || segments[1] === 'inline') &&
    segments[2] === authorId
  ) {
    return true;
  }

  return false;
}
