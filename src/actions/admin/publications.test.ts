import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DB_RPCS,
  EDITOR_ACTIONS,
  PERMISSIONS,
  PUBLICATION_STATUSES,
  type PermissionValue,
} from '@/lib/db/schema';

const mockGetAuthenticatedUser = vi.fn();
const mockCreateServerSupabaseClient = vi.fn();
const mockUpdatePublicationStatus = vi.fn();
const mockSetPublicationPinned = vi.fn();
const mockDeletePublication = vi.fn();
const mockGetPublicationAssetsForCleanup = vi.fn();
const mockSweepPublicationStorageFolder = vi.fn();
const mockCleanupPublicationImages = vi.fn();
const mockRevalidatePath = vi.fn();
const mockLogAdminAction = vi.fn();
const mockSaveArticleAction = vi.fn();
const mockRpc = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: (...args: unknown[]) => mockCreateServerSupabaseClient(...args),
}));

vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db')>('@/lib/db');
  return {
    ...actual,
    updatePublicationStatus: (...args: unknown[]) => mockUpdatePublicationStatus(...args),
    setPublicationPinned: (...args: unknown[]) => mockSetPublicationPinned(...args),
    deletePublication: (...args: unknown[]) => mockDeletePublication(...args),
    getPublicationAssetsForCleanup: (...args: unknown[]) =>
      mockGetPublicationAssetsForCleanup(...args),
  };
});

vi.mock('@/lib/storage', async () => {
  const actual = await vi.importActual<typeof import('@/lib/storage')>('@/lib/storage');
  return {
    ...actual,
    sweepPublicationStorageFolder: (...args: unknown[]) =>
      mockSweepPublicationStorageFolder(...args),
    cleanupPublicationImages: (...args: unknown[]) => mockCleanupPublicationImages(...args),
  };
});

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock('@/lib/admin/logger', () => ({
  logAdminAction: (...args: unknown[]) => mockLogAdminAction(...args),
}));

vi.mock('@/actions/articles', () => ({
  saveArticleAction: (...args: unknown[]) => mockSaveArticleAction(...args),
}));

import {
  adminDeletePublicationAction,
  adminReassignPublicationAuthorAction,
  adminSavePublicationAction,
  adminTogglePublicationPinAction,
  adminUpdatePublicationStatusAction,
} from './publications';

function mockSupabaseMetadata(meta: { slug?: string; status?: string } | null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: meta, error: null });
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  mockCreateServerSupabaseClient.mockResolvedValue({ from, rpc: mockRpc });
}

function setAuth(permissions: PermissionValue[], userId = 'admin-1') {
  mockGetAuthenticatedUser.mockResolvedValue({
    user: { id: userId },
    profile: { id: userId, full_name: 'Admin' },
    roles: ['admin'],
    permissions,
  });
}

