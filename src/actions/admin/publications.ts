'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { i18n, resolveLocale, type Locale } from '@/i18n-config';
import { getDictionary } from '@/dictionaries';
import { requireAdminPermission } from './auth';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';
import {
  DB_RPCS,
  DB_TABLES,
  PERMISSIONS,
  PUBLICATION_COLS,
  PUBLICATION_STATUSES,
  deletePublication,
  formatDbError,
  getPublicationAssetsForCleanup,
  setPublicationPinned,
  updatePublicationStatus,
  type PublicationStatus,
} from '@/lib/db';
import {
  saveArticleAction,
  type SaveArticleInput,
  type SaveArticleResult,
} from '@/actions/articles';
import {
  cleanupPublicationImages,
  isOwnedPublicationAssetUrl,
  sweepPublicationStorageFolder,
} from '@/lib/storage';
import { logAdminAction } from '@/lib/admin/logger';
import { isValidUuid } from '@/lib/admin/validation';

export interface AdminPublicationActionResult {
  success: boolean;
  error?: string;
}

const VALID_STATUS_SET = new Set<string>(Object.values(PUBLICATION_STATUSES));
const INLINE_IMG_TAG_REGEX = /<img\b[^>]*\ssrc=(["'])([^"']+)\1[^>]*>/gi;

function revalidateAdminPublicationPaths(
  slug?: string | null,
  options: { includeCascadeTargets?: boolean } = {}
): void {
  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}`);
    revalidatePath(`/${loc}/articulos`);
    revalidatePath(`/${loc}/noticias`);
    revalidatePath(`/${loc}/escritorio`);
    revalidatePath(`/${loc}/admin/publications`);
    if (options.includeCascadeTargets) {
      revalidatePath(`/${loc}/admin/comments`);
      revalidatePath(`/${loc}/admin/tags`);
      revalidatePath(`/${loc}/autores`);
    }
    if (slug) {
      revalidatePath(`/${loc}/articulo/${slug}`);
    }
  }
}

async function fetchPublicationLightMeta(
  supabase: SupabaseClient,
  publicationId: string
): Promise<{ slug: string | null; status: string | null } | null> {
  const { data } = await supabase
    .from(DB_TABLES.PUBLICATIONS)
    .select(`${PUBLICATION_COLS.SLUG}, ${PUBLICATION_COLS.STATUS}`)
    .eq(PUBLICATION_COLS.ID, publicationId)
    .maybeSingle();

  if (!data) return null;
  const row = data as Record<string, unknown>;
  return {
    slug: typeof row[PUBLICATION_COLS.SLUG] === 'string' ? (row[PUBLICATION_COLS.SLUG] as string) : null,
    status: typeof row[PUBLICATION_COLS.STATUS] === 'string' ? (row[PUBLICATION_COLS.STATUS] as string) : null,
  };
}

function isLanguageContentConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string; details?: string };
  const combined = `${err.message ?? ''} ${err.details ?? ''}`.toLowerCase();
  return (
    combined.includes('publications_language_content_check') ||
    (err.code === '23514' && combined.includes('language_content'))
  );
}

function filterOwnedPublicationInlineHtml(
  html: string | null | undefined,
  publicationId: string,
  authorId: string | null
): string | null {
  if (!html || typeof html !== 'string') return null;

  let hasOwnedImg = false;
  const filtered = html.replace(INLINE_IMG_TAG_REGEX, (fullTag, _quote: string, src: string) => {
    if (isOwnedPublicationAssetUrl(src, publicationId, authorId)) {
      hasOwnedImg = true;
      return fullTag;
    }
    return '';
  });

  return hasOwnedImg ? filtered : null;
}

/**
 * Inline status override for `/[lang]/admin/publications`.
 * Enforces `publications:publish` when transitioning to `published` and
 * `publications:update_any` when reverting to `draft` or `in_review`.
 */
export async function adminUpdatePublicationStatusAction(
  publicationId: string,
  newStatus: PublicationStatus,
  lang: Locale | string = i18n.defaultLocale
): Promise<AdminPublicationActionResult> {
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);
  const errDict = dict.admin.publications.errors;

  try {
    const requiredPermission =
      newStatus === PUBLICATION_STATUSES.PUBLISHED
        ? PERMISSIONS.PUBLICATIONS_PUBLISH
        : PERMISSIONS.PUBLICATIONS_UPDATE_ANY;

    const auth = await requireAdminPermission(requiredPermission);
    if (!auth.ok) {
      if (auth.code === 'UNAUTHORIZED') {
        return { success: false, error: errDict.unauthorized };
      }
      logAdminAction({
        actorId: auth.user.id,
        action: 'publication.status_override',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'missing_permission', requiredPermission, toStatus: newStatus },
      });
      return { success: false, error: errDict.forbidden };
    }
    const { user } = auth;

    if (!VALID_STATUS_SET.has(newStatus)) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.status_override',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'invalid_status', toStatus: newStatus },
      });
      return { success: false, error: errDict.invalidStatus };
    }

    if (!isValidUuid(publicationId)) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.status_override',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'invalid_publication_id', toStatus: newStatus },
      });
      return { success: false, error: errDict.notFound };
    }

    const supabase = await createServerSupabaseClient();
    const meta = await fetchPublicationLightMeta(supabase, publicationId);

    const { success, error } = await updatePublicationStatus(publicationId, newStatus, supabase);

    if (!success && !error) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.status_override',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: {
          reason: 'rls_no_rows_affected',
          fromStatus: meta?.status ?? null,
          toStatus: newStatus,
        },
      });
      return { success: false, error: errDict.forbidden };
    }

    if (!success || error) {
      const isIncompleteDraft = isLanguageContentConstraintError(error);
      logAdminAction({
        actorId: user.id,
        action: 'publication.status_override',
        entityType: 'publication',
        entityId: publicationId,
        status: 'error',
        metadata: {
          fromStatus: meta?.status ?? null,
          toStatus: newStatus,
          constraintError: isIncompleteDraft,
          dbError: formatDbError(error),
        },
      });
      return {
        success: false,
        error: isIncompleteDraft ? errDict.incompleteDraft : errDict.statusUpdateFailed,
      };
    }

    revalidateAdminPublicationPaths(meta?.slug);

    logAdminAction({
      actorId: user.id,
      action: 'publication.status_override',
      entityType: 'publication',
      entityId: publicationId,
      status: 'success',
      metadata: {
        slug: meta?.slug ?? null,
        fromStatus: meta?.status ?? null,
        toStatus: newStatus,
      },
    });

    return { success: true };
  } catch (err) {
    console.error('[Action:adminUpdatePublicationStatus] Unexpected error:', formatDbError(err));
    return { success: false, error: errDict.serverError };
  }
}

/**
 * Inline pin/unpin toggle for `/[lang]/admin/publications`.
 * Enforces `publications:pin`.
 */
export async function adminTogglePublicationPinAction(
  publicationId: string,
  isPinned: boolean,
  lang: Locale | string = i18n.defaultLocale
): Promise<AdminPublicationActionResult> {
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);
  const errDict = dict.admin.publications.errors;

  try {
    const auth = await requireAdminPermission(PERMISSIONS.PUBLICATIONS_PIN);
    if (!auth.ok) {
      if (auth.code === 'UNAUTHORIZED') {
        return { success: false, error: errDict.unauthorized };
      }
      logAdminAction({
        actorId: auth.user.id,
        action: 'publication.pin_toggle',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'missing_permission', isPinned },
      });
      return { success: false, error: errDict.forbidden };
    }
    const { user } = auth;

    if (!isValidUuid(publicationId)) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.pin_toggle',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'invalid_publication_id' },
      });
      return { success: false, error: errDict.notFound };
    }

    if (typeof isPinned !== 'boolean') {
      logAdminAction({
        actorId: user.id,
        action: 'publication.pin_toggle',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'invalid_pinned_flag' },
      });
      return { success: false, error: errDict.pinUpdateFailed };
    }

    const supabase = await createServerSupabaseClient();
    const meta = await fetchPublicationLightMeta(supabase, publicationId);

    const { success, error } = await setPublicationPinned(publicationId, isPinned, supabase);
    if (!success && !error) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.pin_toggle',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'rls_no_rows_affected', isPinned },
      });
      return { success: false, error: errDict.forbidden };
    }

    if (!success || error) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.pin_toggle',
        entityType: 'publication',
        entityId: publicationId,
        status: 'error',
        metadata: { isPinned, dbError: formatDbError(error) },
      });
      return { success: false, error: errDict.pinUpdateFailed };
    }

    revalidateAdminPublicationPaths(meta?.slug);

    logAdminAction({
      actorId: user.id,
      action: 'publication.pin_toggle',
      entityType: 'publication',
      entityId: publicationId,
      status: 'success',
      metadata: { slug: meta?.slug ?? null, isPinned },
    });

    return { success: true };
  } catch (err) {
    console.error('[Action:adminTogglePublicationPin] Unexpected error:', formatDbError(err));
    return { success: false, error: errDict.serverError };
  }
}

/**
 * Protected hard-delete for `/[lang]/admin/publications`.
 * Enforces `publications:delete_any` across all statuses (`draft`, `in_review`, `published`),
 * runs authenticated RLS deletion first (cascading `comments`, `publication_tags`,
 * `newsletter_dispatches`), then performs best-effort Storage cleanup across all locale keys.
 */
export async function adminDeletePublicationAction(
  publicationId: string,
  lang: Locale | string = i18n.defaultLocale
): Promise<AdminPublicationActionResult> {
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);
  const errDict = dict.admin.publications.errors;

  try {
    const auth = await requireAdminPermission(PERMISSIONS.PUBLICATIONS_DELETE_ANY);
    if (!auth.ok) {
      if (auth.code === 'UNAUTHORIZED') {
        return { success: false, error: errDict.unauthorized };
      }
      logAdminAction({
        actorId: auth.user.id,
        action: 'publication.delete',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'missing_permission' },
      });
      return { success: false, error: errDict.forbidden };
    }
    const { user } = auth;

    if (!isValidUuid(publicationId)) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.delete',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'invalid_publication_id' },
      });
      return { success: false, error: errDict.notFound };
    }

    const supabase = await createServerSupabaseClient();
    const [meta, pubAssets] = await Promise.all([
      fetchPublicationLightMeta(supabase, publicationId),
      getPublicationAssetsForCleanup(publicationId, supabase),
    ]);

    const { success, error } = await deletePublication(publicationId, supabase);
    if (!success || error) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.delete',
        entityType: 'publication',
        entityId: publicationId,
        status: 'error',
        metadata: { slug: meta?.slug ?? null, dbError: formatDbError(error) },
      });
      return { success: false, error: errDict.deleteFailed };
    }

    // Best-effort Storage sweep using caller's authenticated RLS client (`media:delete_any`)
    try {
      await sweepPublicationStorageFolder(supabase, publicationId);
    } catch (sweepErr) {
      console.error(
        '[Action:adminDeletePublication] Failed to sweep publication folder:',
        formatDbError(sweepErr)
      );
    }

    if (pubAssets) {
      const safeCoverUrl =
        pubAssets.cover_image_url &&
        isOwnedPublicationAssetUrl(pubAssets.cover_image_url, publicationId, pubAssets.author_id)
          ? pubAssets.cover_image_url
          : null;
      const safeContentGl = filterOwnedPublicationInlineHtml(
        pubAssets.content?.gl,
        publicationId,
        pubAssets.author_id
      );
      const safeContentEs = filterOwnedPublicationInlineHtml(
        pubAssets.content?.es,
        publicationId,
        pubAssets.author_id
      );

      if (safeCoverUrl || safeContentGl || safeContentEs) {
        try {
          await cleanupPublicationImages(supabase, {
            coverUrl: safeCoverUrl,
            contentGl: safeContentGl,
            contentEs: safeContentEs,
          });
        } catch (cleanupErr) {
          console.error(
            '[Action:adminDeletePublication] Failed to cleanup publication images:',
            formatDbError(cleanupErr)
          );
        }
      }
    }

    revalidateAdminPublicationPaths(meta?.slug, { includeCascadeTargets: true });

    logAdminAction({
      actorId: user.id,
      action: 'publication.delete',
      entityType: 'publication',
      entityId: publicationId,
      status: 'success',
      metadata: {
        slug: meta?.slug ?? null,
        previousStatus: meta?.status ?? null,
      },
    });

    return { success: true };
  } catch (err) {
    console.error('[Action:adminDeletePublication] Unexpected error:', formatDbError(err));
    return { success: false, error: errDict.serverError };
  }
}

interface ReassignAuthorRpcRow {
  publication_id?: string | null;
  previous_author_id?: string | null;
  new_author_id?: string | null;
  slug?: string | null;
  previous_author_slug?: string | null;
  new_author_slug?: string | null;
}

function isIneligibleAuthorError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string; details?: string };
  const combined = `${err.message ?? ''} ${err.details ?? ''}`.toLowerCase();
  return (
    err.code === '22023' ||
    combined.includes('publications:create') ||
    combined.includes('not eligible')
  );
}

/**
 * Inline author reassignment for `/[lang]/admin/publications`.
 * Enforces `admin:access` and `publications:update_any` and invokes the
 * permission-checked `reassign_publication_author` SECURITY DEFINER RPC.
 */
export async function adminReassignPublicationAuthorAction(
  publicationId: string,
  newAuthorId: string,
  lang: Locale | string = i18n.defaultLocale
): Promise<AdminPublicationActionResult> {
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);
  const errDict = dict.admin.publications.errors;

  try {
    const auth = await requireAdminPermission(PERMISSIONS.PUBLICATIONS_UPDATE_ANY);
    if (!auth.ok) {
      if (auth.code === 'UNAUTHORIZED') {
        return { success: false, error: errDict.unauthorized };
      }
      logAdminAction({
        actorId: auth.user.id,
        action: 'publication.reassign_author',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'missing_permission', newAuthorId },
      });
      return { success: false, error: errDict.forbidden };
    }
    const { user } = auth;

    if (!isValidUuid(publicationId) || !isValidUuid(newAuthorId)) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.reassign_author',
        entityType: 'publication',
        entityId: publicationId,
        status: 'blocked',
        metadata: { reason: 'invalid_uuid', newAuthorId },
      });
      return { success: false, error: errDict.notFound };
    }

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc(DB_RPCS.REASSIGN_PUBLICATION_AUTHOR, {
      p_publication_id: publicationId,
      p_new_author_id: newAuthorId,
    });

    if (error) {
      const rpcCode = (error as { code?: string }).code;
      const mappedError = isIneligibleAuthorError(error)
        ? errDict.ineligibleAuthor
        : rpcCode === 'P0002'
          ? errDict.notFound
          : rpcCode === '42501'
            ? errDict.forbidden
            : errDict.reassignAuthorFailed;

      logAdminAction({
        actorId: user.id,
        action: 'publication.reassign_author',
        entityType: 'publication',
        entityId: publicationId,
        status: 'error',
        metadata: {
          newAuthorId,
          rpcCode: rpcCode ?? null,
          dbError: formatDbError(error),
        },
      });
      return { success: false, error: mappedError };
    }

    const row = (Array.isArray(data) ? data[0] : data) as ReassignAuthorRpcRow | null;
    revalidateAdminPublicationPaths(row?.slug);
    for (const loc of i18n.locales) {
      revalidatePath(`/${loc}/autores`);
      if (row?.previous_author_slug) {
        revalidatePath(`/${loc}/autor/${row.previous_author_slug}`);
      }
      if (row?.new_author_slug && row.new_author_slug !== row.previous_author_slug) {
        revalidatePath(`/${loc}/autor/${row.new_author_slug}`);
      }
    }

    logAdminAction({
      actorId: user.id,
      action: 'publication.reassign_author',
      entityType: 'publication',
      entityId: publicationId,
      status: 'success',
      metadata: {
        previousAuthorId: row?.previous_author_id ?? null,
        newAuthorId: row?.new_author_id ?? newAuthorId,
        slug: row?.slug ?? null,
      },
    });

    return { success: true };
  } catch (err) {
    console.error('[Action:adminReassignPublicationAuthor] Unexpected error:', formatDbError(err));
    return { success: false, error: errDict.serverError };
  }
}

/**
 * Direct publication save wrapper for `/[lang]/admin/publications/[slug]/edit`.
 * Enforces `admin:access` + `publications:update_any` without requiring `desk:access`,
 * delegates to `saveArticleAction`, revalidates Admin publication routes, and emits
 * structured server/Sentry logs.
 */
export async function adminSavePublicationAction(
  input: SaveArticleInput
): Promise<SaveArticleResult> {
  const locale = resolveLocale(input.lang);
  const dict = await getDictionary(locale);
  const errDict = dict.admin.publications.errors;
  const targetEntityId = input.id ?? 'unknown';

  try {
    const auth = await requireAdminPermission(PERMISSIONS.PUBLICATIONS_UPDATE_ANY);
    if (!auth.ok) {
      if (auth.code === 'UNAUTHORIZED') {
        return { success: false, error: errDict.unauthorized };
      }
      logAdminAction({
        actorId: auth.user.id,
        action: 'publication.edit',
        entityType: 'publication',
        entityId: targetEntityId,
        status: 'blocked',
        metadata: { reason: 'missing_permission', editorAction: input.action },
      });
      return { success: false, error: errDict.forbidden };
    }
    const { user } = auth;

    if (!isValidUuid(input?.id)) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.edit',
        entityType: 'publication',
        entityId: targetEntityId,
        status: 'blocked',
        metadata: { reason: 'invalid_publication_id', editorAction: input.action },
      });
      return { success: false, error: errDict.notFound };
    }

    const result = await saveArticleAction(input);

    if (!result.success) {
      logAdminAction({
        actorId: user.id,
        action: 'publication.edit',
        entityType: 'publication',
        entityId: result.id ?? targetEntityId,
        status: 'error',
        metadata: {
          editorAction: input.action,
          error: result.error ?? null,
        },
      });
      return result;
    }

    for (const loc of i18n.locales) {
      revalidatePath(`/${loc}/admin/publications`);
      if (result.slug) {
        revalidatePath(`/${loc}/admin/publications/${result.slug}/edit`);
      }
    }

    logAdminAction({
      actorId: user.id,
      action: 'publication.edit',
      entityType: 'publication',
      entityId: result.id ?? targetEntityId,
      status: 'success',
      metadata: {
        slug: result.slug ?? null,
        editorAction: input.action,
      },
    });

    return result;
  } catch (err) {
    console.error('[Action:adminSavePublication] Unexpected error:', formatDbError(err));
    return { success: false, error: errDict.serverError };
  }
}
