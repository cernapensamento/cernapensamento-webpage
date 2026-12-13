import type { SupabaseClient } from '@supabase/supabase-js';
import {
  STORAGE_BUCKET,
  STORAGE_PRESETS,
  ALLOWED_IMAGE_MIME_TYPES,
  type StorageCategory,
} from './constants';
import { prepareImageForUpload } from './compress';
import {
  decodeSafeStoragePath,
  extractBucketAndPathFromUrl,
  extractInlineStoragePaths,
  isOwnedPublicationAssetUrl,
} from './paths';

export * from './constants';
export * from './compress';
export * from './paths';

export interface UploadStorageImageOptions {
  /**
   * @deprecated Uploads now route through `POST /api/storage/upload` using the server SSR client.
   * Kept optional for backwards compatibility with existing callers.
   */
  supabase?: SupabaseClient;
  file: File | Blob;
  category: StorageCategory;
  userId?: string;
  publicationId?: string;
  /**
   * @deprecated Superseded asset cleanup is now the caller's responsibility after
   * successful persistence (e.g. using `removeStorageImages`). This prevents deleting
   * assets if saving fails or is cancelled.
   */
  previousUrl?: string | null;
  originalFilename?: string;
}

export interface UploadStorageImageResult {
  publicUrl: string;
  path: string;
  width: number;
  height: number;
}

/**
 * Validates, conditionally pre-resizes on the client (when > ~3.5 MB or exceeding
 * category pixel bounds), and uploads an image via `POST /api/storage/upload`.
 * Rejects with `INVALID_FORMAT` for a nonempty unsupported MIME type or
 * `FILE_TOO_LARGE:<rounded MiB limit>` when the input exceeds its size limit.
 */
export async function uploadStorageImage({
  file,
  category,
  userId,
  publicationId,
  originalFilename,
}: UploadStorageImageOptions): Promise<UploadStorageImageResult> {
  const preset = STORAGE_PRESETS[category];

  // 1. Validation
  if (file.type && !(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
    throw new Error('INVALID_FORMAT');
  }

  if (file.size > preset.maxInputBytes) {
    const maxMb = Math.round(preset.maxInputBytes / (1024 * 1024));
    throw new Error(`FILE_TOO_LARGE:${maxMb}`);
  }

  // 2. Conditional client-side pre-resize (only when > ~3.5 MB or exceeding max pixel bounds)
  const payloadFile = await prepareImageForUpload(file, category);

  // 3. POST multipart form data to the hybrid WebP upload endpoint
  const filename = originalFilename || (file instanceof File ? file.name : 'upload');
  const formData = new FormData();
  formData.append('file', payloadFile, filename);
  formData.append('category', category);
  if (userId) {
    formData.append('userId', userId);
  }
  if (publicationId) {
    formData.append('publicationId', publicationId);
  }
  if (originalFilename) {
    formData.append('originalFilename', originalFilename);
  }

  const response = await fetch('/api/storage/upload', {
    method: 'POST',
    body: formData,
  });

  const data = (await response.json().catch(() => null)) as
    | (UploadStorageImageResult & { error?: string })
    | null;

  if (!response.ok || !data?.publicUrl) {
    throw new Error(data?.error || 'UPLOAD_FAILED');
  }

  return {
    publicUrl: data.publicUrl,
    path: data.path,
    width: data.width,
    height: data.height,
  };
}

const STORAGE_LIST_PAGE_SIZE = 1000;
const STORAGE_REMOVE_BATCH_SIZE = 1000;

async function removeStoragePathsInBatches(
  supabase: SupabaseClient,
  bucket: string,
  paths: string[],
  errorContext: string
): Promise<void> {
  for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH_SIZE) {
    const chunk = paths.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
    const { error } = await supabase.storage.from(bucket).remove(chunk);
    if (error) {
      console.error(`${errorContext}:`, error.message);
    }
  }
}

/**
 * Attempts deletion of recognized storage URLs or relative paths, deduplicated
 * per bucket; relative paths use `media`. Empty and unrecognized inputs are skipped.
 * Errors returned by storage are ignored; thrown SDK errors propagate.
 */
export async function removeStorageImages(
  supabase: SupabaseClient,
  urlsOrPaths: (string | null | undefined)[]
): Promise<void> {
  const bucketMap = new Map<string, Set<string>>();

  for (const item of urlsOrPaths) {
    const extracted = extractBucketAndPathFromUrl(item);
    if (extracted) {
      if (!bucketMap.has(extracted.bucket)) {
        bucketMap.set(extracted.bucket, new Set());
      }
      bucketMap.get(extracted.bucket)!.add(extracted.path);
    }
  }

  for (const [bucket, pathSet] of bucketMap.entries()) {
    const paths = Array.from(pathSet);
    if (paths.length > 0) {
      await removeStoragePathsInBatches(
        supabase,
        bucket,
        paths,
        `Failed to remove storage images from '${bucket}'`
      );
    }
  }
}

export interface PublicationAssetOwnership {
  publicationId: string;
  authorId: string | null;
}

/**
 * Attempts deletion of the cover and unique recognized inline image paths from
 * all locale entries present in `content` (and legacy `contentGl`/`contentEs` params).
 * Inline paths are resolved in `media`; the cover retains its recognized bucket.
 * When `ownership` is provided, every extracted candidate path (cover and inline)
 * is verified via `isOwnedPublicationAssetUrl` after path extraction and before
 * calling `removeStorageImages`, preventing HTML-level regex bypasses from deleting
 * foreign or unowned storage objects.
 * Returned storage errors are ignored, while thrown SDK errors propagate.
 * Empty input performs no deletions.
 */
