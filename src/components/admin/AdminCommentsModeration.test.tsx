import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AdminCommentRow, AdminCommentFilterOptions } from '@/lib/db/queries/comments';

const mockRouterReplace = vi.fn();
const mockRouterRefresh = vi.fn();
const mockSearchParams = new URLSearchParams('page=3');
const mockToastSuccess = vi.fn();
const mockDeleteAdminCommentAction = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: mockRouterReplace,
    refresh: mockRouterRefresh,
  }),
  usePathname: () => '/gl/admin/comments',
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({ success: mockToastSuccess }),
}));

vi.mock('@/actions/admin/comments', () => ({
  deleteAdminCommentAction: (...args: unknown[]) => mockDeleteAdminCommentAction(...args),
}));

import AdminCommentsModeration from './AdminCommentsModeration';

const LONG_COMMENT =
  'Este é un comentario moi longo que supera o límite habitual de vista previa para comprobar que ao premer sobre a cela se desprega o texto completo sen ningunha opción de edición de comentarios alleos e mantendo o formato íntegro.';

const SAMPLE_COMMENTS: AdminCommentRow[] = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    publication_id: '11111111-1111-4111-8111-111111111111',
    author_id: '22222222-2222-4222-8222-222222222222',
    content: LONG_COMMENT,
    updated_at: '2026-12-10T14:30:00.000Z',
    author: {
      id: '22222222-2222-4222-8222-222222222222',
      full_name: 'Ana Silva',
      slug: 'ana-silva',
    },
    publication: {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'ensaio-filosofico',
      title: { gl: 'Ensaio filosófico', es: 'Ensayo filosófico' },
      status: 'draft',
      original_language: 'gl',
    },
  },
];

const SAMPLE_OPTIONS: AdminCommentFilterOptions = {
  publications: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'ensaio-filosofico',
      title: { gl: 'Ensaio filosófico', es: 'Ensayo filosófico' },
      original_language: 'gl',
      status: 'draft',
    },
  ],
  authors: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      full_name: 'Ana Silva',
      slug: 'ana-silva',
    },
  ],
};

describe('AdminCommentsModeration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDeleteAdminCommentAction.mockResolvedValue({ success: true });
  });

  it('renders cross-publication table, expands full comment text on click, and provides no comment edit UI', () => {
    render(
      <AdminCommentsModeration
        lang="gl"
        comments={SAMPLE_COMMENTS}
        total={1}
        page={1}
        totalPages={1}
        filterOptions={SAMPLE_OPTIONS}
      />
    );

    expect(screen.getByRole('link', { name: 'Ana Silva' }).getAttribute('href')).toBe(
      '/gl/autor/ana-silva'
    );
    expect(screen.getByRole('link', { name: 'Ensaio filosófico' }).getAttribute('href')).toBe(
      '/gl/articulo/ensaio-filosofico'
    );
    expect(screen.getByText('Borrador')).toBeTruthy();

    // No edit button or textarea for editing other users' comments
    expect(screen.queryByRole('button', { name: /editar/i })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /comentario/i })).toBeNull();

    // Initially truncated; clicking expands full text in place
    const expandButton = screen.getByRole('button', { name: /ver comentario completo/i });
    expect(expandButton.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(LONG_COMMENT)).toBeNull();

    fireEvent.click(expandButton);

    expect(expandButton.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(LONG_COMMENT)).toBeTruthy();

    // Clicking again collapses it
    fireEvent.click(expandButton);
    expect(expandButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens contextual delete confirmation modal with author name and snippet, then deletes on confirm', async () => {
    render(
      <AdminCommentsModeration
        lang="gl"
        comments={SAMPLE_COMMENTS}
        total={1}
        page={1}
        totalPages={1}
        filterOptions={SAMPLE_OPTIONS}
      />
    );

    const deleteButton = screen.getByRole('button', { name: 'Eliminar' });
    fireEvent.click(deleteButton);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    // Displays author name and snippet inside modal impact summary
    expect(dialog.textContent).toContain('Ana Silva');
    expect(dialog.textContent).toContain('Este é un comentario moi longo');

    const confirmButton = screen.getByRole('button', { name: 'Eliminar comentario' });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(mockDeleteAdminCommentAction).toHaveBeenCalledWith({
        commentId: '33333333-3333-4333-8333-333333333333',
        publicationSlug: 'ensaio-filosofico',
        lang: 'gl',
      });
    });

    expect(mockToastSuccess).toHaveBeenCalledWith('Comentario eliminado correctamente.');
    expect(mockRouterRefresh).toHaveBeenCalled();
  });

  it('resets page to 1 when publication or author filters change', () => {
    render(
      <AdminCommentsModeration
        lang="gl"
        comments={SAMPLE_COMMENTS}
        total={1}
        page={3}
        totalPages={3}
        filterOptions={SAMPLE_OPTIONS}
      />
    );

    const pubSelect = screen.getByLabelText('Publicación');
    fireEvent.change(pubSelect, {
      target: { value: '11111111-1111-4111-8111-111111111111' },
    });

    expect(mockRouterReplace).toHaveBeenCalledWith(
      '/gl/admin/comments?publication=11111111-1111-4111-8111-111111111111',
      { scroll: false }
    );

    const authorSelect = screen.getByLabelText('Autor');
    fireEvent.change(authorSelect, {
      target: { value: '22222222-2222-4222-8222-222222222222' },
    });

    expect(mockRouterReplace).toHaveBeenCalledWith(
      '/gl/admin/comments?author=22222222-2222-4222-8222-222222222222',
      { scroll: false }
    );
  });

  it('renders out-of-range empty state with Back to page 1 link when page exceeds totalPages', () => {
    render(
      <AdminCommentsModeration
        lang="gl"
        comments={[]}
        total={10}
        page={5}
        totalPages={1}
        filterOptions={SAMPLE_OPTIONS}
      />
    );

    expect(screen.getByText('Esta páxina está fóra do rango dispoñible.')).toBeTruthy();
    const backLink = screen.getByRole('link', { name: 'Volver á páxina 1' });
    expect(backLink.getAttribute('href')).toBe('/gl/admin/comments');
  });

  it('renders comment body outside the expand button and surfaces error when delete action throws', async () => {
    mockDeleteAdminCommentAction.mockRejectedValueOnce(new Error('Network failure'));

    render(
      <AdminCommentsModeration
        lang="gl"
        comments={SAMPLE_COMMENTS}
        total={1}
        page={1}
        totalPages={1}
        filterOptions={SAMPLE_OPTIONS}
      />
    );

    const previewParagraph = screen.getByText(/Este é un comentario moi longo/);
    expect(previewParagraph.closest('button')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar comentario' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Non se puido eliminar o comentario.'
      );
    });
  });
});
