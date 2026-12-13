import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDictionaryClient } from '@/dictionaries/client';
import { ADMIN_SECTIONS } from '@/lib/admin/navigation';
import {
  AdminShell,
  AdminAccessDenied,
  AdminEmptySectionsState,
  AdminConfirmModal,
  AdminSearchBar,
} from './index';

const mockReplace = vi.fn();
let mockPathname = '/gl/admin/users';
let mockSearchParams = new URLSearchParams('page=3&cursor=tok-1&status=draft');

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => mockSearchParams,
}));

describe('AdminShell, AdminAccessDenied & AdminEmptySectionsState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname = '/gl/admin/users';
  });

  it('renders only permitted tabs in canonical order and marks the active tab with aria-current="page"', () => {
    const glDict = getDictionaryClient('gl');
    render(
      <AdminShell
        lang="gl"
        permittedSections={[ADMIN_SECTIONS.USERS, ADMIN_SECTIONS.STORAGE]}
      >
        <p>Table Body</p>
      </AdminShell>
    );

    const usersTab = screen.getByRole('link', { name: glDict.admin.sections.users });
    const storageTab = screen.getByRole('link', { name: glDict.admin.sections.storage });

    expect(usersTab).toHaveAttribute('href', '/gl/admin/users');
    expect(usersTab).toHaveAttribute('aria-current', 'page');
    expect(storageTab).toHaveAttribute('href', '/gl/admin/storage');
    expect(storageTab).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('link', { name: glDict.admin.sections.publications })).not.toBeInTheDocument();
  });

  it('renders in-shell 403 access-denied state and zero-section empty state in both locales', () => {
    const esDict = getDictionaryClient('es');
    const { unmount } = render(<AdminAccessDenied lang="es" />);
    expect(screen.getByRole('alert')).toHaveTextContent(esDict.admin.accessDenied.title);
    expect(screen.getByRole('link', { name: esDict.admin.accessDenied.backToAdmin })).toHaveAttribute('href', '/es/admin');
    unmount();

    const glDict = getDictionaryClient('gl');
    render(<AdminEmptySectionsState lang="gl" />);
    expect(screen.getByText(glDict.admin.emptySections.title)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: glDict.admin.emptySections.backToProfile })).toHaveAttribute('href', '/gl/escritorio/perfil');
  });
});

