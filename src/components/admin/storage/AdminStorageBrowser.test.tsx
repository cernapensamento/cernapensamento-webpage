import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { getDictionaryClient } from '@/dictionaries/client';
import AdminStorageBrowser from './AdminStorageBrowser';
import type {
  StorageAdapterCapabilities,
  StorageObjectWithEntity,
  StorageStats,
} from '@/lib/admin/storage';

const mockReplace = vi.fn();
let mockPathname = '/gl/admin/storage';
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => mockPathname,
  useSearchParams: () => mockSearchParams,
}));

const SAMPLE_STATS: StorageStats = {
  totalCount: 42,
  totalBytes: 15 * 1024 * 1024,
  categories: {
    users: { count: 10, bytes: 2 * 1024 * 1024 },
    publications: { count: 30, bytes: 12 * 1024 * 1024 },
    legacy: { count: 2, bytes: 1024 * 1024 },
  },
  fileTypes: {
    images: 38,
    other: 4,
  },
};

const SAMPLE_ITEMS: StorageObjectWithEntity[] = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    path: 'users/11111111-1111-4111-8111-111111111111/avatar-123.webp',
    filename: 'avatar-123.webp',
    category: 'user_avatar',
    sizeBytes: 24576,
    mimeType: 'image/webp',
    createdAt: '2026-12-10T12:00:00.000Z',
    publicUrl: 'https://example.supabase.co/storage/v1/object/public/media/users/11111111-1111-4111-8111-111111111111/avatar-123.webp',
    entityRef: { kind: 'user', id: '11111111-1111-4111-8111-111111111111' },
    resolvedEntity: {
      kind: 'user',
      id: '11111111-1111-4111-8111-111111111111',
      status: 'found',
      label: 'Rosalía de Castro',
      slug: 'rosalia',
    },
  },
  {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    path: 'publications/22222222-2222-4222-8222-222222222222/cover-456.webp',
    filename: 'cover-456.webp',
    category: 'publication_cover',
    sizeBytes: 102400,
    mimeType: 'image/webp',
    createdAt: '2026-12-09T12:00:00.000Z',
    publicUrl: 'https://example.supabase.co/storage/v1/object/public/media/publications/22222222-2222-4222-8222-222222222222/cover-456.webp',
    entityRef: { kind: 'publication', id: '22222222-2222-4222-8222-222222222222' },
    resolvedEntity: {
      kind: 'publication',
      id: '22222222-2222-4222-8222-222222222222',
      status: 'missing',
    },
  },
];

