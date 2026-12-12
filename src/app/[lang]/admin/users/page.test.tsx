import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS, USER_ROLES } from '@/lib/db/schema';
import { getDictionaryClient } from '@/dictionaries/client';

const mockGetAuthenticatedUser = vi.fn();
const mockGetAdminUsers = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
}));

vi.mock('@/lib/db/queries/adminUsers', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/queries/adminUsers')>(
    '@/lib/db/queries/adminUsers'
  );
  return {
    ...actual,
    getAdminUsers: (...args: unknown[]) => mockGetAdminUsers(...args),
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/gl/admin/users',
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));

import AdminUsersPage from './page';

describe('AdminUsersPage (/[lang]/admin/users)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders in-shell 403 AdminAccessDenied when caller lacks users:read without querying users', async () => {
    const glDict = getDictionaryClient('gl');
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      roles: [USER_ROLES.FOUNDER],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY],
    });

    const element = await AdminUsersPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({}),
    });

    render(element);

    expect(screen.getByRole('alert')).toHaveTextContent(glDict.admin.accessDenied.title);
    expect(mockGetAdminUsers).not.toHaveBeenCalled();
  });

  it('parses sanitized searchParams and fetches paginated users when caller holds users:read', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      roles: [USER_ROLES.ADMIN],
      permissions: [
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.USERS_READ,
        PERMISSIONS.USERS_ASSIGN_ROLE,
        PERMISSIONS.USERS_REVOKE_ROLE,
      ],
    });
    mockGetAdminUsers.mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 2,
      pageSize: 25,
      totalPages: 0,
    });

    const element = await AdminUsersPage({
      params: Promise.resolve({ lang: 'es' }),
      searchParams: Promise.resolve({
        q: 'ana',
        role: USER_ROLES.FOUNDER,
        subscribed: 'true',
        page: '2',
      }),
    });

    render(element);

    expect(mockGetAdminUsers).toHaveBeenCalledWith({
      search: 'ana',
      role: USER_ROLES.FOUNDER,
      newsletterSubscribed: true,
      page: 2,
      pageSize: 25,
    });
  });

  it('falls back safely when page, role, or subscribed params are invalid', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ],
    });
    mockGetAdminUsers.mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });

    const element = await AdminUsersPage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({
        role: 'invalid-role',
        subscribed: 'maybe',
        page: '-5',
      }),
    });

    render(element);

    expect(mockGetAdminUsers).toHaveBeenCalledWith({
      search: '',
      role: undefined,
      newsletterSubscribed: undefined,
      page: 1,
      pageSize: 25,
    });
  });
});
