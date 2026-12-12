import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS } from '@/lib/db/schema';

const mockGetAuthenticatedUser = vi.fn();
const mockGetAdminComments = vi.fn();
const mockGetAdminCommentFilterOptions = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: () => mockGetAuthenticatedUser(),
}));

vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>();
  return {
    ...actual,
    getAdminComments: (...args: unknown[]) => mockGetAdminComments(...args),
    getAdminCommentFilterOptions: (...args: unknown[]) =>
      mockGetAdminCommentFilterOptions(...args),
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/gl/admin/comments',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({ success: vi.fn() }),
}));

import AdminCommentsPage from './page';

describe('AdminCommentsPage (/[lang]/admin/comments)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAdminComments.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
    mockGetAdminCommentFilterOptions.mockResolvedValue({
      publications: [],
      authors: [],
    });
  });

  it('renders in-shell 403 access-denied state when user lacks comments:delete_any', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'u1' },
      profile: { id: 'u1' },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ],
    });

    const element = await AdminCommentsPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({}),
    });

    render(element);

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Sen permisos para esta sección')).toBeTruthy();
    expect(mockGetAdminComments).not.toHaveBeenCalled();
  });

  it('parses searchParams and renders moderation table when user holds comments:delete_any', async () => {
    const pubId = '11111111-1111-4111-8111-111111111111';
    const authorId = '22222222-2222-4222-8222-222222222222';

    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'u2' },
      profile: { id: 'u2' },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });

    const element = await AdminCommentsPage({
      params: Promise.resolve({ lang: 'es' }),
      searchParams: Promise.resolve({
        q: 'filosofía',
        publication: pubId,
        author: authorId,
        page: '2',
      }),
    });

    render(element);

    expect(screen.getByText('Moderación de comentarios')).toBeTruthy();
    expect(mockGetAdminComments).toHaveBeenCalledWith({
      q: 'filosofía',
      publicationId: pubId,
      authorId,
      page: 2,
      pageSize: 25,
    });
  });
});
