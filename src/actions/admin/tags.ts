'use server';

import { revalidatePath } from 'next/cache';
import { getAuthenticatedUser } from '@/lib/auth';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';
import { getDictionary } from '@/dictionaries';
import { i18n, resolveLocale, type Locale } from '@/i18n-config';
import {
  createTagWithTranslations,
  deleteTagById,
  getPublicationSlugsByTagId,
  getTagByIdWithTranslations,
  updateTagWithTranslations,
  DB_TABLES,
  PERMISSIONS,
  hasPermission,
  type PermissionValue,
} from '@/lib/db';
import { slugify } from '@/lib/utils/slug';
import { logAdminAction } from '@/lib/admin/logger';

export interface CreateAdminTagInput {
  slug?: string;
  nameGl: string;
  nameEs: string;
  lang?: Locale | string;
}

export interface UpdateAdminTagInput {
  tagId: string;
  slug: string;
  nameGl: string;
  nameEs: string;
  lang?: Locale | string;
}

export interface DeleteAdminTagInput {
  tagId: string;
  lang?: Locale | string;
}

export interface AdminTagMutationResult {
  success: boolean;
  tag?: {
    id: string;
    slug: string;
    nameGl: string;
    nameEs: string;
  };
  error?: string;
}

export interface DeleteAdminTagResult {
  success: boolean;
  deletedTagId?: string;
  untaggedCount?: number;
  error?: string;
}

function isDuplicateSlugError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  return code === '23505';
}

