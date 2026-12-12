import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AdminTagRow } from '@/lib/db';

const {
  replaceMock,
  refreshMock,
  toastMock,
  createAdminTagActionMock,
  updateAdminTagActionMock,
  deleteAdminTagActionMock,
} = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  refreshMock: vi.fn(),
  toastMock: vi.fn(),
  createAdminTagActionMock: vi.fn(),
  updateAdminTagActionMock: vi.fn(),
  deleteAdminTagActionMock: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, refresh: refreshMock }),
  usePathname: () => '/gl/admin/tags',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({ success: toastMock, error: toastMock, warning: toastMock, info: toastMock }),
}));

vi.mock('@/actions/admin/tags', () => ({
  createAdminTagAction: createAdminTagActionMock,
  updateAdminTagAction: updateAdminTagActionMock,
  deleteAdminTagAction: deleteAdminTagActionMock,
}));

import AdminTagsTable from './AdminTagsTable';

const SAMPLE_TAGS: AdminTagRow[] = [
  {
    id: 'tag-1',
    slug: 'filosofia',
    nameGl: 'Filosofía',
    nameEs: 'Filosofía',
    usageCount: 7,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'tag-2',
    slug: 'historia-galega',
    nameGl: 'Historia Galega',
    nameEs: 'Historia Gallega',
    usageCount: 0,
    createdAt: '2026-01-02T00:00:00Z',
  },
];

describe('AdminTagsTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders columns, live usage counts, and creation row when canCreate is true', async () => {
    createAdminTagActionMock.mockResolvedValue({
      success: true,
      tag: {
        id: 'tag-3',
        slug: 'arte-moderna',
        nameGl: 'Arte Moderna',
        nameEs: 'Arte Moderno',
      },
    });

    const { container } = render(
      <AdminTagsTable
        lang="gl"
        tags={SAMPLE_TAGS}
        totalCount={2}
        page={1}
        totalPages={1}
        searchQuery=""
        canCreate={true}
        canUpdate={true}
        canDelete={true}
      />
    );

    expect(container.querySelector('.overflow-x-auto')).not.toBeNull();
    expect(screen.getByText('filosofia')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();

    // Missing es name blocks submission with inline error
    fireEvent.change(screen.getByLabelText(/Nome en galego da nova etiqueta/i), {
      target: { value: 'Arte Moderna' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Crear etiqueta/i }));
    expect(createAdminTagActionMock).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // Filling both gl + es and an unnormalized slug submits normalized kebab-case slug
    fireEvent.change(screen.getByLabelText(/Slug da nova etiqueta/i), {
      target: { value: 'Arte Moderna!' },
    });
    fireEvent.change(screen.getByLabelText(/Nome en español da nova etiqueta/i), {
      target: { value: 'Arte Moderno' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Crear etiqueta/i }));

    await waitFor(() => {
      expect(createAdminTagActionMock).toHaveBeenCalledWith({
        slug: 'arte-moderna',
        nameGl: 'Arte Moderna',
        nameEs: 'Arte Moderno',
        lang: 'gl',
      });
    });
    expect(refreshMock).toHaveBeenCalled();
  });

  it('supports inline cell editing and displays the archive URL impact note when editing slug', async () => {
    updateAdminTagActionMock.mockResolvedValue({
      success: true,
      tag: {
        id: 'tag-1',
        slug: 'filosofia-contemporanea',
        nameGl: 'Filosofía',
        nameEs: 'Filosofía',
      },
    });

    render(
      <AdminTagsTable
        lang="gl"
        tags={SAMPLE_TAGS}
        totalCount={2}
        page={1}
        totalPages={1}
        searchQuery=""
        canCreate={false}
        canUpdate={true}
        canDelete={false}
      />
    );

    // Creation row and delete buttons hidden when lacking permissions
    expect(screen.queryByRole('button', { name: /Crear etiqueta/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Eliminar/i })).not.toBeInTheDocument();

    // Click slug cell to edit inline
    fireEvent.click(screen.getByRole('button', { name: /Editar slug de filosofia/i }));

    // Inline note about /gl/articulos?tag=... appears
    expect(screen.getByText(/\/gl\/articulos\?tag=filosofia/i)).toBeInTheDocument();

    const input = screen.getByDisplayValue('filosofia');
    fireEvent.change(input, { target: { value: 'Filosofía Contemporánea' } });
    fireEvent.click(screen.getByRole('button', { name: /Gardar/i }));

    await waitFor(() => {
      expect(updateAdminTagActionMock).toHaveBeenCalledWith({
        tagId: 'tag-1',
        slug: 'filosofia-contemporanea',
        nameGl: 'Filosofía',
        nameEs: 'Filosofía',
        lang: 'gl',
      });
    });
    expect(refreshMock).toHaveBeenCalled();
  });

  it('opens contextual delete modal showing exact attached publication count and deletes on confirm', async () => {
    deleteAdminTagActionMock.mockResolvedValue({
      success: true,
      deletedTagId: 'tag-1',
      untaggedCount: 7,
    });

    render(
      <AdminTagsTable
        lang="gl"
        tags={SAMPLE_TAGS}
        totalCount={2}
        page={1}
        totalPages={1}
        searchQuery=""
        canCreate={false}
        canUpdate={false}
        canDelete={true}
      />
    );

    // Inline edit triggers are absent when canUpdate is false
    expect(screen.queryByRole('button', { name: /Editar slug/i })).not.toBeInTheDocument();

    const deleteButtons = screen.getAllByRole('button', { name: /^Eliminar$/i });
    fireEvent.click(deleteButtons[0]);

    // Modal shows attached count 7 and tag slug
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('7');
    expect(dialog).toHaveTextContent('filosofia');

    fireEvent.click(screen.getByRole('button', { name: /Eliminar etiqueta/i }));

    await waitFor(() => {
      expect(deleteAdminTagActionMock).toHaveBeenCalledWith({
        tagId: 'tag-1',
        lang: 'gl',
      });
    });
    expect(refreshMock).toHaveBeenCalled();
  });

  it('renders out-of-range empty state with link back to page 1', () => {
    render(
      <AdminTagsTable
        lang="es"
        tags={[]}
        totalCount={12}
        page={5}
        totalPages={1}
        searchQuery=""
        canCreate={false}
        canUpdate={false}
        canDelete={false}
      />
    );

    expect(screen.getByText(/fuera del rango/i)).toBeInTheDocument();
    const backLink = screen.getByRole('link', { name: /Volver a la página 1/i });
    expect(backLink).toHaveAttribute('href', '/es/admin/tags');
  });
});
