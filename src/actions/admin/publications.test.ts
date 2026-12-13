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

const PUB_ID = '11111111-1111-4111-8111-111111111111';
const USER_NEW_ID = '22222222-2222-4222-8222-222222222222';
const READER_ID = '33333333-3333-4333-8333-333333333333';
const USER_OLD_ID = '44444444-4444-4444-8444-444444444444';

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
        PUB_ID,
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );
      expect(res.success).toBe(false);
      expect(mockUpdatePublicationStatus).not.toHaveBeenCalled();
    });

    it('rejects malformed non-UUID publicationId before hitting the database', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PUBLISH]);

      const res = await adminUpdatePublicationStatusAction(
        'not-a-uuid',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );
      expect(res.success).toBe(false);
      expect(mockUpdatePublicationStatus).not.toHaveBeenCalled();
    });

    it('requires publications:publish when transitioning to published', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_UPDATE_ANY]);

      const res = await adminUpdatePublicationStatusAction(
        PUB_ID,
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
          entityId: PUB_ID,
          status: 'blocked',
        })
      );
    });

    it('requires publications:update_any when reverting to draft or in_review', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PUBLISH]);

      const res = await adminUpdatePublicationStatusAction(
        PUB_ID,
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
        PUB_ID,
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
          entityId: PUB_ID,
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
        PUB_ID,
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );

      expect(res.success).toBe(false);
      expect(res.error).toContain('Non se pode publicar');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.status_override',
          entityId: PUB_ID,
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
        PUB_ID,
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );

      expect(res).toEqual({ success: true });
      expect(mockUpdatePublicationStatus).toHaveBeenCalledWith(
        PUB_ID,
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
          entityId: PUB_ID,
          status: 'success',
        })
      );
    });
  });

  describe('adminTogglePublicationPinAction', () => {
    it('denies callers without publications:pin', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL]);

      const res = await adminTogglePublicationPinAction(PUB_ID, true, 'gl');
      expect(res.success).toBe(false);
      expect(mockSetPublicationPinned).not.toHaveBeenCalled();
    });

    it('rejects non-UUID publicationId and non-boolean isPinned values', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PIN]);

      const badId = await adminTogglePublicationPinAction('bad-id', true, 'gl');
      expect(badId.success).toBe(false);

      const badFlag = await adminTogglePublicationPinAction(
        PUB_ID,
        'true' as unknown as boolean,
        'gl'
      );
      expect(badFlag.success).toBe(false);
      expect(mockSetPublicationPinned).not.toHaveBeenCalled();
    });

    it('toggles is_pinned, revalidates localized paths, and logs action', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_PIN]);
      mockSetPublicationPinned.mockResolvedValue({ success: true, error: null });

      const res = await adminTogglePublicationPinAction(PUB_ID, true, 'gl');

      expect(res).toEqual({ success: true });
      expect(mockSetPublicationPinned).toHaveBeenCalledWith(PUB_ID, true, expect.anything());
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/publications');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.pin_toggle',
          entityType: 'publication',
          entityId: PUB_ID,
          status: 'success',
          metadata: expect.objectContaining({ isPinned: true }),
        })
      );
    });
  });

  describe('adminDeletePublicationAction', () => {
    it('denies callers without publications:delete_any', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_DELETE_OWN]);

      const res = await adminDeletePublicationAction(PUB_ID, 'gl');
      expect(res.success).toBe(false);
      expect(mockDeletePublication).not.toHaveBeenCalled();
    });

    it('hard-deletes any status, runs best-effort Storage cleanup across gl & es keys, revalidates, and logs', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_DELETE_ANY]);
      mockSupabaseMetadata({ slug: 'publicado-a-borrar', status: PUBLICATION_STATUSES.PUBLISHED });
      mockGetPublicationAssetsForCleanup.mockResolvedValue({
        author_id: 'author-9',
        cover_image_url:
          `https://example.supabase.co/storage/v1/object/public/media/publications/${PUB_ID}/cover.webp`,
        content: {
          gl: `<p><img src="https://example.supabase.co/storage/v1/object/public/media/publications/${PUB_ID}/inline/gl.webp" /></p>`,
          es: `<p><img src="https://example.supabase.co/storage/v1/object/public/media/publications/${PUB_ID}/inline/es.webp" /></p>`,
        },
      });
      mockDeletePublication.mockResolvedValue({ success: true, error: null });
      mockSweepPublicationStorageFolder.mockRejectedValueOnce(new Error('storage transient error'));
      mockCleanupPublicationImages.mockResolvedValue(undefined);

      const res = await adminDeletePublicationAction(PUB_ID, 'gl');

      // Storage error must not mask completed DB deletion
      expect(res).toEqual({ success: true });
      expect(mockDeletePublication).toHaveBeenCalledWith(PUB_ID, expect.anything());
      expect(mockSweepPublicationStorageFolder).toHaveBeenCalledWith(expect.anything(), PUB_ID);
      expect(mockCleanupPublicationImages).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          coverUrl:
            `https://example.supabase.co/storage/v1/object/public/media/publications/${PUB_ID}/cover.webp`,
          content: {
            gl: expect.stringContaining('gl.webp'),
            es: expect.stringContaining('es.webp'),
          },
          ownership: {
            publicationId: PUB_ID,
            authorId: 'author-9',
          },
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
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/comments');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/comments');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/admin/tags');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/admin/tags');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/gl/autores');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/es/autores');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.delete',
          entityType: 'publication',
          entityId: PUB_ID,
          status: 'success',
        })
      );
    });

    it('blocks regex-bypass victim paths from reaching storage.remove during admin deletion', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_DELETE_ANY]);

      const mockRemove = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockStorageFrom = vi.fn().mockReturnValue({ remove: mockRemove });
      const maybeSingle = vi
        .fn()
        .mockResolvedValue({ data: { slug: 'borrador-malicioso', status: PUBLICATION_STATUSES.DRAFT }, error: null });
      const eq = vi.fn(() => ({ maybeSingle }));
      const select = vi.fn(() => ({ eq }));
      const from = vi.fn(() => ({ select }));
      mockCreateServerSupabaseClient.mockResolvedValue({
        from,
        rpc: mockRpc,
        storage: { from: mockStorageFrom },
      });

      const actualStorage = await vi.importActual<typeof import('@/lib/storage')>('@/lib/storage');
      mockCleanupPublicationImages.mockImplementationOnce(actualStorage.cleanupPublicationImages);
      mockSweepPublicationStorageFolder.mockResolvedValueOnce(undefined);
      mockDeletePublication.mockResolvedValueOnce({ success: true, error: null });

      const victimUserId = '99999999-9999-4999-8999-999999999999';
      const otherPubId = '88888888-8888-4888-8888-888888888888';

      mockGetPublicationAssetsForCleanup.mockResolvedValueOnce({
        author_id: USER_OLD_ID,
        cover_image_url: `https://example.supabase.co/storage/v1/object/public/media/publications/${otherPubId}/victim-cover.webp`,
        content: {
          gl: [
            `<p><img src="https://example.supabase.co/storage/v1/object/public/media/publications/${PUB_ID}/inline/owned.webp" /></p>`,
            `<p><img data-src="users/${victimUserId}/avatar.webp" /></p>`,
            `<p><img alt=""src="publications/${otherPubId}/cover.webp" /></p>`,
            `<p><img src="publications/${otherPubId}/mismatch.webp' /></p>`,
            `<p><img src="users/${victimUserId}/unclosed.webp"`,
          ].join(''),
          es: null,
        },
      });

      const res = await adminDeletePublicationAction(PUB_ID, 'gl');

      expect(res).toEqual({ success: true });
      expect(mockStorageFrom).toHaveBeenCalledWith('media');
      expect(mockRemove).toHaveBeenCalledTimes(1);
      expect(mockRemove).toHaveBeenCalledWith([`publications/${PUB_ID}/inline/owned.webp`]);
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

      const res = await adminReassignPublicationAuthorAction(PUB_ID, USER_NEW_ID, 'gl');
      expect(res.success).toBe(false);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('denies callers without publications:update_any and logs blocked action', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL]);

      const res = await adminReassignPublicationAuthorAction(PUB_ID, USER_NEW_ID, 'gl');
      expect(res.success).toBe(false);
      expect(mockRpc).not.toHaveBeenCalled();
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.reassign_author',
          entityType: 'publication',
          entityId: PUB_ID,
          status: 'blocked',
        })
      );
    });

    it('rejects malformed non-UUID publicationId or newAuthorId before invoking RPC', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_UPDATE_ANY]);

      const res = await adminReassignPublicationAuthorAction(PUB_ID, 'not-a-uuid', 'gl');
      expect(res.success).toBe(false);
      expect(mockRpc).not.toHaveBeenCalled();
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

      const res = await adminReassignPublicationAuthorAction(PUB_ID, READER_ID, 'gl');
      expect(res.success).toBe(false);
      expect(res.error).toContain('non ten permiso para ser autor');
      expect(mockLogAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'publication.reassign_author',
          entityId: PUB_ID,
          status: 'error',
        })
      );
    });

    it('invokes reassign_publication_author RPC, revalidates affected author/article/admin paths, and logs success', async () => {
      setAuth([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_UPDATE_ANY]);
      mockRpc.mockResolvedValue({
        data: [
          {
            publication_id: PUB_ID,
            previous_author_id: USER_OLD_ID,
            new_author_id: USER_NEW_ID,
            slug: 'ensaio-cerna',
            previous_author_slug: 'ana-silva',
            new_author_slug: 'xoan-perez',
          },
        ],
        error: null,
      });

      const res = await adminReassignPublicationAuthorAction(PUB_ID, USER_NEW_ID, 'gl');

      expect(res).toEqual({ success: true });
      expect(mockRpc).toHaveBeenCalledWith(DB_RPCS.REASSIGN_PUBLICATION_AUTHOR, {
        p_publication_id: PUB_ID,
        p_new_author_id: USER_NEW_ID,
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
          entityId: PUB_ID,
          status: 'success',
          metadata: expect.objectContaining({
            previousAuthorId: USER_OLD_ID,
            newAuthorId: USER_NEW_ID,
            slug: 'ensaio-cerna',
          }),
        })
      );
    });
  });

  describe('adminSavePublicationAction', () => {
    const sampleInput = {
      id: PUB_ID,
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
          entityId: PUB_ID,
          status: 'blocked',
        })
      );
    });

    it('rejects missing or non-UUID publication id without delegating to saveArticleAction', async () => {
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
          metadata: expect.objectContaining({ reason: 'invalid_publication_id' }),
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
        id: PUB_ID,
        slug: 'titulo-corrixido',
      });

      const res = await adminSavePublicationAction(sampleInput);

      expect(res).toEqual({
        success: true,
        id: PUB_ID,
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
          entityId: PUB_ID,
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
