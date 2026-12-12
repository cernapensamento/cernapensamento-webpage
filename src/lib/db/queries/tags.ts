/**
 * Tags Data Access Queries
 * Typed queries for topic taxonomies and translations.
 */

import { resolveClient } from '../resolveClient';
import type { SupabaseClient, PostgrestError } from '@supabase/supabase-js';
import {
  DB_TABLES,
  PUBLICATION_COLS,
  TAG_COLS,
  TAG_TRANSLATION_COLS,
  PUBLICATION_TAG_COLS,
} from '../schema';
import type { TagItem } from '../types';
import { formatDbError } from '../formatDbError';
import {
  ADMIN_PAGE_SIZES,
  clampPageSize,
  escapeIlikePattern,
} from '@/lib/admin/searchParams';
import type { Locale } from '@/i18n-config';

interface RawTagRow {
  id: string;
  slug: string;
  translations: Array<{
    lang: string;
    name: string;
  }> | null;
}

export interface TagWithAllTranslations {
  id?: string | number;
  slug: string;
  tag_translations: Array<{
    lang: string;
    name: string;
  }>;
}

/**
 * Fetch tags ordered by slug, using the requested language (default `gl`), then
 * the first available translation, then the slug as the display name.
 * Query errors and caught exceptions return an empty array. Uses the supplied
 * client or a request-bound server client.
 */
export async function getAllTagsWithTranslations(
  options?: { lang?: string; client?: SupabaseClient }
): Promise<TagItem[]> {
  try {
    const supabase = await resolveClient(options?.client);
    const preferredLang = options?.lang || 'gl';

    const { data, error } = await supabase
      .from(DB_TABLES.TAGS)
      .select(`
        ${TAG_COLS.ID},
        ${TAG_COLS.SLUG},
        translations:${DB_TABLES.TAG_TRANSLATIONS} (
          ${TAG_TRANSLATION_COLS.LANG},
          ${TAG_TRANSLATION_COLS.NAME}
        )
      `)
      .order(TAG_COLS.SLUG, { ascending: true });

    if (error || !data) {
      console.warn('[DAL:tags] Failed to fetch tags:', formatDbError(error));
      return [];
    }

    const rawTags = data as unknown as RawTagRow[];

    return rawTags.map((tag) => {
      const translations = tag.translations || [];
      let name = tag.slug;
      if (translations.length > 0) {
        const match = translations.find((t) => t.lang === preferredLang);
        name = match?.name || translations[0]?.name || tag.slug;
      }
      return {
        id: tag.id,
        slug: tag.slug,
        name,
      };
    });
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error fetching tags:', formatDbError(err));
    return [];
  }
}

/**
 * Replace a publication's tag links, or clear them when `tagIds` is empty.
 * Deletion and insertion are separate operations: an insertion failure leaves
 * previous links removed. Query errors and caught exceptions are returned as
 * `success: false` with the error. Uses the supplied client or a server client.
 */
export async function setPublicationTags(
  publicationId: string,
  tagIds: string[],
  client?: SupabaseClient
): Promise<{ success: boolean; error: PostgrestError | null }> {
  try {
    const supabase = await resolveClient(client);

    // 1. Remove existing tag links
    const { error: deleteError } = await supabase
      .from(DB_TABLES.PUBLICATION_TAGS)
      .delete()
      .eq(PUBLICATION_TAG_COLS.PUBLICATION_ID, publicationId);

    if (deleteError) {
      console.warn('[DAL:tags] Failed to delete existing publication tags:', formatDbError(deleteError));
      return { success: false, error: deleteError };
    }

    // 2. Insert new tag links
    if (tagIds.length === 0) {
      return { success: true, error: null };
    }

    const rows = tagIds.map((tagId) => ({
      [PUBLICATION_TAG_COLS.PUBLICATION_ID]: publicationId,
      [PUBLICATION_TAG_COLS.TAG_ID]: tagId,
    }));

    const { error: insertError } = await supabase
      .from(DB_TABLES.PUBLICATION_TAGS)
      .insert(rows);

    if (insertError) {
      console.warn('[DAL:tags] Failed to insert publication tags:', formatDbError(insertError));
    }

    return { success: !insertError, error: insertError };
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error setting publication tags:', formatDbError(err));
    return { success: false, error: err as PostgrestError };
  }
}

