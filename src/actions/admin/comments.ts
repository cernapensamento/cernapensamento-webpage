'use server';

import { revalidatePath } from 'next/cache';
import { getAuthenticatedUser } from '@/lib/auth';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';
import { getDictionary } from '@/dictionaries';
import { i18n, resolveLocale, type Locale } from '@/i18n-config';
import {
  deleteComment,
  getCommentPublicationSlug,
  isValidUuid,
  hasAllPermissions,
  PERMISSIONS,
} from '@/lib/db';
import { logAdminAction } from '@/lib/admin/logger';

export interface DeleteAdminCommentInput {
  commentId: string;
  publicationSlug?: string | null;
  lang?: Locale | string;
}

export interface DeleteAdminCommentResult {
  success: boolean;
  error?: string;
}

/**
 * Immediately hard-deletes a comment from the Admin Panel moderation view.
 * Requires `admin:access` + `comments:delete_any`, executes under PostgreSQL RLS,
 * emits structured server/Sentry logs, and revalidates admin and article paths.
 *
 * Intentionally provides NO edit/update action for other users' comments.
 */
export async function deleteAdminCommentAction(
  input: DeleteAdminCommentInput
): Promise<DeleteAdminCommentResult> {
  const locale = resolveLocale(input?.lang);
  const dict = await getDictionary(locale);
  const errDict = dict.admin.comments.errors;

  const { user, permissions } = await getAuthenticatedUser();
  if (!user) {
    return { success: false, error: errDict.unauthorized };
  }

  const commentId = typeof input?.commentId === 'string' ? input.commentId.trim() : '';

  if (
    !hasAllPermissions(permissions, [
      PERMISSIONS.ADMIN_ACCESS,
      PERMISSIONS.COMMENTS_DELETE_ANY,
    ])
  ) {
    logAdminAction({
      actorId: user.id,
      action: 'admin.comment.delete',
      entityType: 'comment',
      entityId: commentId || 'unknown',
      status: 'blocked',
      metadata: { reason: 'missing_permission' },
    });
    return { success: false, error: errDict.forbidden };
  }

  if (!isValidUuid(commentId)) {
    return { success: false, error: errDict.invalidCommentId };
  }

  const supabase = await createServerSupabaseClient();

  const resolvedSlug =
    (await getCommentPublicationSlug(commentId, supabase)) ??
    (input.publicationSlug?.trim() || null);

  const { success, error } = await deleteComment(commentId, supabase);

  if (!success) {
    logAdminAction({
      actorId: user.id,
      action: 'admin.comment.delete',
      entityType: 'comment',
      entityId: commentId,
      status: 'error',
      metadata: {
        publicationSlug: resolvedSlug,
        errorMessage: error instanceof Error ? error.message : String(error ?? 'unknown'),
      },
    });
    return { success: false, error: errDict.deleteFailed };
  }

  logAdminAction({
    actorId: user.id,
    action: 'admin.comment.delete',
    entityType: 'comment',
    entityId: commentId,
    status: 'success',
    metadata: { publicationSlug: resolvedSlug },
  });

  for (const loc of i18n.locales) {
    revalidatePath(`/${loc}/admin/comments`);
    if (resolvedSlug) {
      revalidatePath(`/${loc}/articulo/${resolvedSlug}`);
    }
  }

  return { success: true };
}
