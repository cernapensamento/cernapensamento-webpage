import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS } from '@/lib/db/schema';

const { getAuthenticatedUserMock, listAdminTagsMock } = vi.hoisted(() => ({
  getAuthenticatedUserMock: vi.fn(),
  listAdminTagsMock: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: getAuthenticatedUserMock,
}));

vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db')>('@/lib/db');
  return {
    ...actual,
    listAdminTags: listAdminTagsMock,
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/gl/admin/tags',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}));

import AdminTagsPage from './page';

describe('AdminTagsPage (/[lang]/admin/tags)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders in-shell 403 AdminAccessDenied when user has no tags:* permission', async () => {
    getAuthenticatedUserMock.mockResolvedValue({
      user: { id: 'mod-1' },
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });

    const ui = await AdminTagsPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    expect(screen.getByRole('alert')).toHaveTextContent(/403/i);
    expect(listAdminTagsMock).not.toHaveBeenCalled();
  });

  it('renders tags table when user holds at least one tags:* permission', async () => {
    getAuthenticatedUserMock.mockResolvedValue({
      user: { id: 'tag-editor-1' },
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_UPDATE],
    });
    listAdminTagsMock.mockResolvedValue({
      items: [
        {
          id: 'tag-1',
          slug: 'politica',
          nameGl: 'Política',
          nameEs: 'Política',
          usageCount: 3,
          createdAt: null,
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 50,
      totalPages: 1,
    });

    const ui = await AdminTagsPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({ q: 'pol', page: '1' }),
    });
    render(ui);

    expect(listAdminTagsMock).toHaveBeenCalledWith({
      lang: 'gl',
      q: 'pol',
      page: 1,
      pageSize: 50,
    });
    expect(screen.getByText('politica')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Editar slug de politica/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Crear etiqueta/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Eliminar$/i })).not.toBeInTheDocument();
  });
});
