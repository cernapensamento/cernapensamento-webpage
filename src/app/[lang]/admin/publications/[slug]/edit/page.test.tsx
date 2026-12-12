import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS, PUBLICATION_STATUSES, PUBLICATION_TYPES } from '@/lib/db/schema';
import type { PublicationDetail } from '@/lib/db/types';

const mockGetAuthenticatedUser = vi.fn();
const mockGetPublicationBySlug = vi.fn();
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockEditarArticuloFormProps = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
}));

vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db')>('@/lib/db');
  return {
    ...actual,
    getPublicationBySlug: (...args: unknown[]) => mockGetPublicationBySlug(...args),
  };
});

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('@/actions/admin/publications', () => ({
  adminSavePublicationAction: vi.fn(),
}));

vi.mock('@/components/forms/EditarArticuloForm', () => ({
  default: (props: Record<string, unknown>) => {
    mockEditarArticuloFormProps(props);
    return <div data-testid="editar-articulo-form" />;
  },
}));

import { adminSavePublicationAction } from '@/actions/admin/publications';
import AdminEditPublicationPage from './page';

function makePublication(status: PublicationDetail['status']): PublicationDetail {
  return {
    id: `pub-${status}`,
    slug: `artigo-${status}`,
    title: { gl: `Título ${status}`, es: `Título ${status}` },
    subtitle: null,
    content: { gl: '<p>Texto</p>', es: '<p>Texto</p>' },
    cover_image_url: null,
    type: PUBLICATION_TYPES.ARTICLE,
    status,
    original_language: 'gl',
    is_pinned: false,
    show_index: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    published_at: status === PUBLICATION_STATUSES.PUBLISHED ? '2026-01-02T00:00:00Z' : null,
    author: {
      id: 'author-1',
      full_name: 'María Castro',
      slug: 'maria-castro',
      avatar_url: null,
      bio: null,
    },
    tags: [],
  };
}

describe('AdminEditPublicationPage (/[lang]/admin/publications/[slug]/edit)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders in-shell 403 AdminAccessDenied when publications:update_any or publications:read_all is missing', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'auditor-1' },
      profile: { id: 'auditor-1' },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL],
    });

    const element = await AdminEditPublicationPage({
      params: Promise.resolve({ lang: 'gl', slug: 'artigo-draft' }),
    });

    render(element);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(mockGetPublicationBySlug).not.toHaveBeenCalled();
    expect(screen.queryByTestId('editar-articulo-form')).not.toBeInTheDocument();
  });

  it('calls notFound() when publication does not exist', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'admin-1' },
      profile: { id: 'admin-1' },
      roles: ['admin'],
      permissions: [
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.PUBLICATIONS_READ_ALL,
        PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
      ],
    });
    mockGetPublicationBySlug.mockResolvedValue(null);

    await expect(
      AdminEditPublicationPage({
        params: Promise.resolve({ lang: 'gl', slug: 'inexistente' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalled();
  });

  it.each([
    PUBLICATION_STATUSES.DRAFT,
    PUBLICATION_STATUSES.IN_REVIEW,
    PUBLICATION_STATUSES.PUBLISHED,
  ])(
    'mounts shared EditarArticuloForm inside Admin shell for %s publication without requiring desk:access',
    async (status) => {
      // Explicitly omit PERMISSIONS.DESK_ACCESS
      const permissions = [
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.PUBLICATIONS_READ_ALL,
        PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
      ];
      mockGetAuthenticatedUser.mockResolvedValue({
        user: { id: 'admin-no-desk' },
        profile: { id: 'admin-no-desk' },
        roles: ['admin'],
        permissions,
      });
      const publication = makePublication(status);
      mockGetPublicationBySlug.mockResolvedValue(publication);

      const element = await AdminEditPublicationPage({
        params: Promise.resolve({ lang: 'gl', slug: publication.slug }),
      });

      render(element);

      expect(screen.getByTestId('editar-articulo-form')).toBeInTheDocument();
      const backLink = screen.getByRole('link', { name: /Volver a Publicacións/i });
      expect(backLink).toHaveAttribute('href', '/gl/admin/publications');

      expect(mockEditarArticuloFormProps).toHaveBeenCalledWith(
        expect.objectContaining({
          publication,
          permissions,
          lang: 'gl',
          redirectTo: '/gl/admin/publications',
          saveAction: adminSavePublicationAction,
        })
      );
    }
  );
});
