import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS, DB_TABLES } from '@/lib/db/schema';

const {
  revalidatePathMock,
  getAuthenticatedUserMock,
  createServerSupabaseClientMock,
  createTagWithTranslationsMock,
  updateTagWithTranslationsMock,
  deleteTagByIdMock,
  getTagByIdWithTranslationsMock,
  getPublicationSlugsByTagIdMock,
  logAdminActionMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  getAuthenticatedUserMock: vi.fn(),
  createServerSupabaseClientMock: vi.fn(),
  createTagWithTranslationsMock: vi.fn(),
  updateTagWithTranslationsMock: vi.fn(),
  deleteTagByIdMock: vi.fn(),
  getTagByIdWithTranslationsMock: vi.fn(),
  getPublicationSlugsByTagIdMock: vi.fn(),
  logAdminActionMock: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: getAuthenticatedUserMock,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: createServerSupabaseClientMock,
}));

vi.mock('@/lib/admin/logger', () => ({
  logAdminAction: logAdminActionMock,
}));

vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db')>('@/lib/db');
  return {
    ...actual,
    createTagWithTranslations: createTagWithTranslationsMock,
    updateTagWithTranslations: updateTagWithTranslationsMock,
    deleteTagById: deleteTagByIdMock,
    getTagByIdWithTranslations: getTagByIdWithTranslationsMock,
    getPublicationSlugsByTagId: getPublicationSlugsByTagIdMock,
  };
});

import {
  createAdminTagAction,
  updateAdminTagAction,
  deleteAdminTagAction,
} from './tags';

const MOCK_SUPABASE = { __mock: true };