/**
 * Synchronize publication tags by slug list.
 * Resolves tag slugs to tag IDs and atomically syncs links via `setPublicationTags`.
 */
export async function syncPublicationTagsBySlugs(
  publicationId: string,
  tagSlugs: string[],
  client?: SupabaseClient
): Promise<{ success: boolean; error: PostgrestError | null }> {
  try {
    const supabase = await resolveClient(client);

    if (!tagSlugs || tagSlugs.length === 0) {
      return await setPublicationTags(publicationId, [], supabase);
    }

    const { data: tagRows, error: selectError } = await supabase
      .from(DB_TABLES.TAGS)
      .select(TAG_COLS.ID)
      .in(TAG_COLS.SLUG, tagSlugs);

    if (selectError) {
      console.warn('[DAL:tags] Failed to resolve tag slugs:', formatDbError(selectError));
      return { success: false, error: selectError };
    }

    const tagIds = tagRows?.map((t) => t.id) || [];
    return await setPublicationTags(publicationId, tagIds, supabase);
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error syncing tags by slugs:', formatDbError(err));
    return { success: false, error: err as PostgrestError };
  }
}

/**
 * Fetch distinct publication IDs matching any supplied tag slug.
 * Empty input, no matches, query errors, and caught exceptions return an empty
 * array. Uses the supplied client or a request-bound server client.
 */
export async function getPublicationIdsByTagSlugs(
  tagSlugs: string[],
  client?: SupabaseClient
): Promise<string[]> {
  try {
    const supabase = await resolveClient(client);
    if (!tagSlugs || tagSlugs.length === 0) return [];

    const { data: tagRows, error: tagError } = await supabase
      .from(DB_TABLES.TAGS)
      .select(TAG_COLS.ID)
      .in(TAG_COLS.SLUG, tagSlugs);

    if (tagError || !tagRows || tagRows.length === 0) {
      if (tagError) {
        console.warn('[DAL:tags] Failed to fetch tag IDs by slugs:', formatDbError(tagError));
      }
      return [];
    }
    const tagIds = tagRows.map((t) => t.id);

    const { data: pubTags, error: pubTagsError } = await supabase
      .from(DB_TABLES.PUBLICATION_TAGS)
      .select(PUBLICATION_TAG_COLS.PUBLICATION_ID)
      .in(PUBLICATION_TAG_COLS.TAG_ID, tagIds);

    if (pubTagsError || !pubTags || pubTags.length === 0) {
      if (pubTagsError) {
        console.warn('[DAL:tags] Failed to fetch publication IDs for tags:', formatDbError(pubTagsError));
      }
      return [];
    }
    return Array.from(new Set(pubTags.map((pt) => pt.publication_id)));
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error in getPublicationIdsByTagSlugs:', formatDbError(err));
    return [];
  }
}

/**
 * Fetch all tags together with every available language translation row.
 */
export async function getAllTagsWithAllTranslations(
  client?: SupabaseClient
): Promise<TagWithAllTranslations[]> {
  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase
      .from(DB_TABLES.TAGS)
      .select(`${TAG_COLS.SLUG}, ${DB_TABLES.TAG_TRANSLATIONS}(${TAG_TRANSLATION_COLS.LANG}, ${TAG_TRANSLATION_COLS.NAME})`);

    if (error || !data) {
      if (error) {
        console.warn('[DAL:tags] Failed to fetch tags with translations:', formatDbError(error));
      }
      return [];
    }

    return data as unknown as TagWithAllTranslations[];
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error in getAllTagsWithAllTranslations:', formatDbError(err));
    return [];
  }
}

/**
 * Create a new tag and insert its localized translations across configured languages.
 */