describe('AdminStorageBrowser', () => {
  beforeEach(() => {
    mockReplace.mockReset();
    mockPathname = '/gl/admin/storage';
    mockSearchParams = new URLSearchParams();
  });

  it('renders summary metrics, entity links, missing entity badge, and ZERO eager <img> tags on initial load', () => {
    const capabilities: StorageAdapterCapabilities = {
      supportsSort: true,
      supportsSearch: true,
    };

    const { container } = render(
      <AdminStorageBrowser
        lang="gl"
        stats={SAMPLE_STATS}
        items={SAMPLE_ITEMS}
        capabilities={capabilities}
        activePrefix={undefined}
        activeSort="newest"
        currentCursor={null}
        nextCursor="opaque-cursor-2"
        hasMore={true}
      />
    );

    // Zero eager <img> elements rendered on initial load (zero-egress-by-default)
    expect(container.querySelectorAll('img')).toHaveLength(0);

    // Summary stats: total elements, storage used / capacity, and file-type ring chart
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('15.0 MB')).toBeInTheDocument();
    expect(screen.getByText(/10\.00 GB/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Tipos de ficheiro/i })).toBeInTheDocument();
    expect(screen.getByText('38 (90%)')).toBeInTheDocument();
    expect(screen.getByText('4 (10%)')).toBeInTheDocument();
    expect(screen.queryByText(/Só lectura/i)).not.toBeInTheDocument();

    // Resolved entity link and Missing entity badge
    const authorLink = screen.getByRole('link', { name: 'Rosalía de Castro' });
    expect(authorLink).toHaveAttribute('href', '/gl/autor/rosalia');
    expect(screen.getByText('Entidade ausente')).toBeInTheDocument();

    // Open links point directly to publicUrl in new tab
    const openLinks = screen.getAllByRole('link', { name: /Abrir/i });
    expect(openLinks[0]).toHaveAttribute('href', SAMPLE_ITEMS[0].publicUrl);
    expect(openLinks[0]).toHaveAttribute('target', '_blank');
    expect(openLinks[0]).toHaveAttribute('rel', 'noopener noreferrer');

    // Cursor pagination Next link shown when hasMore
    const nextLink = screen.getByRole('link', { name: /Seguinte/i });
    expect(nextLink).toHaveAttribute('href', '/gl/admin/storage?cursor=opaque-cursor-2');
  });

  it('loads the <img> only on demand when Preview is clicked and removes it when modal closes', () => {
    const { container } = render(
      <AdminStorageBrowser
        lang="gl"
        stats={SAMPLE_STATS}
        items={SAMPLE_ITEMS}
        capabilities={{ supportsSort: true, supportsSearch: true }}
        activePrefix={undefined}
        activeSort="newest"
        currentCursor={null}
        nextCursor={null}
        hasMore={false}
      />
    );

    expect(container.querySelectorAll('img')).toHaveLength(0);

    const previewButtons = screen.getAllByRole('button', { name: /Previsualizar/i });
    fireEvent.click(previewButtons[0]);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toHaveAttribute('src', SAMPLE_ITEMS[0].publicUrl);

    const closeButtons = screen.getAllByRole('button', { name: /Pechar/i });
    fireEvent.click(closeButtons[0]);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('automatically hides sort and search controls when adapter capabilities are false (R2 readiness)', () => {
    mockPathname = '/es/admin/storage';
    render(
      <AdminStorageBrowser
        lang="es"
        stats={SAMPLE_STATS}
        items={SAMPLE_ITEMS}
        capabilities={{ supportsSort: false, supportsSearch: false }}
        activePrefix={undefined}
        activeSort={undefined}
        currentCursor="cursor-page-2"
        nextCursor={null}
        hasMore={false}
      />
    );

    // Search input and Sort select must not render
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Ordenar por/i)).not.toBeInTheDocument();

    // Prefix filter remains visible and exposes only canonical users/ and publications/ prefixes
    const prefixSelect = screen.getByLabelText(/Prefijo/i) as HTMLSelectElement;
    expect(prefixSelect).toBeInTheDocument();
    const prefixValues = Array.from(prefixSelect.options).map((o) => o.value);
    expect(prefixValues).toEqual(['', 'users/', 'publications/']);

    // Back to start link renders when cursor is active
    const backLink = screen.getByRole('link', { name: /Volver al inicio/i });
    expect(backLink).toHaveAttribute('href', '/es/admin/storage');
  });

  it('hides Preview button for non-image files and omits Missing Entity badge for unknown status', () => {
    const nonImageItem = {
      ...SAMPLE_ITEMS[0],
      id: 'obj-pdf-1',
      path: 'publications/22222222-2222-4222-8222-222222222222/doc.pdf',
      filename: 'doc.pdf',
      mimeType: 'application/pdf',
      resolvedEntity: {
        kind: 'publication' as const,
        id: '22222222-2222-4222-8222-222222222222',
        status: 'unknown' as const,
      },
    };

    render(
      <AdminStorageBrowser
        lang="gl"
        stats={SAMPLE_STATS}
        items={[nonImageItem]}
        capabilities={{ supportsSort: true, supportsSearch: true }}
        activePrefix={undefined}
        activeSort="newest"
        currentCursor={null}
        nextCursor={null}
        hasMore={false}
      />
    );

    const glDict = getDictionaryClient('gl');
    expect(screen.queryByRole('button', { name: glDict.admin.storage.actions.preview })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: glDict.admin.storage.actions.open })).toBeInTheDocument();
    expect(screen.queryByText(glDict.admin.storage.missingEntity)).not.toBeInTheDocument();
  });
});
