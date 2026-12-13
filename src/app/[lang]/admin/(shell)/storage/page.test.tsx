import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PERMISSIONS } from '@/lib/db/schema';
import AdminStoragePage from './page';

const mockGetAuthenticatedUser = vi.fn();
const mockCreateClient = vi.fn();
const mockGetStorageStats = vi.fn();
const mockListStorageObjects = vi.fn();
const mockResolveStorageEntities = vi.fn();

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: () => mockGetAuthenticatedUser(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mockCreateClient(),
}));

vi.mock('@/lib/admin/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin/storage')>();
  return {
    ...actual,
    createSupabaseStorageAdminAdapter: () => ({
      provider: 'supabase',
      capabilities: { supportsSort: true, supportsSearch: true },
      getStorageStats: (...args: unknown[]) => mockGetStorageStats(...args),
      listStorageObjects: (...args: unknown[]) => mockListStorageObjects(...args),
    }),
    resolveStorageEntities: (...args: unknown[]) => mockResolveStorageEntities(...args),
  };
});

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/gl/admin/storage',
  useSearchParams: () => new URLSearchParams(),
}));

describe('AdminStoragePage (/[lang]/admin/storage)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateClient.mockResolvedValue({});
  });

  it('returns notFound() when caller lacks admin:access', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'u1' },
      permissions: [PERMISSIONS.STORAGE_READ],
    });

    await expect(
      AdminStoragePage({
        params: Promise.resolve({ lang: 'gl' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockGetStorageStats).not.toHaveBeenCalled();
  });

  it('renders in-shell 403 AdminAccessDenied when caller lacks storage:read', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'u1' },
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL],
    });

    const element = await AdminStoragePage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({}),
    });
    render(element);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/403/i)).toBeInTheDocument();
    expect(mockGetStorageStats).not.toHaveBeenCalled();
  });

  it('loads stats, cursor listing, and entities when caller holds storage:read and sanitizes invalid params', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({
      user: { id: 'u1' },
      permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.STORAGE_READ],
    });
    mockGetStorageStats.mockResolvedValue({
      totalCount: 2,
      totalBytes: 3072,
      categories: {
        users: { count: 1, bytes: 1024 },
        publications: { count: 1, bytes: 2048 },
        legacy: { count: 0, bytes: 0 },
      },
      fileTypes: {
        images: 2,
        other: 0,
      },
    });
    mockListStorageObjects.mockResolvedValue({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    mockResolveStorageEntities.mockResolvedValue([]);

    const element = await AdminStoragePage({
      params: Promise.resolve({ lang: 'gl' }),
      searchParams: Promise.resolve({
        prefix: 'invalid-prefix/',
        sort: 'unsupported-sort',
        cursor: 'bad-cursor',
      }),
    });
    render(element);

    // Invalid prefix & sort fall back safely, while cursor is passed opaquely to the adapter (ADR 0005)
    expect(mockListStorageObjects).toHaveBeenCalledWith(
      expect.objectContaining({
        prefix: undefined,
        sort: 'newest',
        cursor: 'bad-cursor',
        pageSize: 25,
      })
    );
    expect(screen.getByText('3.0 KB')).toBeInTheDocument();
  });
});