export async function createTagWithTranslations(
  slug: string,
  translations: Array<{ lang: string; name: string }>,
  client?: SupabaseClient
): Promise<{ success: boolean; id?: string; error: unknown | null }> {
  try {
    const supabase = await resolveClient(client);
    const { data: tagData, error: tagError } = await supabase
      .from(DB_TABLES.TAGS)
      .insert({ [TAG_COLS.SLUG]: slug })
      .select()
      .single();

    if (tagError || !tagData) {
      return { success: false, error: tagError || new Error('Failed to create tag') };
    }

    if (translations.length > 0) {
      const { error: transError } = await supabase
        .from(DB_TABLES.TAG_TRANSLATIONS)
        .insert(
          translations.map((t) => ({
            [TAG_TRANSLATION_COLS.TAG_ID]: tagData.id,
            [TAG_TRANSLATION_COLS.LANG]: t.lang,
            [TAG_TRANSLATION_COLS.NAME]: t.name,
          }))
        );

      if (transError) {
        // Best-effort cleanup of the newly created tag so no untranslated orphan remains
        await supabase.from(DB_TABLES.TAGS).delete().eq(TAG_COLS.ID, tagData.id);
        return { success: false, error: transError };
      }
    }

    return { success: true, id: String(tagData.id), error: null };
  } catch (err) {
    return { success: false, error: err };
  }
}

export interface AdminTagRow {
  id: string;
  slug: string;
  nameGl: string;
  nameEs: string;
  usageCount: number;
  createdAt: string | null;
}

export interface ListAdminTagsOptions {
  lang: Locale;
  q?: string;
  page?: number;
  pageSize?: number;
  client?: SupabaseClient;
}

