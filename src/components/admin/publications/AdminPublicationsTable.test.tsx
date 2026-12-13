import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  PERMISSIONS,
  PUBLICATION_STATUSES,
  PUBLICATION_TYPES,
  NEWSLETTER_DISPATCH_STATUSES,
} from '@/lib/db/schema';
import {
  ADMIN_NEWSLETTER_FILTERS,
  type AdminPublicationRow,
} from '@/lib/db/queries/adminPublications';

const mockRouterRefresh = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockUpdateStatusAction = vi.fn();
const mockTogglePinAction = vi.fn();
const mockDeleteAction = vi.fn();
const mockReassignAuthorAction = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRouterRefresh,
    replace: vi.fn(),
    push: vi.fn(),
  }),
  usePathname: () => '/gl/admin/publications',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({
    success: mockToastSuccess,
    error: mockToastError,
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    clear: vi.fn(),
  }),
}));

vi.mock('@/actions/admin/publications', () => ({
  adminUpdatePublicationStatusAction: (...args: unknown[]) => mockUpdateStatusAction(...args),
  adminTogglePublicationPinAction: (...args: unknown[]) => mockTogglePinAction(...args),
  adminDeletePublicationAction: (...args: unknown[]) => mockDeleteAction(...args),
  adminReassignPublicationAuthorAction: (...args: unknown[]) => mockReassignAuthorAction(...args),
}));

import AdminPublicationsTable from './AdminPublicationsTable';

function makeRow(overrides: Partial<AdminPublicationRow> = {}): AdminPublicationRow {
  return {
    id: 'pub-1',
    slug: 'o-meu-ensaio',
    title: { gl: 'O meu ensaio', es: 'Mi ensayo' },
    status: PUBLICATION_STATUSES.DRAFT,
    type: PUBLICATION_TYPES.ESSAY,
    originalLanguage: 'gl',
    isPinned: false,
    createdAt: '2026-01-10T10:00:00Z',
    updatedAt: '2026-01-12T10:00:00Z',
    publishedAt: null,
    newsletterSentAt: null,
    author: {
      id: 'user-1',
      fullName: 'María Castro',
      slug: 'maria-castro',
    },
    newsletter: {
      status: ADMIN_NEWSLETTER_FILTERS.NOT_SENT,
      sentAt: null,
      attempts: 0,
      maxAttempts: 5,
      lastStatusCode: null,
      nextAttemptAt: null,
      dispatchStatus: null,
    },
    commentCount: 3,
    tagCount: 2,
    ...overrides,
  };
}

const ALL_ADMIN_PUB_PERMS = [
  PERMISSIONS.ADMIN_ACCESS,
  PERMISSIONS.PUBLICATIONS_READ_ALL,
  PERMISSIONS.PUBLICATIONS_PUBLISH,
  PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
  PERMISSIONS.PUBLICATIONS_PIN,
  PERMISSIONS.PUBLICATIONS_DELETE_ANY,
];