describe('AdminConfirmModal tiered confirmation flows', () => {
  it('enforces typed phrase match and displays live impact summary for high-impact deletions', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <AdminConfirmModal
        open
        lang="gl"
        eyebrow="Acción destrutiva"
        title="Eliminar usuario"
        variant="danger"
        impactItems={[
          { label: 'Comentarios', value: 4 },
          { label: 'Roles', value: 'reader' },
        ]}
        confirmPhrase="usuario@cerna.org"
        confirmLabel="Eliminar definitivamente"
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByText('Comentarios')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: 'Eliminar definitivamente' });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByRole('textbox');
    await user.type(input, 'wrong@cerna.org');
    expect(confirmBtn).toBeDisabled();

    await user.clear(input);
    await user.type(input, 'usuario@cerna.org');
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('renders standard contextual confirmation dialog without typed input', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <AdminConfirmModal
        open
        lang="es"
        title="Eliminar etiqueta"
        description="Se desvinculará de 3 publicaciones."
        confirmLabel="Eliminar"
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Eliminar' });
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('renders blocked-operation state with no confirm button when blockedReason is provided', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const glDict = getDictionaryClient('gl');

    render(
      <AdminConfirmModal
        open
        lang="gl"
        title="Eliminar usuario"
        blockedReason="O usuario ten 2 publicacións asociadas."
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('O usuario ten 2 publicacións asociadas.');
    expect(screen.queryByRole('button', { name: glDict.admin.modal.confirm })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: glDict.admin.modal.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('resets typed confirmation value when closed externally or when confirmPhrase changes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onConfirm = vi.fn();

    const { rerender } = render(
      <AdminConfirmModal
        open
        lang="gl"
        title="Eliminar usuario"
        confirmPhrase="usuario@cerna.org"
        confirmLabel="Eliminar"
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    const input = screen.getByRole('textbox');
    await user.type(input, 'usuario@cerna.org');
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeEnabled();

    // Parent closes modal externally (e.g., after onConfirm resolves)
    rerender(
      <AdminConfirmModal
        open={false}
        lang="gl"
        title="Eliminar usuario"
        confirmPhrase="usuario@cerna.org"
        confirmLabel="Eliminar"
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    // Reopening with the same phrase must start empty & disabled
    rerender(
      <AdminConfirmModal
        open
        lang="gl"
        title="Eliminar usuario"
        confirmPhrase="usuario@cerna.org"
        confirmLabel="Eliminar"
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeDisabled();

    // Typing and switching confirmPhrase while open must also reset
    await user.type(screen.getByRole('textbox'), 'usuario@cerna.org');
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeEnabled();

    rerender(
      <AdminConfirmModal
        open
        lang="gl"
        title="Eliminar usuario"
        confirmPhrase="outro@cerna.org"
        confirmLabel="Eliminar"
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeDisabled();
  });

  it('moves initial focus into the dialog, traps Tab focus, and restores focus on close', async () => {
    const user = userEvent.setup();

    function ModalHost() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Abrir modal
          </button>
          <AdminConfirmModal
            open={open}
            lang="gl"
            title="Confirmar acción"
            confirmLabel="Confirmar"
            onClose={() => setOpen(false)}
            onConfirm={() => setOpen(false)}
          />
        </div>
      );
    }

    render(<ModalHost />);
    const trigger = screen.getByRole('button', { name: 'Abrir modal' });
    trigger.focus();
    await user.click(trigger);

    const cancelBtn = screen.getByRole('button', { name: getDictionaryClient('gl').admin.modal.cancel });
    const confirmBtn = screen.getByRole('button', { name: 'Confirmar' });
    expect(document.activeElement).toBe(cancelBtn);

    await user.tab();
    expect(document.activeElement).toBe(confirmBtn);

    await user.tab();
    expect(document.activeElement).toBe(cancelBtn);

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(confirmBtn);

    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(trigger);
  });
});

describe('AdminSearchBar debounced search & pagination reset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockPathname = '/gl/admin/publications';
    mockSearchParams = new URLSearchParams('page=3&cursor=tok-1&status=draft');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces ~300ms and calls router.replace resetting page and clearing cursor', () => {
    const glDict = getDictionaryClient('gl');
    render(<AdminSearchBar lang="gl" />);
    const input = screen.getByRole('searchbox', { name: glDict.admin.search.placeholder });

    fireEvent.change(input, { target: { value: 'ensaio' } });
    expect(mockReplace).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(mockReplace).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(
      '/gl/admin/publications?status=draft&q=ensaio',
      { scroll: false }
    );
  });

  it('submits immediately on form Enter without waiting for debounce', () => {
    render(<AdminSearchBar lang="gl" />);
    const input = screen.getByRole('searchbox');

    fireEvent.change(input, { target: { value: 'poesía' } });
    fireEvent.submit(input.closest('form')!);

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(
      '/gl/admin/publications?status=draft&q=poes%C3%ADa',
      { scroll: false }
    );
  });

  it('preserves searchParams updated during the debounce window (no stale closure)', () => {
    const glDict = getDictionaryClient('gl');
    const { rerender } = render(<AdminSearchBar lang="gl" />);
    const input = screen.getByRole('searchbox', { name: glDict.admin.search.placeholder });

    fireEvent.change(input, { target: { value: 'cerna' } });

    mockSearchParams = new URLSearchParams('status=published');
    rerender(<AdminSearchBar lang="gl" />);

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith('/gl/admin/publications?status=published&q=cerna', {
      scroll: false,
    });
  });
});