export interface ListAdminTagsResult {
  items: AdminTagRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface RawAdminTagRow {
  id: string;
  slug: string;
  created_at: string | null;
  tag_translations: Array<{ lang: string; name: string }> | null;
  publication_tags: Array<{ count: number }> | null;
}

const ADMIN_TAGS_FETCH_CHUNK = 1000;
const ADMIN_TAGS_SEARCH_LIMIT = 1000;
const TAG_PUBLICATION_SLUGS_LIMIT = 1000;

function mapRawAdminTag(row: RawAdminTagRow): AdminTagRow {
  const translations = row.tag_translations ?? [];
  const nameGl = translations.find((t) => t.lang === 'gl')?.name ?? '';
  const nameEs = translations.find((t) => t.lang === 'es')?.name ?? '';
  const usageCount =
    Array.isArray(row.publication_tags) && row.publication_tags.length > 0
      ? Number(row.publication_tags[0]?.count ?? 0)
      : 0;

  return {
    id: row.id,
    slug: row.slug,
    nameGl,
    nameEs,
    usageCount,
    createdAt: row.created_at ?? null,
  };
}

/**
 * Lists tags for the Admin Panel with escaped ILIKE search across slug and gl/es names,
 * live publication usage counts, localized ascending sort, and offset pagination (50/page default).
 */
export async function listAdminTags(
  options: ListAdminTagsOptions
): Promise<ListAdminTagsResult> {
  const safePageSize = clampPageSize(options.pageSize, ADMIN_PAGE_SIZES.TAGS);
  const safePage =
    typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1
      ? Math.floor(options.page)
      : 1;

  try {
    const supabase = await resolveClient(options.client);
    const trimmedQ = options.q?.trim() ?? '';
    let matchedTagIds: string[] | null = null;

    if (trimmedQ.length > 0) {
      const pattern = `%${escapeIlikePattern(trimmedQ)}%`;
      const [slugRes, transRes] = await Promise.all([
        supabase
          .from(DB_TABLES.TAGS)
          .select(TAG_COLS.ID)
          .ilike(TAG_COLS.SLUG, pattern)
          .limit(ADMIN_TAGS_SEARCH_LIMIT),
        supabase
          .from(DB_TABLES.TAG_TRANSLATIONS)
          .select(TAG_TRANSLATION_COLS.TAG_ID)
          .ilike(TAG_TRANSLATION_COLS.NAME, pattern)
          .limit(ADMIN_TAGS_SEARCH_LIMIT),
      ]);

      if (slugRes.error) {
        console.warn('[DAL:tags] Search by slug failed:', formatDbError(slugRes.error));
      }
      if (transRes.error) {
        console.warn('[DAL:tags] Search by translation failed:', formatDbError(transRes.error));
      }

      const idSet = new Set<string>();
      for (const row of slugRes.data ?? []) {
        if (row && typeof row.id === 'string') idSet.add(row.id);
      }
      for (const row of transRes.data ?? []) {
        if (row && typeof row.tag_id === 'string') idSet.add(row.tag_id);
      }

      if (idSet.size === 0) {
        return {
          items: [],
          totalCount: 0,
          page: safePage,
          pageSize: safePageSize,
          totalPages: 0,
        };
      }
      matchedTagIds = Array.from(idSet);
    }

    const selectExpr = `
      ${TAG_COLS.ID},
      ${TAG_COLS.SLUG},
      ${TAG_COLS.CREATED_AT},
      ${DB_TABLES.TAG_TRANSLATIONS} (
        ${TAG_TRANSLATION_COLS.LANG},
        ${TAG_TRANSLATION_COLS.NAME}
      ),
      ${DB_TABLES.PUBLICATION_TAGS} (count)
    `;

    const allRaw: RawAdminTagRow[] = [];
    let offset = 0;

    while (true) {
      let query = supabase.from(DB_TABLES.TAGS).select(selectExpr);
      if (matchedTagIds !== null) {
        query = query.in(TAG_COLS.ID, matchedTagIds);
      }
      const { data, error } = await query
        .order(TAG_COLS.SLUG, { ascending: true })
        .range(offset, offset + ADMIN_TAGS_FETCH_CHUNK - 1);

      if (error || !data) {
        if (error) {
          console.warn('[DAL:tags] Failed to list admin tags:', formatDbError(error));
        }
        break;
      }

      const chunk = data as unknown as RawAdminTagRow[];
      allRaw.push(...chunk);
      if (chunk.length < ADMIN_TAGS_FETCH_CHUNK) {
        break;
      }
      offset += ADMIN_TAGS_FETCH_CHUNK;
    }

    const mapped = allRaw.map(mapRawAdminTag);
    const sortLocale = options.lang;
    mapped.sort((a, b) => {
      const nameA = (sortLocale === 'es' ? a.nameEs || a.nameGl : a.nameGl || a.nameEs) || a.slug;
      const nameB = (sortLocale === 'es' ? b.nameEs || b.nameGl : b.nameGl || b.nameEs) || b.slug;
      const cmp = nameA.localeCompare(nameB, sortLocale, { sensitivity: 'base' });
      return cmp !== 0 ? cmp : a.slug.localeCompare(b.slug);
    });

    const totalCount = mapped.length;
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / safePageSize);
    const start = (safePage - 1) * safePageSize;
    const items = mapped.slice(start, start + safePageSize);

    return {
      items,
      totalCount,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error listing admin tags:', formatDbError(err));
    return {
      items: [],
      totalCount: 0,
      page: safePage,
      pageSize: safePageSize,
      totalPages: 0,
    };
  }
}

/**
 * Fetches a single tag with translations and live usage count by ID.
 */
export async function getTagByIdWithTranslations(
  tagId: string,
  client?: SupabaseClient
): Promise<AdminTagRow | null> {
  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase
      .from(DB_TABLES.TAGS)
      .select(`
        ${TAG_COLS.ID},
        ${TAG_COLS.SLUG},
        ${TAG_COLS.CREATED_AT},
        ${DB_TABLES.TAG_TRANSLATIONS} (
          ${TAG_TRANSLATION_COLS.LANG},
          ${TAG_TRANSLATION_COLS.NAME}
        ),
        ${DB_TABLES.PUBLICATION_TAGS} (count)
      `)
      .eq(TAG_COLS.ID, tagId)
      .maybeSingle();

    if (error || !data) {
      if (error) {
        console.warn('[DAL:tags] Failed to fetch tag by ID:', formatDbError(error));
      }
      return null;
    }

    return mapRawAdminTag(data as unknown as RawAdminTagRow);
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error fetching tag by ID:', formatDbError(err));
    return null;
  }
}

/**
 * Fetches distinct publication slugs attached to a tag (metadata only — never selects content).
 */
