import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetAuthenticatedUser = vi.fn();
const mockCreateServerSupabaseClient = vi.fn();
const mockDeleteComment = vi.fn();
const mockGetCommentPublicationSlug = vi.fn();
const mockRevalidatePath = vi.fn();
const mockLogAdminAction = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: () => mockGetAuthenticatedUser(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mockCreateServerSupabaseClient(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock('@/lib/admin/logger', () => ({
  logAdminAction: (...args: unknown[]) => mockLogAdminAction(...args),
}));

vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>();
  return {
    ...actual,
    deleteComment: (...args: unknown[]) => mockDeleteComment(...args),
    getCommentPublicationSlug: (...args: unknown[]) => mockGetCommentPublicationSlug(...args),
  };
});

import * as adminCommentsActions from './comments';
import { deleteAdminCommentAction } from './comments';
import { PERMISSIONS } from '@/lib/db/schema';

const VALID_COMMENT_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '99999999-9999-4999-8999-999999999999';

describe('Admin Comments Server Action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateServerSupabaseClient.mockResolvedValue({ __mock: 'supabase' });
    mockGetCommentPublicationSlug.mockResolvedValue('ensaio-destacado');
    mockDeleteComment.mockResolvedValue({ success: true, error: null });
  });

  it('exposes no edit or update action for other users comments', () => {
    const exportedNames = Object.keys(adminCommentsActions);
    expect(exportedNames.some((name) => /edit|update/i.test(name))).toBe(false);
  });

  it('rejects unauthenticated callers', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: null,
      profile: null,
      roles: [],
      permissions: [],
    });

    const result = await deleteAdminCommentAction({
      commentId: VALID_COMMENT_ID,
      lang: 'gl',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(mockDeleteComment).not.toHaveBeenCalled();
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it('rejects authenticated callers lacking comments:delete_any and logs blocked attempt', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      profile: { id: ACTOR_ID },
      roles: ['reader'],
      permissions: [PERMISSIONS.ADMIN_ACCESS],
    });

    const result = await deleteAdminCommentAction({
      commentId: VALID_COMMENT_ID,
      lang: 'es',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('permisos');
    expect(mockDeleteComment).not.toHaveBeenCalled();
    expect(mockLogAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACTOR_ID,
        action: 'admin.comment.delete',
        entityType: 'comment',
        entityId: VALID_COMMENT_ID,
        status: 'blocked',
      })
    );
  });

  it('rejects malformed comment IDs before touching the database', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      profile: { id: ACTOR_ID },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });

    const result = await deleteAdminCommentAction({
      commentId: 'not-a-uuid',
      lang: 'gl',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(mockDeleteComment).not.toHaveBeenCalled();
  });

  it('hard-deletes comment, emits structured log, and revalidates admin comments and localized article paths', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      profile: { id: ACTOR_ID },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });

    const result = await deleteAdminCommentAction({
      commentId: VALID_COMMENT_ID,
      lang: 'gl',
    });

    expect(result).toEqual({ success: true });
    expect(mockDeleteComment).toHaveBeenCalledWith(VALID_COMMENT_ID, { __mock: 'supabase' });
    expect(mockLogAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACTOR_ID,
        action: 'admin.comment.delete',
        entityType: 'comment',
        entityId: VALID_COMMENT_ID,
        status: 'success',
        metadata: { publicationSlug: 'ensaio-destacado' },
      })
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/comments');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/comments');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/articulo/ensaio-destacado');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/es/articulo/ensaio-destacado');
  });

  it('returns localized error and logs failure when deleteComment fails', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: ACTOR_ID },
      profile: { id: ACTOR_ID },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });
    mockDeleteComment.mockResolvedValue({
      success: false,
      error: new Error('RLS blocked deletion'),
    });

    const result = await deleteAdminCommentAction({
      commentId: VALID_COMMENT_ID,
      publicationSlug: 'fallback-slug',
      lang: 'es',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('eliminar');
    expect(mockLogAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACTOR_ID,
        action: 'admin.comment.delete',
        entityType: 'comment',
        entityId: VALID_COMMENT_ID,
        status: 'error',
      })
    );
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});
