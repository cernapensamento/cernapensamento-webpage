import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS, USER_ROLES, resolvePermissionsForRoles, type PermissionValue } from '@/lib/db/schema';
import { getDictionaryClient } from '@/dictionaries/client';

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

const mockGetAuthenticatedUser = vi.fn();

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: () => mockNotFound(),
  usePathname: () => '/gl/admin/publications',
}));

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: () => mockGetAuthenticatedUser(),
}));

import AdminLayout from './layout';
import AdminShellLayout from './(shell)/layout';
import AdminLandingPage from './(shell)/page';

describe('AdminLayout outer security boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects unauthenticated visitors to /[lang]/login', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: null,
      profile: null,
      roles: [],
      permissions: [],
    });

    await expect(
      AdminLayout({
        children: <div>child</div>,
        params: Promise.resolve({ lang: 'es' }),
      })
    ).rejects.toThrow('NEXT_REDIRECT:/es/login');

    expect(mockRedirect).toHaveBeenCalledWith('/es/login');
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'reader', roles: [USER_ROLES.READER], permissions: [] as PermissionValue[] },
    { label: 'founder', roles: [USER_ROLES.FOUNDER], permissions: resolvePermissionsForRoles([USER_ROLES.FOUNDER]) },
    { label: 'zero roles', roles: [], permissions: [] as PermissionValue[] },
  ])('returns notFound() (404) for authenticated $label lacking admin:access', async ({ roles, permissions }) => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'user-1' },
      profile: { id: 'user-1', roles, permissions },
      roles,
      permissions,
    });

    await expect(
      AdminLayout({
        children: <div>secret</div>,
        params: Promise.resolve({ lang: 'gl' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('allows users holding admin:access through the outer boundary and renders AdminShell with only permitted section tabs', async () => {
    const glDict = getDictionaryClient('gl');
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'ops-1' },
      profile: { id: 'ops-1' },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY, PERMISSIONS.STORAGE_READ],
    });

    const outerElement = await AdminLayout({
      children: <div data-testid="admin-outer-child">Outer</div>,
      params: Promise.resolve({ lang: 'gl' }),
    });
    const { unmount } = render(outerElement);
    expect(screen.getByTestId('admin-outer-child')).toBeInTheDocument();
    unmount();

    const shellElement = await AdminShellLayout({
      children: <div data-testid="admin-child">Content</div>,
      params: Promise.resolve({ lang: 'gl' }),
    });

    render(shellElement);

    expect(screen.getByTestId('admin-child')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: glDict.admin.sections.comments })).toHaveAttribute('href', '/gl/admin/comments');
    expect(screen.getByRole('link', { name: glDict.admin.sections.storage })).toHaveAttribute('href', '/gl/admin/storage');
    expect(screen.queryByRole('link', { name: glDict.admin.sections.publications })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: glDict.admin.sections.users })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: glDict.admin.sections.tags })).not.toBeInTheDocument();
  });
});

describe('AdminLandingPage (/[lang]/admin) 307 redirect priority & empty fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    {
      label: 'full admin -> publications',
      lang: 'gl',
      permissions: resolvePermissionsForRoles([USER_ROLES.ADMIN]),
      expected: '/gl/admin/publications',
    },
    {
      label: 'users + storage -> users',
      lang: 'es',
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ, PERMISSIONS.STORAGE_READ],
      expected: '/es/admin/users',
    },
    {
      label: 'tags:update + comments -> tags',
      lang: 'gl',
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_UPDATE, PERMISSIONS.COMMENTS_DELETE_ANY],
      expected: '/gl/admin/tags',
    },
    {
      label: 'comments + storage -> comments',
      lang: 'es',
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY, PERMISSIONS.STORAGE_READ],
      expected: '/es/admin/comments',
    },
    {
      label: 'storage only -> storage',
      lang: 'gl',
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.STORAGE_READ],
      expected: '/gl/admin/storage',
    },
  ])('redirects (307) in canonical order: $label', async ({ lang, permissions, expected }) => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'admin-1' },
      profile: { id: 'admin-1' },
      roles: [USER_ROLES.ADMIN],
      permissions,
    });

    await expect(
      AdminLandingPage({ params: Promise.resolve({ lang }) })
    ).rejects.toThrow(`NEXT_REDIRECT:${expected}`);

    expect(mockRedirect).toHaveBeenCalledWith(expected);
  });

  it('returns notFound() when caller lacks admin:access on AdminLandingPage', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'non-admin' },
      profile: { id: 'non-admin' },
      roles: [USER_ROLES.MEMBER],
      permissions: [PERMISSIONS.TAGS_CREATE],
    });

    await expect(
      AdminLandingPage({ params: Promise.resolve({ lang: 'gl' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('renders bilingual in-shell empty-sections state when user holds admin:access with zero section permissions', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'empty-admin' },
      profile: { id: 'empty-admin' },
      roles: [USER_ROLES.ADMIN],
      permissions: [PERMISSIONS.ADMIN_ACCESS],
    });

    const glDict = getDictionaryClient('gl');
    const glElement = await AdminLandingPage({ params: Promise.resolve({ lang: 'gl' }) });
    const { unmount } = render(glElement);
    expect(screen.getByText(glDict.admin.emptySections.title)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: glDict.admin.emptySections.backToProfile })).toHaveAttribute('href', '/gl/escritorio/perfil');
    unmount();

    const esDict = getDictionaryClient('es');
    const esElement = await AdminLandingPage({ params: Promise.resolve({ lang: 'es' }) });
    render(esElement);
    expect(screen.getByText(esDict.admin.emptySections.title)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: esDict.admin.emptySections.backToProfile })).toHaveAttribute('href', '/es/escritorio/perfil');
  });
});