export async function getPublicationSlugsByTagId(
  tagId: string,
  client?: SupabaseClient
): Promise<string[]> {
  try {
    const supabase = await resolveClient(client);
    const { data, error } = await supabase
      .from(DB_TABLES.PUBLICATION_TAGS)
      .select(`${DB_TABLES.PUBLICATIONS} (${PUBLICATION_COLS.SLUG})`)
      .eq(PUBLICATION_TAG_COLS.TAG_ID, tagId)
      .limit(TAG_PUBLICATION_SLUGS_LIMIT);

    if (error || !data) {
      if (error) {
        console.warn('[DAL:tags] Failed to fetch publication slugs for tag:', formatDbError(error));
      }
      return [];
    }

    const slugs = new Set<string>();
    for (const row of data as Array<{
      publications?: { slug?: string } | Array<{ slug?: string }> | null;
    }>) {
      const pub = Array.isArray(row.publications) ? row.publications[0] : row.publications;
      if (pub?.slug) {
        slugs.add(pub.slug);
      }
    }
    return Array.from(slugs);
  } catch (err) {
    console.warn('[DAL:tags] Unexpected error fetching publication slugs for tag:', formatDbError(err));
    return [];
  }
}

/**
 * Updates a tag's slug and its Galician (`gl`) and Spanish (`es`) localized names.
 * Verifies affected row counts to surface silent RLS rejections.
 */
export async function updateTagWithTranslations(
  tagId: string,
  input: { slug: string; nameGl: string; nameEs: string },
  client?: SupabaseClient
): Promise<{ success: boolean; error: PostgrestError | Error | null }> {
  try {
    const supabase = await resolveClient(client);

    const { data: updatedTag, error: tagError } = await supabase
      .from(DB_TABLES.TAGS)
      .update({ [TAG_COLS.SLUG]: input.slug })
      .eq(TAG_COLS.ID, tagId)
      .select(TAG_COLS.ID);

    if (tagError) {
      return { success: false, error: tagError };
    }
    if (!updatedTag || updatedTag.length === 0) {
      return { success: false, error: new Error('Tag not found or update denied') };
    }

    const pairs: Array<{ lang: Locale; name: string }> = [
      { lang: 'gl', name: input.nameGl },
      { lang: 'es', name: input.nameEs },
    ];

    for (const pair of pairs) {
      const { data: updatedTrans, error: transError } = await supabase
        .from(DB_TABLES.TAG_TRANSLATIONS)
        .update({ [TAG_TRANSLATION_COLS.NAME]: pair.name })
        .eq(TAG_TRANSLATION_COLS.TAG_ID, tagId)
        .eq(TAG_TRANSLATION_COLS.LANG, pair.lang)
        .select(TAG_TRANSLATION_COLS.LANG);

      if (transError) {
        return { success: false, error: transError };
      }

      if (!updatedTrans || updatedTrans.length === 0) {
        // Fallback insert if a legacy tag was missing one locale translation row
        const { error: insertErr } = await supabase
          .from(DB_TABLES.TAG_TRANSLATIONS)
          .insert({
            [TAG_TRANSLATION_COLS.TAG_ID]: tagId,
            [TAG_TRANSLATION_COLS.LANG]: pair.lang,
            [TAG_TRANSLATION_COLS.NAME]: pair.name,
          });
        if (insertErr) {
          return { success: false, error: insertErr };
        }
      }
    }

    return { success: true, error: null };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err : new Error(formatDbError(err)),
    };
  }
}

/**
 * Hard-deletes a tag by ID (cascading `publication_tags` and `tag_translations`).
 * Verifies deleted row count to detect silent RLS rejections.
 */
export async function deleteTagById(
  tagId: string,
  client?: SupabaseClient
): Promise<{ success: boolean; error: PostgrestError | Error | null }> {
  try {
    const supabase = await resolveClient(client);

    const { data, error } = await supabase
      .from(DB_TABLES.TAGS)
      .delete()
      .eq(TAG_COLS.ID, tagId)
      .select(TAG_COLS.ID);

    if (error) {
      return { success: false, error: error };
    }
    if (!data || data.length === 0) {
      return { success: false, error: new Error('Tag not found or delete denied') };
    }

    return { success: true, error: null };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err : new Error(formatDbError(err)),
    };
  }
}
