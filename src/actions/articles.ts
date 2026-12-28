"use server";

import { revalidatePath } from 'next/cache';
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { getAuthenticatedUser } from '@/lib/auth';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';
import { getDictionary } from '@/dictionaries';
import { i18n, isSupportedLocale, type Locale } from '@/i18n-config';
import {
  hasMeaningfulHtmlContent,
  type PublicationLanguageMode,
} from '@/lib/i18n/publicationLanguage';
import {
  updatePublicationStatus,
  getPublicationCards,
  getPublicationById,
  getPublicationAssetsForCleanup,
  deletePublication,
  createPublication,
  updatePublication,
  syncPublicationTagsBySlugs,
  formatDbError,
  normalizePublicationType,
  canEditPublication,
  hasPermission,
  hasAnyPermission,
  PERMISSIONS,
  PUBLICATION_COLS,
  MAX_COVER_CAPTION_LENGTH,
  PUBLICATION_STATUSES,
  EDITOR_ACTIONS,
  isPublishAction,
  type PublicationStatus,
  type PublicationType,
  type PublicationTypeValue,
  type PublicationCardItem,
  type PublicationStatusValue,
  type EditorAction,
  type LocalizedString,
} from '@/lib/db';
import {
  generatePublicationSlug,
  updatePublicationSlugIfNeeded,
} from '@/lib/utils/slug';
import { stripIndex } from '@/lib/editor/generateIndex';
import { sanitizeEmailHeaderValue } from '@/lib/email/headers';
import {
  cleanupPublicationImages,
  sweepPublicationStorageFolder,
} from '@/lib/storage';

export interface SaveArticleInput {
  id?: string;
  title: LocalizedString;
  subtitle?: LocalizedString | null;
  content: LocalizedString;
  cover_image_url?: string | null;
  cover_image_caption?: LocalizedString | null;
  tags?: string[];
  type?: PublicationTypeValue | string;
  original_language?: Locale | string;
  language_mode?: PublicationLanguageMode;
  show_index?: boolean;
  action: EditorAction;
  lang?: Locale | string;
}

export interface SaveArticleResult {
  success: boolean;
  id?: string;
  slug?: string;
  error?: string;
}

export interface FetchMoreArticlesInput {
  offset: number;
  limit?: number;
  type?: PublicationType;
  tagSlugs?: string[];
  searchQuery?: string;
  lang?: Locale | string;
}

export interface FetchMoreArticlesResult {
  success: boolean;
  publications: PublicationCardItem[];
  error?: string;
}

export interface UpdateArticleStateResult {
  success: boolean;
  error?: string;
}

function resolveLocale(raw?: string | null): Locale {
  return raw && isSupportedLocale(raw) ? raw : i18n.defaultLocale;
}