describe('Admin Tags Server Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createServerSupabaseClientMock.mockResolvedValue(MOCK_SUPABASE);
  });

  describe('createAdminTagAction', () => {
    it('blocks users lacking admin:access or tags:create and logs blocked status', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'user-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_UPDATE],
      });

      const res = await createAdminTagAction({
        slug: 'historia',
        nameGl: 'Historia',
        nameEs: 'Historia',
        lang: 'gl',
      });

      expect(res.success).toBe(false);
      expect(res.error).toBeTruthy();
      expect(createTagWithTranslationsMock).not.toHaveBeenCalled();
      expect(logAdminActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-1',
          action: 'tags.create',
          entityType: DB_TABLES.TAGS,
          status: 'blocked',
        })
      );
    });

    it('rejects creation when gl or es name is missing', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_CREATE],
      });

      const missingEs = await createAdminTagAction({
        slug: 'musica',
        nameGl: 'Música',
        nameEs: '   ',
        lang: 'gl',
      });
      expect(missingEs.success).toBe(false);
      expect(createTagWithTranslationsMock).not.toHaveBeenCalled();

      const missingGl = await createAdminTagAction({
        slug: 'musica',
        nameGl: '',
        nameEs: 'Música',
        lang: 'es',
      });
      expect(missingGl.success).toBe(false);
      expect(createTagWithTranslationsMock).not.toHaveBeenCalled();
    });

    it('normalizes slug to lowercase kebab-case, creates tag, revalidates, and logs', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_CREATE],
      });
      createTagWithTranslationsMock.mockResolvedValue({
        success: true,
        id: 'tag-123',
        error: null,
      });

      const res = await createAdminTagAction({
        slug: '  Filosofía Política!  ',
        nameGl: 'Filosofía Política',
        nameEs: 'Filosofía Política',
        lang: 'gl',
      });

      expect(res.success).toBe(true);
      expect(res.tag).toEqual({
        id: 'tag-123',
        slug: 'filosofia-politica',
        nameGl: 'Filosofía Política',
        nameEs: 'Filosofía Política',
      });
      expect(createTagWithTranslationsMock).toHaveBeenCalledWith(
        'filosofia-politica',
        [
          { lang: 'gl', name: 'Filosofía Política' },
          { lang: 'es', name: 'Filosofía Política' },
        ],
        MOCK_SUPABASE
      );
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/admin/tags');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/admin/tags');
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/articulos');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/articulos');
      expect(logAdminActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'tags.create',
          entityType: DB_TABLES.TAGS,
          entityId: 'tag-123',
          status: 'success',
          metadata: expect.objectContaining({ slug: 'filosofia-politica' }),
        })
      );
    });

    it('derives normalized slug from nameGl when slug is omitted and maps 23505 duplicate error', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_CREATE],
      });
      createTagWithTranslationsMock.mockResolvedValue({
        success: false,
        error: { code: '23505', message: 'duplicate key value' },
      });

      const res = await createAdminTagAction({
        slug: '',
        nameGl: 'Crítica Literaria',
        nameEs: 'Crítica Literaria',
        lang: 'es',
      });

      expect(createTagWithTranslationsMock).toHaveBeenCalledWith(
        'critica-literaria',
        expect.any(Array),
        MOCK_SUPABASE
      );
      expect(res.success).toBe(false);
      expect(res.error).toContain('slug');
    });
  });

  describe('updateAdminTagAction', () => {
    const TAG_1_UUID = '11111111-1111-4111-8111-111111111111';

    it('rejects unauthenticated callers with unauthorized error without logging Sentry breadcrumbs', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: null,
        permissions: [],
      });

      const res = await updateAdminTagAction({
        tagId: TAG_1_UUID,
        slug: 'arte',
        nameGl: 'Arte',
        nameEs: 'Arte',
        lang: 'gl',
      });

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/iniciar sesión/i);
      expect(logAdminActionMock).not.toHaveBeenCalled();
      expect(updateTagWithTranslationsMock).not.toHaveBeenCalled();
    });

    it('rejects malformed non-UUID tagId before hitting the database', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_UPDATE],
      });

      const res = await updateAdminTagAction({
        tagId: 'not-a-uuid',
        slug: 'arte',
        nameGl: 'Arte',
        nameEs: 'Arte',
        lang: 'gl',
      });

      expect(res.success).toBe(false);
      expect(updateTagWithTranslationsMock).not.toHaveBeenCalled();
    });

    it('blocks users lacking tags:update', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'user-2' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_CREATE],
      });

      const res = await updateAdminTagAction({
        tagId: TAG_1_UUID,
        slug: 'arte',
        nameGl: 'Arte',
        nameEs: 'Arte',
        lang: 'gl',
      });

      expect(res.success).toBe(false);
      expect(updateTagWithTranslationsMock).not.toHaveBeenCalled();
      expect(logAdminActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-2',
          action: 'tags.update',
          entityId: TAG_1_UUID,
          status: 'blocked',
        })
      );
    });

    it('enforces bilingual names, normalizes slug, revalidates affected articles, and logs', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_UPDATE],
      });
      getPublicationSlugsByTagIdMock.mockResolvedValue(['artigo-uno', 'artigo-dos']);
      updateTagWithTranslationsMock.mockResolvedValue({ success: true, error: null });

      const res = await updateAdminTagAction({
        tagId: TAG_1_UUID,
        slug: '  Ensaio_Crítico ',
        nameGl: 'Ensaio Crítico',
        nameEs: 'Ensayo Crítico',
        lang: 'gl',
      });

      expect(res.success).toBe(true);
      expect(updateTagWithTranslationsMock).toHaveBeenCalledWith(
        TAG_1_UUID,
        {
          slug: 'ensaio-critico',
          nameGl: 'Ensaio Crítico',
          nameEs: 'Ensayo Crítico',
        },
        MOCK_SUPABASE
      );
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/admin/tags');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/admin/tags');
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/articulos');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/articulos');
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/articulo/artigo-uno');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/articulo/artigo-dos');
      expect(logAdminActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'tags.update',
          entityType: DB_TABLES.TAGS,
          entityId: TAG_1_UUID,
          status: 'success',
          metadata: expect.objectContaining({ slug: 'ensaio-critico' }),
        })
      );
    });
  });

  describe('deleteAdminTagAction', () => {
    const TAG_9_UUID = '99999999-9999-4999-8999-999999999999';

    it('rejects malformed non-UUID tagId before hitting the database', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_DELETE],
      });

      const res = await deleteAdminTagAction({ tagId: 'tag-9', lang: 'gl' });
      expect(res.success).toBe(false);
      expect(deleteTagByIdMock).not.toHaveBeenCalled();
    });

    it('blocks users lacking tags:delete', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'user-3' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_UPDATE],
      });

      const res = await deleteAdminTagAction({ tagId: TAG_9_UUID, lang: 'gl' });
      expect(res.success).toBe(false);
      expect(deleteTagByIdMock).not.toHaveBeenCalled();
      expect(logAdminActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-3',
          action: 'tags.delete',
          entityId: TAG_9_UUID,
          status: 'blocked',
        })
      );
    });

    it('hard-deletes attached tags, revalidates affected articles & archives, and logs target slug + untagged count', async () => {
      getAuthenticatedUserMock.mockResolvedValue({
        user: { id: 'admin-1' },
        permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_DELETE],
      });
      getTagByIdWithTranslationsMock.mockResolvedValue({
        id: TAG_9_UUID,
        slug: 'obsoleta',
        nameGl: 'Obsoleta',
        nameEs: 'Obsoleta',
        usageCount: 5,
        createdAt: null,
      });
      getPublicationSlugsByTagIdMock.mockResolvedValue(['pub-a', 'pub-b']);
      deleteTagByIdMock.mockResolvedValue({ success: true, error: null });

      const res = await deleteAdminTagAction({ tagId: TAG_9_UUID, lang: 'gl' });

      expect(res.success).toBe(true);
      expect(res.deletedTagId).toBe(TAG_9_UUID);
      expect(res.untaggedCount).toBe(5);
      expect(deleteTagByIdMock).toHaveBeenCalledWith(TAG_9_UUID, MOCK_SUPABASE);
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/admin/tags');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/admin/tags');
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/articulos');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/articulos');
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es');
      expect(revalidatePathMock).toHaveBeenCalledWith('/gl/articulo/pub-a');
      expect(revalidatePathMock).toHaveBeenCalledWith('/es/articulo/pub-b');
      expect(logAdminActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'admin-1',
          action: 'tags.delete',
          entityType: DB_TABLES.TAGS,
          entityId: TAG_9_UUID,
          status: 'success',
          metadata: expect.objectContaining({
            slug: 'obsoleta',
            untaggedPublications: 5,
          }),
        })
      );
    });
  });
});