describe('Admin Publication Server Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSupabaseMetadata({ slug: 'artigo-proba', status: PUBLICATION_STATUSES.DRAFT });
  });

  describe('adminUpdatePublicationStatusAction', () => {
    it('rejects unauthenticated callers', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: null,
        profile: null,
        roles: [],
        permissions: [],
      });

      const res = await adminUpdatePublicationStatusAction(
        'pub-1',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );
      expect(res.success).toBe(false);
      expect(mockUpdatePublicationStatus).not.toHaveBeenCalled();
    });

    it('requires publications:publish when transitioning to published', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_UPDATE_ANY]);

      const res = await adminUpdatePublicationStatusAction(
        'pub-1',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );

      expect(res.success).toBe(false);
      expect(mockUpdatePublicationStatus).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.status_override',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'blocked',
        })
      );
    });

    it('requires publications:update_any when reverting to draft or in_review', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PUBLISH]);

      const res = await adminUpdatePublicationStatusAction(
        'pub-1',
        PUBLICATION_STATUSES.DRAFT,
        'es'
      );

      expect(res.success).toBe(false);
      expect(mockUpdatePublicationStatus).not.toHaveBeenCalled();
    });

    it('returns forbidden and logs blocked when RLS rejects update with 0 affected rows', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PUBLISH]);
      mockUpdatePublicationStatus.mockResolvedValue({
        success: false,
        error: null,
        affectedRows: 0,
      });

      const res = await adminUpdatePublicationStatusAction(
        'pub-1',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );

      expect(res.success).toBe(false);
      expect(res.error).toContain('permisos');
      expect(mockRevalidatePath).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.status_override',
          entityId: 'pub-1',
          status: 'blocked',
          metadata: expect.objectContaining({ reason: 'rls_no_rows_affected' }),
        })
      );
    });

    it('surfaces publications_language_content_check constraint errors cleanly on incomplete drafts', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PUBLISH]);
      mockUpdatePublicationStatus.mockResolvedValue({
        success: false,
        error: {
          code: '23514',
          message:
            'new row for relation "publications" violates check constraint "publications_language_content_check"',
        },
      });

      const res = await adminUpdatePublicationStatusAction(
        'pub-1',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );

      expect(res.success).toBe(false);
      expect(res.error).toContain('Non se pode publicar');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.status_override',
          entityId: 'pub-1',
          status: 'error',
        })
      );
    });

    it('updates status, revalidates all localized public & admin paths, and emits structured log', async () => {
      setAuth([
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.PUBLICATIONS_PUBLISH,
        PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
      ]);
      mockUpdatePublicationStatus.mockResolvedValue({ success: true, error: null });

      const res = await adminUpdatePublicationStatusAction(
        'pub-1',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );

      expect(res).toEqual({ success: true });
      expect(mockUpdatePublicationStatus).toHaveBeenCalledWith(
        'pub-1',
        PUBLICATION_STATUSES.PUBLISHED,
        expect.anything()
      );
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/articulos');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/articulos');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/escritorio');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/escritorio');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/articulo/artigo-proba');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/articulo/artigo-proba');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/publications');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.status_override',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'success',
        })
      );
    });
  });

  describe('adminTogglePublicationPinAction', () => {
    it('denies callers without publications:pin', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL]);

      const res = await adminTogglePublicationPinAction('pub-1', true, 'gl');
      expect(res.success).toBe(false);
      expect(mockSetPublicationPinned).not.toHaveBeenCalled();
    });

    it('toggles is_pinned, revalidates localized paths, and logs action', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PIN]);
      mockSetPublicationPinned.mockResolvedValue({ success: true, error: null });

      const res = await adminTogglePublicationPinAction('pub-1', true, 'gl');

      expect(res).toEqual({ success: true });
      expect(mockSetPublicationPinned).toHaveBeenCalledWith('pub-1', true, expect.anything());
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.pin_toggle',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'success',
          metadata: expect.objectContaining({ isPinned: true }),
        })
      );
    });
  });

  describe('adminDeletePublicationAction', () => {
    it('denies callers without publications:delete_any', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_DELETE_OWN]);

      const res = await adminDeletePublicationAction('pub-1', 'gl');
      expect(res.success).toBe(false);
      expect(mockDeletePublication).not.toHaveBeenCalled();
    });

    it('hard-deletes any status, runs best-effort Storage cleanup across gl & es keys, revalidates, and logs', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_DELETE_ANY]);
      mockSupabaseMetadata({ slug: 'publicado-a-borrar', status: PUBLICATION_STATUSES.PUBLISHED });
      mockGetPublicationAssetsForCleanup.mockResolvedValue({
        author_id: 'author-9',
        cover_image_url:
          'https://example.supabase.co/storage/v1/object/public/media/publications/pub-1/cover.webp',
        content: {
          gl: '<p><img src="https://example.supabase.co/storage/v1/object/public/media/publications/pub-1/inline/gl.webp" /></p>',
          es: '<p><img src="https://example.supabase.co/storage/v1/object/public/media/publications/pub-1/inline/es.webp" /></p>',
        },
      });
      mockDeletePublication.mockResolvedValue({ success: true, error: null });
      mockSweepPublicationStorageFolder.mockRejectedValueOnce(new Error('storage transient error'));
      mockCleanupPublicationImages.mockResolvedValue(undefined);

      const res = await adminDeletePublicationAction('pub-1', 'gl');

      // Storage error must not mask completed DB deletion
      expect(res).toEqual({ success: true });
      expect(mockDeletePublication).toHaveBeenCalledWith('pub-1', expect.anything());
      expect(mockSweepPublicationStorageFolder).toHaveBeenCalledWith(expect.anything(), 'pub-1');
      expect(mockCleanupPublicationImages).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          coverUrl:
            'https://example.supabase.co/storage/v1/object/public/media/publications/pub-1/cover.webp',
          contentGl: expect.stringContaining('gl.webp'),
          contentEs: expect.stringContaining('es.webp'),
        })
      );
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/articulos');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/articulos');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/escritorio');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/escritorio');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/articulo/publicado-a-borrar');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/articulo/publicado-a-borrar');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/publications');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.delete',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'success',
        })
      );
    });
  });

  describe('adminReassignPublicationAuthorAction', () => {
    it('rejects unauthenticated callers', async () => {
      mockGetAuthenticatedUser.mockResolvedValue({
        user: null,
        profile: null,
        roles: [],
        permissions: [],
      });

      const res = await adminReassignPublicationAuthorAction('pub-1', 'user-2', 'gl');
      expect(res.success).toBe(false);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('denies callers without publications:update_any and logs blocked action', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL]);

      const res = await adminReassignPublicationAuthorAction('pub-1', 'user-2', 'gl');
      expect(res.success).toBe(false);
      expect(mockRpc).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.reassign_author',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'blocked',
        })
      );
    });

    it('maps ineligible target author RPC errors cleanly', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_UPDATE_ANY]);
      mockRpc.mockResolvedValue({
        data: null,
        error: {
          code: '22023',
          message: 'Target author is not eligible: missing publications:create permission.',
        },
      });

      const res = await adminReassignPublicationAuthorAction('pub-1', 'reader-1', 'gl');
      expect(res.success).toBe(false);
      expect(res.error).toContain('non ten permiso para ser autor');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.reassign_author',
          entityId: 'pub-1',
          status: 'error',
        })
      );
    });

    it('invokes reassign_publication_author RPC, revalidates affected author/article/admin paths, and logs success', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_UPDATE_ANY]);
      mockRpc.mockResolvedValue({
        data: [
          {
            publication_id: 'pub-1',
            previous_author_id: 'user-old',
            new_author_id: 'user-new',
            slug: 'ensaio-cerna',
            previous_author_slug: 'ana-silva',
            new_author_slug: 'xoan-perez',
          },
        ],
        error: null,
      });

      const res = await adminReassignPublicationAuthorAction('pub-1', 'user-new', 'gl');

      expect(res).toEqual({ success: true });
      expect(mockRpc).toHaveBeenCalledWith(DB_RPCS.REASSIGN_PUBLICATION_AUTHOR, {
        p_publication_id: 'pub-1',
        p_new_author_id: 'user-new',
      });
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/articulo/ensaio-cerna');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/articulo/ensaio-cerna');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autor/ana-silva');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autor/ana-silva');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autor/xoan-perez');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autor/xoan-perez');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autores');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.reassign_author',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'success',
          metadata: expect.objectContaining({
            previousAuthorId: 'user-old',
            newAuthorId: 'user-new',
            slug: 'ensaio-cerna',
          }),
        })
      );
    });
  });

  describe('adminSavePublicationAction', () => {
    const sampleInput = {
      id: 'pub-1',
      title: { gl: 'Título corrixido' },
      content: { gl: '<p>Contido corrixido</p>' },
      action: EDITOR_ACTIONS.DRAFT,
      lang: 'gl' as const,
    };

    it('denies callers missing publications:update_any and logs blocked action', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL]);

      const res = await adminSavePublicationAction(sampleInput);

      expect(res.success).toBe(false);
      expect(mockSaveArticleAction).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.edit',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'blocked',
        })
      );
    });

    it('rejects missing publication id without delegating to saveArticleAction', async () => {
      setAuth([
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.PUBLICATIONS_READ_ALL,
        PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
      ]);

      const { id: _omitted, ...withoutId } = sampleInput;
      void _omitted;
      const res = await adminSavePublicationAction(withoutId);

      expect(res.success).toBe(false);
      expect(mockSaveArticleAction).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.edit',
          status: 'blocked',
          metadata: expect.objectContaining({ reason: 'missing_publication_id' }),
        })
      );
    });

    it('delegates to saveArticleAction without requiring desk:access, revalidates admin routes, and emits structured log', async () => {
      // Explicitly omit desk:access
      setAuth([
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.PUBLICATIONS_READ_ALL,
        PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
      ]);
      mockSaveArticleAction.mockResolvedValue({
        success: true,
        id: 'pub-1',
        slug: 'titulo-corrixido',
      });

      const res = await adminSavePublicationAction(sampleInput);

      expect(res).toEqual({
        success: true,
        id: 'pub-1',
        slug: 'titulo-corrixido',
      });
      expect(mockSaveArticleAction).toHaveBeenCalledWith(sampleInput);
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith(
        '/gl/admin/publications/titulo-corrixido/edit'
      );
      expect(mockRevalidatePath).toHaveBeenCalledWith(
        '/es/admin/publications/titulo-corrixido/edit'
      );
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.edit',
          entityType: 'publication',
          entityId: 'pub-1',
          status: 'success',
          metadata: expect.objectContaining({
            slug: 'titulo-corrixido',
            editorAction: EDITOR_ACTIONS.DRAFT,
          }),
        })
      );
    });
  });
});
