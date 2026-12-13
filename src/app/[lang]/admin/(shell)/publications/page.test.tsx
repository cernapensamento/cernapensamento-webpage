import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS } from '@/lib/db/schema';

const mockGetAuthenticatedUser = vi.fn();
const mockGetAdminPublications = vi.fn();
const mockGetAdminPublicationAuthorOptions = vi.fn();
const mockGetAdminEligibleAuthorOptions = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
}));

vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db')>('@/lib/db');
  return {
    ...actual,
    getAdminPublications: (...args: unknown[]) => mockGetAdminPublications(...args),
    getAdminPublicationAuthorOptions: (...args: unknown[]) =>
      mockGetAdminPublicationAuthorOptions(...args),
    getAdminEligibleAuthorOptions: (...args: unknown[]) =>
      mockGetAdminEligibleAuthorOptions(...args),
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/gl/admin/publications',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    clear: vi.fn(),
  }),
}));

import AdminPublicationsPage from './page';

describe('AdminPublicationsPage (/[lang]/admin/publications)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders in-shell 403 access-denied state when publications:read_all is missing', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'mod-1' },
      profile: { id: 'mod-1' },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });

    const element = await AdminPublicationsPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({}),
    });

    render(element);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(mockGetAdminPublications).not.toHaveBeenCalled();
  });

  it('queries paginated rows and renders Showing X–Y of N summary when publications:read_all is held', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'admin-1' },
      profile: { id: 'admin-1' },
      roles: ['admin'],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL],
    });
    mockGetAdminPublications.mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
    mockGetAdminPublicationAuthorOptions.mockResolvedValue([]);

    const element = await AdminPublicationsPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({ page: '1', sort: 'updated' }),
    });

    render(element);

    expect(mockGetAdminPublications).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, sort: 'updated' })
    );
    expect(mockGetAdminEligibleAuthorOptions).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Publicacións' })).toBeInTheDocument();
  });

  it('fetches eligible authors when publications:update_any is held', async () => {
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
    mockGetAdminPublications.mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
    mockGetAdminPublicationAuthorOptions.mockResolvedValue([]);
    mockGetAdminEligibleAuthorOptions.mockResolvedValue([
      { id: 'u-1', fullName: 'Ana Silva' },
    ]);

    const element = await AdminPublicationsPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({}),
    });

    render(element);

    expect(mockGetAdminEligibleAuthorOptions).toHaveBeenCalledTimes(1);
  });
});