export async function cleanupPublicationImages(
  supabase: SupabaseClient,
  {
    coverUrl,
    content,
    contentGl,
    contentEs,
    ownership,
  }: {
    coverUrl?: string | null;
    content?: Record<string, string | null | undefined> | null;
    contentGl?: string | null;
    contentEs?: string | null;
    ownership?: PublicationAssetOwnership;
  }
): Promise<void> {
  const htmlValues: (string | null | undefined)[] = [
    ...(content ? Object.values(content) : []),
    contentGl,
    contentEs,
  ];
  const inlinePaths = htmlValues.flatMap((html) => extractInlineStoragePaths(html));

  const candidateItems = Array.from(
    new Set([...(coverUrl ? [coverUrl] : []), ...inlinePaths])
  );

  const allItems = ownership
    ? candidateItems.filter((item) =>
        isOwnedPublicationAssetUrl(item, ownership.publicationId, ownership.authorId)
      )
    : candidateItems;

  if (allItems.length > 0) {
    await removeStorageImages(supabase, allItems);
  }
}

/**
 * Lists and removes all objects under `publications/{publicationId}/` in the primary
 * `media` bucket, including top-level cover files and nested `inline/` files.
 * Returned storage errors are logged and ignored so post-deletion cleanup never masks
 * a completed database deletion.
 */
export async function sweepPublicationStorageFolder(
  supabase: SupabaseClient,
  publicationId: string
): Promise<void> {
  const safeId = publicationId.trim();
  if (!safeId) return;

  const rootPrefix = `publications/${safeId}`;
  const prefixesToScan = [rootPrefix, `${rootPrefix}/inline`];
  const pathsToRemove = new Set<string>();

  for (const prefix of prefixesToScan) {
    let offset = 0;

    while (true) {
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .list(prefix, { limit: STORAGE_LIST_PAGE_SIZE, offset });

      if (error) {
        console.error(`Failed to list storage folder '${prefix}':`, error.message);
        break;
      }

      const items = data ?? [];
      for (const item of items) {
        // Subfolder placeholders returned by Supabase Storage have id === null
        if (!item.name || item.id === null) continue;
        pathsToRemove.add(`${prefix}/${item.name}`);
      }

      if (items.length < STORAGE_LIST_PAGE_SIZE) {
        break;
      }

      offset += items.length;
    }
  }

  const paths = Array.from(pathsToRemove);
  if (paths.length > 0) {
    await removeStoragePathsInBatches(
      supabase,
      STORAGE_BUCKET,
      paths,
      `Failed to sweep storage folder '${rootPrefix}'`
    );
  }
}

export interface UserAvatarSweepResult {
  ok: boolean;
  removedCount: number;
  warnings: string[];
}

function isOwnedUserAvatarPath(path: string, userId: string): boolean {
  if (!userId) return false;
  const decoded = decodeSafeStoragePath(path);
  if (!decoded) return false;

  return (
    decoded.startsWith(`users/${userId}/`) ||
    decoded.startsWith(`profiles/${userId}/`) ||
    decoded.startsWith(`avatares/${userId}/`)
  );
}

/**
 * Best-effort sweep of a deleted user's avatar folder (`users/{userId}/`) in `media`,
 * plus any owned legacy avatar URL (e.g. `profiles/{userId}/...`).
 * Uses the caller's authenticated RLS-backed client (`media:delete_any`) and never
 * throws so Storage failures cannot mask a completed account deletion.
 */
export async function sweepUserAvatarStorageFolder(
  supabase: SupabaseClient,
  userId: string,
  legacyAvatarUrl?: string | null
): Promise<UserAvatarSweepResult> {
  const safeId = userId.trim();
  if (!safeId) {
    return { ok: true, removedCount: 0, warnings: [] };
  }

  const rootPrefix = `users/${safeId}`;
  const pathsByBucket = new Map<string, Set<string>>();
  const warnings: string[] = [];

  const addPath = (bucket: string, path: string) => {
    if (!pathsByBucket.has(bucket)) {
      pathsByBucket.set(bucket, new Set());
    }
    pathsByBucket.get(bucket)!.add(path);
  };

  try {
    let offset = 0;

    while (true) {
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .list(rootPrefix, { limit: STORAGE_LIST_PAGE_SIZE, offset });

      if (error) {
        const msg = `Failed to list storage folder '${rootPrefix}': ${error.message}`;
        console.error(msg);
        warnings.push(msg);
        break;
      }

      const items = data ?? [];
      for (const item of items) {
        if (!item.name || item.id === null) continue;
        addPath(STORAGE_BUCKET, `${rootPrefix}/${item.name}`);
      }

      if (items.length < STORAGE_LIST_PAGE_SIZE) {
        break;
      }

      offset += items.length;
    }

    if (legacyAvatarUrl) {
      const extracted = extractBucketAndPathFromUrl(legacyAvatarUrl);
      if (extracted && isOwnedUserAvatarPath(extracted.path, safeId)) {
        addPath(extracted.bucket, extracted.path);
      }
    }

    let removedCount = 0;
    for (const [bucket, pathSet] of pathsByBucket.entries()) {
      const paths = Array.from(pathSet);
      for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH_SIZE) {
        const chunk = paths.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
        const { error } = await supabase.storage.from(bucket).remove(chunk);
        if (error) {
          const msg = `Failed to sweep user avatar storage in '${bucket}': ${error.message}`;
          console.error(msg);
          warnings.push(msg);
        } else {
          removedCount += chunk.length;
        }
      }
    }

    return {
      ok: warnings.length === 0,
      removedCount,
      warnings,
    };
  } catch (err) {
    const msg = `Unexpected error sweeping user avatar storage '${rootPrefix}': ${
      err instanceof Error ? err.message : String(err)
    }`;
    console.error(msg);
    warnings.push(msg);
    return {
      ok: false,
      removedCount: 0,
      warnings,
    };
  }
}
