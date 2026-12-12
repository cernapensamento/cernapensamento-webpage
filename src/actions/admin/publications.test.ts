import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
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

import {
  adminDeletePublicationAction,
  adminTogglePublicationPinAction,
  adminUpdatePublicationStatusAction,
} from './publications';

function mockSupabaseMetadata(meta: { slug?: string; status?: string } | null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: meta, error: null });
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  mockCreateServerSupabaseClient.mockResolvedValue({ from });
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
});