function revalidateArticlePaths(slug: string, oldSlug?: string | null) {
  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}`);
    revalidatePath(`/${loc}/articulos`);
    revalidatePath(`/${loc}/escritorio`);
    revalidatePath(`/${loc}/articulo/${slug}`);
    if (oldSlug && oldSlug !== slug) {
      revalidatePath(`/${loc}/articulo/${oldSlug}`);
    }
  }
}

function resolveLanguageMode(raw?: PublicationLanguageMode): PublicationLanguageMode {
  return raw === 'monolingual' ? 'monolingual' : 'bilingual';
}

function getLocaleDisplayName(loc: Locale, edDict: { galician: string; spanish: string }): string {
  return loc === 'gl' ? edDict.galician : edDict.spanish;
}

const SUPABASE_HOST_RE = /^[a-z0-9-]+\.supabase\.co$/i;
const COVER_URL_INVALID_CHARS_RE = /[\u0000-\u001F\u007F\s]/;
const LOCAL_SUPABASE_STORAGE_PREFIX = '/storage/v1/object/public/media/';

function isAllowedConfiguredSupabaseCoverUrl(parsed: URL): boolean {
  const configuredRaw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!configuredRaw) return false;

  try {
    const configured = new URL(configuredRaw);
    if (configured.protocol === 'http:' && process.env.NODE_ENV === 'production') {
      return false;
    }
    if (configured.protocol !== 'https:' && configured.protocol !== 'http:') {
      return false;
    }
    if (parsed.origin !== configured.origin) {
      return false;
    }
    if (!parsed.pathname.startsWith(LOCAL_SUPABASE_STORAGE_PREFIX)) {
      return false;
    }
    if (configured.protocol === 'http:' && parsed.search !== '') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates that a non-empty `cover_image_url` uses an allowed protocol and host
 * matching `next.config.ts` `images.remotePatterns` (or configured Supabase storage)
 * so transient `blob:` URLs, unsafe schemes, or disallowed origins cannot be persisted
 * and crash `next/image` on article pages.
 */
function isValidCoverImageUrl(url: string): boolean {
  if (!url || COVER_URL_INVALID_CHARS_RE.test(url)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();

  if (parsed.protocol === 'https:') {
    if (
      parsed.port === '' &&
      (SUPABASE_HOST_RE.test(hostname) || hostname === 'lh3.googleusercontent.com')
    ) {
      return true;
    }
    return isAllowedConfiguredSupabaseCoverUrl(parsed);
  }

  if (parsed.protocol === 'http:' && process.env.NODE_ENV !== 'production') {
    if (
      (hostname === '127.0.0.1' || hostname === 'localhost') &&
      parsed.port === '54321' &&
      parsed.pathname.startsWith(LOCAL_SUPABASE_STORAGE_PREFIX) &&
      parsed.search === ''
    ) {
      return true;
    }
    return isAllowedConfiguredSupabaseCoverUrl(parsed);
  }

  return false;
}

/**
 * Builds localized title payload containing only non-empty single-line trimmed titles for active locales.
 * Collapses embedded line breaks so email headers, page titles, and Markdown headings stay well-formed.
 * Never injects placeholder strings such as "Sen Título" / "Sin Título".
 */
function buildTitlePayload(
  inputTitle: LocalizedString | undefined,
  activeLocales: readonly Locale[]
): Record<string, string> {
  const payload: Record<string, string> = {};
  if (!inputTitle) return payload;

  for (const loc of activeLocales) {
    const val = inputTitle[loc];
    if (typeof val === 'string') {
      const normalized = sanitizeEmailHeaderValue(val);
      if (normalized.length > 0) {
        payload[loc] = normalized;
      }
    }
  }
  return payload;
}

function buildSubtitlePayload(
  subtitle: LocalizedString | null | undefined,
  activeLocales: readonly Locale[]
): LocalizedString | null {
  if (!subtitle) return null;

  const result: Record<string, string> = {};
  for (const loc of activeLocales) {
    const val = subtitle[loc];
    if (typeof val === 'string' && val.trim().length > 0) {
      result[loc] = val.trim();
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

function buildCoverCaptionPayload(
  caption: LocalizedString | null | undefined,
  activeLocales: readonly Locale[],
  coverImageUrl: string | null | undefined
): { payload: LocalizedString | null; tooLong: boolean } {
  if (!coverImageUrl?.trim() || !caption) {
    return { payload: null, tooLong: false };
  }

  const result: Record<string, string> = {};
  for (const loc of activeLocales) {
    const val = caption[loc];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > MAX_COVER_CAPTION_LENGTH) {
        return { payload: null, tooLong: true };
      }
      if (trimmed.length > 0) {
        result[loc] = trimmed;
      }
    }
  }

  return {
    payload: Object.keys(result).length > 0 ? result : null,
    tooLong: false,
  };
}

function buildContentPayload(
  content: LocalizedString | undefined,
  activeLocales: readonly Locale[]
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!content) return result;

  for (const loc of activeLocales) {
    const raw = content[loc];
    if (typeof raw === 'string') {
      const cleaned = stripIndex(raw);
      if (hasMeaningfulHtmlContent(cleaned)) {
        result[loc] = cleaned;
      }
    }
  }
  return result;
}

function resolveTargetStatus(action: EditorAction): PublicationStatusValue {
  if (isPublishAction(action)) {
    return PUBLICATION_STATUSES.PUBLISHED;
  }
  if (action === EDITOR_ACTIONS.SUBMIT_APPROVAL) {
    return PUBLICATION_STATUSES.IN_REVIEW;
  }
  return PUBLICATION_STATUSES.DRAFT;
}

async function syncTagsSafe(publicationId: string, tags: string[]): Promise<void> {
  const { error } = await syncPublicationTagsBySlugs(publicationId, tags);
  if (error) {
    console.warn('[Action:saveArticle] Error syncing tags:', formatDbError(error));
  }
}

/**
 * Server Action for creating and editing publications with atomic permission checks,
 * transactional tag synchronization, and Next.js bilingual cache revalidation.
 */
export async function saveArticleAction(
  input: SaveArticleInput
): Promise<SaveArticleResult> {
  const locale = resolveLocale(input.lang);
  const dict = await getDictionary(locale);
  const edDict = dict.articleEditor;

  try {
    const { user, profile, permissions } = await getAuthenticatedUser();
    if (!user || !profile) {
      return { success: false, error: edDict.unauthorized };
    }

    const canCreate = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_CREATE);
    const canPublish = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_PUBLISH);
    const canReview = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_REVIEW);
    const canUpdateAny = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_UPDATE_ANY);
    const canMutateExisting = hasAnyPermission(permissions, [
      PERMISSIONS.PUBLICATIONS_UPDATE_OWN,
      PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
      PERMISSIONS.PUBLICATIONS_PUBLISH,
      PERMISSIONS.PUBLICATIONS_REVIEW,
    ]);

    let existing: Awaited<ReturnType<typeof getPublicationById>> = null;
    if (input.id) {
      if (!canMutateExisting) {
        return { success: false, error: edDict.insufficientRole };
      }

      existing = await getPublicationById(input.id);
      if (!existing) {
        return { success: false, error: edDict.publicationNotFound };
      }

      if (!canEditPublication(permissions, existing, user.id)) {
        return { success: false, error: edDict.notAuthorOrPrivileged };
      }

      const isInReview = existing.status === PUBLICATION_STATUSES.IN_REVIEW;
      const isAlreadyPublished = existing.status === PUBLICATION_STATUSES.PUBLISHED;
      if (isPublishAction(input.action)) {
        const canPublishThis =
          isAlreadyPublished ||
          (input.action === EDITOR_ACTIONS.APPROVE
            ? canPublish || (isInReview && canReview)
            : canPublish);
        if (!canPublishThis) {
          return { success: false, error: edDict.onlyPrivilegedCanPublish };
        }
      } else if (
        input.action === EDITOR_ACTIONS.REJECT &&
        (!isInReview || (!canReview && !canUpdateAny))
      ) {
        return { success: false, error: edDict.onlyPrivilegedCanPublish };
      }
    } else {
      if (!canCreate) {
        return { success: false, error: edDict.insufficientRole };
      }
      if (isPublishAction(input.action) && !canPublish) {
        return { success: false, error: edDict.onlyPrivilegedCanPublish };
      }
    }

    const targetStatus = resolveTargetStatus(input.action);
    const languageMode = resolveLanguageMode(input.language_mode);
    const origLang = resolveLocale(input.original_language);
    const activeLocales: readonly Locale[] =
      languageMode === 'monolingual' ? [origLang] : i18n.locales;
    const pubType = normalizePublicationType(input.type);

    const normalizedCoverUrl =
      typeof input.cover_image_url === 'string'
        ? input.cover_image_url.trim() || null
        : null;
    if (normalizedCoverUrl && !isValidCoverImageUrl(normalizedCoverUrl)) {
      return { success: false, error: edDict.invalidCoverUrl };
    }

    const titlePayload = buildTitlePayload(input.title, activeLocales);
    const subtitlePayload = buildSubtitlePayload(input.subtitle, activeLocales);
    const contentPayload = buildContentPayload(input.content, activeLocales);
    const coverCaptionResult = buildCoverCaptionPayload(
      input.cover_image_caption,
      activeLocales,
      normalizedCoverUrl
    );

    if (coverCaptionResult.tooLong) {
      return { success: false, error: edDict.coverCaptionTooLong };
    }

    if (targetStatus === PUBLICATION_STATUSES.DRAFT) {
      const hasAnyDraftData = activeLocales.some(
        (loc) => Boolean(titlePayload[loc]) || Boolean(contentPayload[loc])
      );
      if (!hasAnyDraftData) {
        return { success: false, error: edDict.validationEmptyDraft };
      }
    } else {
      const incompleteLocales = activeLocales.filter(
        (loc) => !titlePayload[loc] || !contentPayload[loc]
      );
      if (incompleteLocales.length > 0) {
        if (languageMode === 'monolingual') {
          const langName = getLocaleDisplayName(origLang, edDict);
          return {
            success: false,
            error: edDict.validationMissingMonolingual.replace('{language}', langName),
          };
        }
        const missingNames = incompleteLocales
          .map((loc) => getLocaleDisplayName(loc, edDict))
          .join(', ');
        return {
          success: false,
          error: edDict.validationMissingBilingual.replace('{languages}', missingNames),
        };
      }
    }

    const currentTitle =
      titlePayload[origLang] ||
      Object.values(titlePayload)[0] ||
      '';
    const showIndex = Boolean(input.show_index);

    let finalId: string;
    let finalSlug: string;
    let oldSlug: string | null = null;

    if (input.id && existing) {
      // --- UPDATE EXISTING PUBLICATION ---
      const isDraft = existing.status === PUBLICATION_STATUSES.DRAFT;
      finalSlug = updatePublicationSlugIfNeeded(currentTitle, existing.slug, isDraft);
      oldSlug = existing.slug;
      finalId = input.id;

      const wasAlreadyPublished = existing.status === PUBLICATION_STATUSES.PUBLISHED;
      const targetPublishedAt =
        targetStatus === PUBLICATION_STATUSES.PUBLISHED
          ? (wasAlreadyPublished && existing.published_at) || new Date().toISOString()
          : null;

      const updatePayload = {
        [PUBLICATION_COLS.TITLE]: titlePayload,
        [PUBLICATION_COLS.SUBTITLE]: subtitlePayload,
        [PUBLICATION_COLS.SLUG]: finalSlug,
        [PUBLICATION_COLS.CONTENT]: contentPayload,
        [PUBLICATION_COLS.COVER_IMAGE_URL]: normalizedCoverUrl,
        [PUBLICATION_COLS.COVER_IMAGE_CAPTION]: coverCaptionResult.payload,
        [PUBLICATION_COLS.STATUS]: targetStatus,
        [PUBLICATION_COLS.PUBLISHED_AT]: targetPublishedAt,
        [PUBLICATION_COLS.UPDATED_AT]: new Date().toISOString(),
        [PUBLICATION_COLS.TYPE]: pubType,
        [PUBLICATION_COLS.ORIGINAL_LANGUAGE]: origLang,
        [PUBLICATION_COLS.SHOW_INDEX]: showIndex,
      };

      const { error: updateError } = await updatePublication(input.id, updatePayload);
      if (updateError) {
        console.warn('[Action:saveArticle] Failed to update publication:', formatDbError(updateError));
        return { success: false, error: updateError.message || edDict.createDbError };
      }
    } else {
      // --- CREATE NEW PUBLICATION ---
      finalSlug = generatePublicationSlug(currentTitle);
      const publishedAt =
        targetStatus === PUBLICATION_STATUSES.PUBLISHED ? new Date().toISOString() : null;

      const insertPayload = {
        [PUBLICATION_COLS.TITLE]: titlePayload,
        [PUBLICATION_COLS.SUBTITLE]: subtitlePayload,
        [PUBLICATION_COLS.SLUG]: finalSlug,
        [PUBLICATION_COLS.CONTENT]: contentPayload,
        [PUBLICATION_COLS.AUTHOR_ID]: user.id,
        [PUBLICATION_COLS.COVER_IMAGE_URL]: normalizedCoverUrl,
        [PUBLICATION_COLS.COVER_IMAGE_CAPTION]: coverCaptionResult.payload,
        [PUBLICATION_COLS.STATUS]: targetStatus,
        [PUBLICATION_COLS.PUBLISHED_AT]: publishedAt,
        [PUBLICATION_COLS.TYPE]: pubType,
        [PUBLICATION_COLS.ORIGINAL_LANGUAGE]: origLang,
        [PUBLICATION_COLS.SHOW_INDEX]: showIndex,
      };

      const { data: inserted, error: insertError } = await createPublication(insertPayload);
      if (insertError || !inserted) {
        console.warn('[Action:saveArticle] Failed to create publication:', formatDbError(insertError));
        return {
          success: false,
          error: insertError?.message || edDict.createDbError,
        };
      }
      finalId = inserted.id;
    }

    // Consolidated tag sync and path revalidation
    if (input.tags !== undefined) {
      await syncTagsSafe(finalId, input.tags);
    }

    revalidateArticlePaths(finalSlug, oldSlug);
    return { success: true, id: finalId, slug: finalSlug };
  } catch (err: unknown) {
    console.error('[Action:saveArticle] Unexpected error:', formatDbError(err));
    const message = err instanceof Error ? err.message : edDict.serverError;
    return { success: false, error: message };
  }
}

/**
 * Loads another page of published cards, defaulting to 10 items from the supplied
 * zero-based offset. DAL failures normally produce a successful empty page;
 * exceptions reaching this action return `success: false` with an empty list and localized error.
 */
export async function fetchMoreArticlesAction(
  options: FetchMoreArticlesInput
): Promise<FetchMoreArticlesResult> {
  try {
    const publications = await getPublicationCards({
      offset: options.offset,
      limit: options.limit ?? 10,
      type: options.type,
      tagSlugs: options.tagSlugs,
      searchQuery: options.searchQuery,
      lang: options.lang,
    });
    return { success: true, publications };
  } catch (err: unknown) {
    console.warn('[Action:fetchMoreArticles] Failed:', formatDbError(err));
    const locale = resolveLocale(options.lang);
    const dict = await getDictionary(locale);
    return { success: false, publications: [], error: dict.articleEditor.fetchMoreError };
  }
}

/**
 * Updates the publication status (e.g. approve to published, or reject to draft)
 * with atomic permission checks and bilingual path revalidation.
 */
export async function updateArticleState(
  publicationId: string,
  newState: PublicationStatus,
  lang: Locale = i18n.defaultLocale
): Promise<UpdateArticleStateResult> {
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);
  const edDict = dict.articleEditor;

  try {
    const { user, permissions } = await getAuthenticatedUser();

    if (!user) {
      return { success: false, error: edDict.unauthorized };
    }

    const validStatuses = Object.values(PUBLICATION_STATUSES) as string[];
    if (!validStatuses.includes(newState)) {
      return { success: false, error: edDict.statusUpdateError };
    }

    const canReview = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_REVIEW);
    const canPublish = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_PUBLISH);
    const canUpdateAny = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_UPDATE_ANY);

    if (!canReview && !canPublish && !canUpdateAny) {
      return { success: false, error: edDict.onlyPrivilegedCanPublish };
    }

    const existing = await getPublicationById(publicationId);
    if (!existing) {
      return { success: false, error: edDict.publicationNotFound };
    }

    const isAuthor = existing.author.id === user.id;
    const isInReview = existing.status === PUBLICATION_STATUSES.IN_REVIEW;
    const canTransition =
      newState === PUBLICATION_STATUSES.PUBLISHED
        ? (isAuthor && canPublish) ||
          (canUpdateAny && canPublish) ||
          (isInReview && canReview)
        : canUpdateAny || (isInReview && canReview) || (isAuthor && canPublish);

    if (!canTransition) {
      return { success: false, error: edDict.onlyPrivilegedCanPublish };
    }

    const { success, error } = await updatePublicationStatus(
      publicationId,
      newState
    );

    if (error || !success) {
      console.warn('[Action:updateArticleState] Error updating status:', formatDbError(error));
      return { success: false, error: error?.message || edDict.statusUpdateError };
    }

    for (const loc of i18n.locales) {
      revalidatePath(`/${loc}`);
      revalidatePath(`/${loc}/articulos`);
      revalidatePath(`/${loc}/escritorio`);
    }

    return { success: true };
  } catch (err: unknown) {
    console.error('[Action:updateArticleState] Unexpected error:', formatDbError(err));
    const message = err instanceof Error ? err.message : edDict.serverError;
    return { success: false, error: message };
  }
}

export interface DeleteArticleResult {
  success: boolean;
  error?: string;
}

function createStorageSweepClient(fallback: SupabaseClient): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return fallback;
  }
  return createSupabaseClient(supabaseUrl, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Deletes a publication using the caller's authenticated Supabase SSR client first
 * (preserving PostgreSQL RLS so writers cannot delete published articles or others' drafts),
 * and only after DB deletion succeeds sweeps the entire `publications/{publicationId}/`
 * storage folder plus any owned legacy asset references, then revalidates localized paths.
 */
export async function deleteArticleAction(
  publicationId: string,
  lang: Locale | string = i18n.defaultLocale
): Promise<DeleteArticleResult> {
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);
  const edDict = dict.articleEditor;

  try {
    const { user, profile, permissions } = await getAuthenticatedUser();
    if (!user || !profile) {
      return { success: false, error: edDict.unauthorized };
    }

    const canDeleteAny = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_DELETE_ANY);
    const canDeleteOwn = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_DELETE_OWN);
    if (!canDeleteAny && !canDeleteOwn) {
      return { success: false, error: edDict.insufficientRole };
    }

    const supabase = await createServerSupabaseClient();
    const pubAssets = await getPublicationAssetsForCleanup(publicationId, supabase);

    if (!canDeleteAny) {
      if (pubAssets?.author_id && pubAssets.author_id !== user.id) {
        return { success: false, error: edDict.notAuthorOrPrivileged };
      }

      const existing = await getPublicationById(publicationId, { client: supabase });
      if (existing) {
        if (existing.author.id !== user.id) {
          return { success: false, error: edDict.notAuthorOrPrivileged };
        }
        if (existing.status === PUBLICATION_STATUSES.PUBLISHED) {
          return { success: false, error: edDict.insufficientRole };
        }
      }
    }

    const { success, error } = await deletePublication(publicationId, supabase);
    if (!success || error) {
      console.warn('[Action:deleteArticle] Failed to delete publication:', formatDbError(error));
      const errMsg = error ? formatDbError(error) : '';
      return {
        success: false,
        error: errMsg || dict.dashboard.deleteError,
      };
    }

    const storageClient = createStorageSweepClient(supabase);
    try {
      await sweepPublicationStorageFolder(storageClient, publicationId);
    } catch (sweepErr: unknown) {
      console.error('[Action:deleteArticle] Failed to sweep publication folder:', formatDbError(sweepErr));
    }

    if (pubAssets) {
      const hasCoverOrContent =
        Boolean(pubAssets.cover_image_url) ||
        Boolean(pubAssets.content && Object.values(pubAssets.content).some(Boolean));

      if (hasCoverOrContent) {
        try {
          await cleanupPublicationImages(storageClient, {
            coverUrl: pubAssets.cover_image_url,
            content: pubAssets.content,
            ownership: {
              publicationId,
              authorId: pubAssets.author_id,
            },
          });
        } catch (cleanupErr: unknown) {
          console.error('[Action:deleteArticle] Failed to cleanup publication images:', formatDbError(cleanupErr));
        }
      }
    }

    for (const loc of i18n.locales) {
      revalidatePath(`/${loc}`);
      revalidatePath(`/${loc}/articulos`);
      revalidatePath(`/${loc}/escritorio`);
    }

    return { success: true };
  } catch (err: unknown) {
    console.error('[Action:deleteArticle] Unexpected error:', formatDbError(err));
    const message = err instanceof Error ? err.message : edDict.serverError;
    return { success: false, error: message };
  }
}