describe('AdminPublicationsTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders localized title with original_language fallback, slug, language mode badge, and newsletter popover details', () => {
    const rows: AdminPublicationRow[] = [
      makeRow({
        id: 'pub-bilingual',
        slug: 'bilingual-slug',
        title: { gl: 'Título Galego', es: 'Título Español' },
        newsletter: {
          status: ADMIN_NEWSLETTER_FILTERS.PENDING,
          sentAt: null,
          attempts: 2,
          maxAttempts: 5,
          lastStatusCode: 503,
          nextAttemptAt: '2026-01-15T12:00:00Z',
          dispatchStatus: NEWSLETTER_DISPATCH_STATUSES.PENDING,
        },
      }),
      makeRow({
        id: 'pub-mono',
        slug: 'mono-slug',
        title: { gl: 'Só en galego' },
        originalLanguage: 'gl',
      }),
    ];

    render(<AdminPublicationsTable lang="es" rows={rows} permissions={ALL_ADMIN_PUB_PERMS} />);

    expect(screen.getByText('Título Español')).toBeInTheDocument();
    expect(screen.getByText('bilingual-slug')).toBeInTheDocument();
    expect(screen.getByText('GL+ES')).toBeInTheDocument();

    // Monolingual GL publication falls back to GL title even in ES UI
    expect(screen.getByText('Só en galego')).toBeInTheDocument();
    expect(screen.getByText('GL')).toBeInTheDocument();

    // Click pending newsletter badge to open detail popover with attempts/5 and HTTP status code
    const newsletterBtn = screen.getByRole('button', { name: /Pendiente \/ Reintentando 2\/5/i });
    fireEvent.click(newsletterBtn);
    expect(screen.getByText('2/5')).toBeInTheDocument();
    expect(screen.getByText('503')).toBeInTheDocument();
  });

  it('opens newsletter warning modal before publishing when newsletter_sent_at is null and executes on confirm', async () => {
    mockUpdateStatusAction.mockResolvedValue({ success: true });
    const row = makeRow({
      id: 'pub-draft',
      status: PUBLICATION_STATUSES.DRAFT,
      newsletterSentAt: null,
    });

    render(<AdminPublicationsTable lang="gl" rows={[row]} permissions={ALL_ADMIN_PUB_PERMS} />);

    const select = screen.getByLabelText(/Cambiar estado de O meu ensaio/i);
    fireEvent.change(select, { target: { value: PUBLICATION_STATUSES.PUBLISHED } });

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Publicar e enviar newsletter\?/i)).toBeInTheDocument();
    expect(mockUpdateStatusAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Publicar e enviar/i }));

    await waitFor(() => {
      expect(mockUpdateStatusAction).toHaveBeenCalledWith(
        'pub-draft',
        PUBLICATION_STATUSES.PUBLISHED,
        'gl'
      );
    });
    expect(mockToastSuccess).toHaveBeenCalled();
    expect(mockRouterRefresh).toHaveBeenCalled();
  });

  it('opens unpublish warning modal when reverting a published publication to draft', async () => {
    mockUpdateStatusAction.mockResolvedValue({ success: true });
    const row = makeRow({
      id: 'pub-live',
      status: PUBLICATION_STATUSES.PUBLISHED,
      publishedAt: '2026-01-12T10:00:00Z',
      newsletterSentAt: '2026-01-12T10:05:00Z',
    });

    render(<AdminPublicationsTable lang="gl" rows={[row]} permissions={ALL_ADMIN_PUB_PERMS} />);

    const select = screen.getByLabelText(/Cambiar estado de O meu ensaio/i);
    fireEvent.change(select, { target: { value: PUBLICATION_STATUSES.DRAFT } });

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Despublicar esta publicación\?/i)).toBeInTheDocument();
    expect(screen.getByText(/published_at/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirmar despublicación/i }));

    await waitFor(() => {
      expect(mockUpdateStatusAction).toHaveBeenCalledWith(
        'pub-live',
        PUBLICATION_STATUSES.DRAFT,
        'gl'
      );
    });
  });

  it('toggles pin state inline via adminTogglePublicationPinAction', async () => {
    mockTogglePinAction.mockResolvedValue({ success: true });
    const row = makeRow({ id: 'pub-pin', isPinned: false });

    render(<AdminPublicationsTable lang="gl" rows={[row]} permissions={ALL_ADMIN_PUB_PERMS} />);

    const pinButton = screen.getByRole('button', { name: /Fixar publicación/i });
    fireEvent.click(pinButton);

    await waitFor(() => {
      expect(mockTogglePinAction).toHaveBeenCalledWith('pub-pin', true, 'gl');
    });
    expect(mockRouterRefresh).toHaveBeenCalled();
  });

  it('gates hard-delete behind typed-slug modal with live impact counts', async () => {
    mockDeleteAction.mockResolvedValue({ success: true });
    const row = makeRow({
      id: 'pub-del',
      slug: 'artigo-critico',
      status: PUBLICATION_STATUSES.PUBLISHED,
      commentCount: 7,
      tagCount: 4,
      newsletterSentAt: '2026-01-12T10:05:00Z',
      newsletter: {
        status: ADMIN_NEWSLETTER_FILTERS.SENT,
        sentAt: '2026-01-12T10:05:00Z',
        attempts: 1,
        maxAttempts: 5,
        lastStatusCode: 200,
        nextAttemptAt: null,
        dispatchStatus: NEWSLETTER_DISPATCH_STATUSES.COMPLETED,
      },
    });

    render(<AdminPublicationsTable lang="gl" rows={[row]} permissions={ALL_ADMIN_PUB_PERMS} />);

    fireEvent.click(screen.getByRole('button', { name: /Eliminar/i }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /Eliminar definitivamente/i });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByPlaceholderText('artigo-critico');
    fireEvent.change(input, { target: { value: 'artigo-critico' } });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockDeleteAction).toHaveBeenCalledWith('pub-del', 'gl');
    });
    expect(mockRouterRefresh).toHaveBeenCalled();
  });

  it('opens inline author picker on click when publications:update_any is held, lists eligible authors, and reassigns authorship', async () => {
    mockReassignAuthorAction.mockResolvedValue({ success: true });
    const row = makeRow({
      id: 'pub-reassign',
      slug: 'ensaio-reasignar',
      status: PUBLICATION_STATUSES.PUBLISHED,
      author: { id: 'user-1', fullName: 'María Castro', slug: 'maria-castro' },
    });
    const eligibleAuthors = [
      { id: 'user-1', fullName: 'María Castro' },
      { id: 'user-2', fullName: 'Xoán Pérez' },
      { id: 'user-3', fullName: 'Lucía Vázquez' },
    ];

    render(
      <AdminPublicationsTable
        lang="gl"
        rows={[row]}
        permissions={ALL_ADMIN_PUB_PERMS}
        eligibleAuthors={eligibleAuthors}
      />
    );

    // Edit link points to /[lang]/admin/publications/[slug]/edit alongside live preview link
    const editLink = screen.getByRole('link', { name: 'Editar' });
    expect(editLink).toHaveAttribute('href', '/gl/admin/publications/ensaio-reasignar/edit');
    const viewLiveLink = screen.getByRole('link', { name: 'Ver' });
    expect(viewLiveLink).toHaveAttribute('href', '/gl/articulo/ensaio-reasignar');

    // Click Author cell button to open inline picker
    const authorTrigger = screen.getByRole('button', {
      name: /Reasignar autoría de O meu ensaio/i,
    });
    fireEvent.click(authorTrigger);

    const select = screen.getByLabelText(/Seleccionar nova autoría para O meu ensaio/i);
    expect(select).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Xoán Pérez' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Lucía Vázquez' })).toBeInTheDocument();

    fireEvent.change(select, { target: { value: 'user-2' } });

    await waitFor(() => {
      expect(mockReassignAuthorAction).toHaveBeenCalledWith('pub-reassign', 'user-2', 'gl');
    });
    expect(mockToastSuccess).toHaveBeenCalled();
    expect(mockRouterRefresh).toHaveBeenCalled();
  });

  it('hides inline author picker trigger and Edit link when publications:update_any is missing', () => {
    const row = makeRow({
      id: 'pub-readonly',
      slug: 'solo-lectura',
      status: PUBLICATION_STATUSES.PUBLISHED,
    });

    render(
      <AdminPublicationsTable
        lang="gl"
        rows={[row]}
        permissions={[PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.PUBLICATIONS_READ_ALL]}
        eligibleAuthors={[{ id: 'user-2', fullName: 'Xoán Pérez' }]}
      />
    );

    expect(screen.getByText('María Castro')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Reasignar autoría/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Editar' })).not.toBeInTheDocument();
    // Live preview link still visible for published row
    expect(screen.getByRole('link', { name: 'Ver' })).toHaveAttribute(
      'href',
      '/gl/articulo/solo-lectura'
    );
  });
});