function revalidateTagPaths(affectedPublicationSlugs: readonly string[] = []) {
  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}/admin/tags`);
    revalidatePath(`/${loc}/articulos`);
    if (affectedPublicationSlugs.length > 0) {
      revalidatePath(`/${loc}`);
      for (const pubSlug of affectedPublicationSlugs) {
        revalidatePath(`/${loc}/articulo/${pubSlug}`);
      }
    }
  }
}

function hasAdminTagPermission(
  permissions: readonly (PermissionValue | string)[] | null | undefined,
  required: PermissionValue
): boolean {
  return (
    hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS) &&
    hasPermission(permissions, required)
  );
}

/**
 * Creates a new bilingual tag (`gl` + `es`) with a normalized lowercase kebab-case slug.
 * Requires `admin:access` and `tags:create`.
 */
export async function createAdminTagAction(
  input: CreateAdminTagInput
): Promise<AdminTagMutationResult> {
  const locale = resolveLocale(input.lang);
  const dict = await getDictionary(locale);
  const errors = dict.admin.tags.errors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user || !hasAdminTagPermission(permissions, PERMISSIONS.TAGS_CREATE)) {
    logAdminAction({
      actorId: user?.id ?? 'anonymous',
      action: 'tags.create',
      entityType: DB_TABLES.TAGS,
      entityId: 'new',
      status: 'blocked',
    });
    return { success: false, error: errors.forbidden };
  }

  const nameGl = input.nameGl?.trim() ?? '';
  const nameEs = input.nameEs?.trim() ?? '';
  if (!nameGl || !nameEs) {
    return { success: false, error: errors.bothNamesRequired };
  }

  const rawSlug = input.slug?.trim() ? input.slug.trim() : nameGl;
  const normalizedSlug = slugify(rawSlug);
  if (!normalizedSlug) {
    return { success: false, error: errors.invalidSlug };
  }

  const supabase = await createServerSupabaseClient();
  const created = await createTagWithTranslations(
    normalizedSlug,
    [
      { lang: 'gl', name: nameGl },
      { lang: 'es', name: nameEs },
    ],
    supabase
  );

  if (!created.success || !created.id) {
    logAdminAction({
      actorId: user.id,
      action: 'tags.create',
      entityType: DB_TABLES.TAGS,
      entityId: 'new',
      status: 'error',
      metadata: { slug: normalizedSlug },
    });
    if (isDuplicateSlugError(created.error)) {
      return { success: false, error: errors.duplicateSlug };
    }
    return { success: false, error: errors.createFailed };
  }

  revalidateTagPaths();
  logAdminAction({
    actorId: user.id,
    action: 'tags.create',
    entityType: DB_TABLES.TAGS,
    entityId: created.id,
    status: 'success',
    metadata: { slug: normalizedSlug },
  });

  return {
    success: true,
    tag: {
      id: created.id,
      slug: normalizedSlug,
      nameGl,
      nameEs,
    },
  };
}

/**
 * Updates a tag's slug and localized names (`gl` + `es`).
 * Requires `admin:access` and `tags:update`.
 */
export async function updateAdminTagAction(
  input: UpdateAdminTagInput
): Promise<AdminTagMutationResult> {
  const locale = resolveLocale(input.lang);
  const dict = await getDictionary(locale);
  const errors = dict.admin.tags.errors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user || !hasAdminTagPermission(permissions, PERMISSIONS.TAGS_UPDATE)) {
    logAdminAction({
      actorId: user?.id ?? 'anonymous',
      action: 'tags.update',
      entityType: DB_TABLES.TAGS,
      entityId: input.tagId || 'unknown',
      status: 'blocked',
    });
    return { success: false, error: errors.forbidden };
  }

  const tagId = input.tagId?.trim() ?? '';
  const nameGl = input.nameGl?.trim() ?? '';
  const nameEs = input.nameEs?.trim() ?? '';
  if (!tagId) {
    return { success: false, error: errors.notFound };
  }
  if (!nameGl || !nameEs) {
    return { success: false, error: errors.bothNamesRequired };
  }

  const normalizedSlug = slugify(input.slug?.trim() ?? '');
  if (!normalizedSlug) {
    return { success: false, error: errors.invalidSlug };
  }

  const supabase = await createServerSupabaseClient();
  const affectedSlugs = await getPublicationSlugsByTagId(tagId, supabase);

  const updated = await updateTagWithTranslations(
    tagId,
    { slug: normalizedSlug, nameGl, nameEs },
    supabase
  );

  if (!updated.success) {
    logAdminAction({
      actorId: user.id,
      action: 'tags.update',
      entityType: DB_TABLES.TAGS,
      entityId: tagId,
      status: 'error',
      metadata: { slug: normalizedSlug },
    });
    if (isDuplicateSlugError(updated.error)) {
      return { success: false, error: errors.duplicateSlug };
    }
    return { success: false, error: errors.updateFailed };
  }

  revalidateTagPaths(affectedSlugs);
  logAdminAction({
    actorId: user.id,
    action: 'tags.update',
    entityType: DB_TABLES.TAGS,
    entityId: tagId,
    status: 'success',
    metadata: { slug: normalizedSlug },
  });

  return {
    success: true,
    tag: {
      id: tagId,
      slug: normalizedSlug,
      nameGl,
      nameEs,
    },
  };
}

/**
 * Hard-deletes a tag (even when attached to publications), cascading `publication_tags`
 * and `tag_translations` removal and revalidating affected localized routes.
 * Requires `admin:access` and `tags:delete`.
 */
export async function deleteAdminTagAction(
  input: DeleteAdminTagInput
): Promise<DeleteAdminTagResult> {
  const locale = resolveLocale(input.lang);
  const dict = await getDictionary(locale);
  const errors = dict.admin.tags.errors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user || !hasAdminTagPermission(permissions, PERMISSIONS.TAGS_DELETE)) {
    logAdminAction({
      actorId: user?.id ?? 'anonymous',
      action: 'tags.delete',
      entityType: DB_TABLES.TAGS,
      entityId: input.tagId || 'unknown',
      status: 'blocked',
    });
    return { success: false, error: errors.forbidden };
  }

  const tagId = input.tagId?.trim() ?? '';
  if (!tagId) {
    return { success: false, error: errors.notFound };
  }

  const supabase = await createServerSupabaseClient();
  const [existing, affectedSlugs] = await Promise.all([
    getTagByIdWithTranslations(tagId, supabase),
    getPublicationSlugsByTagId(tagId, supabase),
  ]);

  if (!existing) {
    return { success: false, error: errors.notFound };
  }

  const deleted = await deleteTagById(tagId, supabase);
  if (!deleted.success) {
    logAdminAction({
      actorId: user.id,
      action: 'tags.delete',
      entityType: DB_TABLES.TAGS,
      entityId: tagId,
      status: 'error',
      metadata: { slug: existing.slug },
    });
    return { success: false, error: errors.deleteFailed };
  }

  // Always revalidate homepage, archive, admin/tags, and every affected article
  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}/admin/tags`);
    revalidatePath(`/${loc}/articulos`);
    revalidatePath(`/${loc}`);
    for (const pubSlug of affectedSlugs) {
      revalidatePath(`/${loc}/articulo/${pubSlug}`);
    }
  }

  logAdminAction({
    actorId: user.id,
    action: 'tags.delete',
    entityType: DB_TABLES.TAGS,
    entityId: tagId,
    status: 'success',
    metadata: {
      slug: existing.slug,
      untaggedPublications: affectedSlugs.length,
    },
  });

  return {
    success: true,
    deletedTagId: tagId,
    untaggedCount: affectedSlugs.length,
  };
}
