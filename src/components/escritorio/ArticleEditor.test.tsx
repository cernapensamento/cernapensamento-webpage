import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ArticleEditor from './ArticleEditor';
import { parseDraft, serializeDraft } from './articleEditorUtils';
import * as storage from '@/lib/storage';
import * as articlesActions from '@/actions/articles';
import {
  PERMISSIONS,
  USER_ROLES,
  resolvePermissionsForRoles,
} from '@/lib/db/schema';

vi.mock('@/actions/articles', () => ({
  saveArticleAction: vi.fn(),
}));

const mockGetUser = vi.fn().mockResolvedValue({ data: { user: { id: 'usr-test' } } });

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: mockGetUser,
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null }),
        }),
      }),
    }),
  }),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastWarning = vi.fn();
const mockConfirm = vi.fn().mockResolvedValue(true);
const mockPrompt = vi.fn().mockResolvedValue('test');

vi.mock('@/components/ui/FeedbackProvider', () => ({
  useToast: () => ({
    success: mockToastSuccess,
    error: mockToastError,
    warning: mockToastWarning,
  }),
  useConfirm: () => mockConfirm,
  usePrompt: () => mockPrompt,
}));

describe('ArticleEditor Save Flow and Storage Garbage Collection', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let removeStorageImagesSpy: any;
  let mockStorage: Record<string, string> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
    mockPrompt.mockResolvedValue('test');
    removeStorageImagesSpy = vi.spyOn(storage, 'removeStorageImages').mockResolvedValue();
    mockStorage = {};

    const localStorageMock = {
      getItem: vi.fn((key: string) => mockStorage[key] || null),
      setItem: vi.fn((key: string, val: string) => {
        mockStorage[key] = val;
      }),
      removeItem: vi.fn((key: string) => {
        delete mockStorage[key];
      }),
      clear: vi.fn(() => {
        mockStorage = {};
      }),
    };

    Object.defineProperty(window, 'localStorage', {
      value: localStorageMock,
      writable: true,
    });
    global.localStorage = localStorageMock as unknown as Storage;
    global.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    global.URL.revokeObjectURL = vi.fn();
  });

  it('does NOT delete images or clear draft if onSave fails (returns false)', async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    const draftKey = 'cerna_draft_art-1';
    window.localStorage.setItem(draftKey, JSON.stringify({ tituloGl: 'Borrador pendente' }));

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-1',
          title: { gl: 'Título', es: 'Título' },
          content: {
            gl: '<p><img src="https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/inline/u1/old-inline.webp" /></p>',
            es: '',
          },
          cover_image_url: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/old-cover.webp',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Click "Borrador" button to trigger handleSubmit('draft')
    const draftButton = screen.getByRole('button', { name: /borrador/i });
    fireEvent.click(draftButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });

    // Failed save: removeStorageImages must NOT be called
    expect(removeStorageImagesSpy).not.toHaveBeenCalled();
    // Draft must NOT be cleared
    expect(window.localStorage.getItem(draftKey)).not.toBeNull();
  });

  it('does NOT delete images or clear draft if onSave throws an error', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('Network error'));
    const draftKey = 'cerna_draft_art-2';
    window.localStorage.setItem(draftKey, JSON.stringify({ tituloGl: 'Borrador 2' }));

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-2',
          title: { gl: 'Título', es: 'Título' },
          cover_image_url: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/old-cover.webp',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const draftButton = screen.getByRole('button', { name: /borrador/i });
    fireEvent.click(draftButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });

    expect(removeStorageImagesSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(draftKey)).not.toBeNull();
  });

  it('calls removeStorageImages and clears draft only AFTER onSave succeeds when cover is changed', async () => {
    let saveCompleted = false;
    const onSave = vi.fn().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      saveCompleted = true;
      return true;
    });

    vi.spyOn(storage, 'uploadStorageImage').mockResolvedValue({
      publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/new-cover.webp',
      path: 'publications/covers/u1/new-cover.webp',
      width: 1200,
      height: 800,
    });

    removeStorageImagesSpy.mockImplementation(async () => {
      // At the moment removeStorageImages is called, onSave must already have completed!
      expect(saveCompleted).toBe(true);
    });

    const draftKey = 'cerna_draft_art-3';
    window.localStorage.setItem(draftKey, JSON.stringify({ tituloGl: 'Borrador 3' }));

    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-3',
          title: { gl: 'Título', es: 'Título' },
          cover_image_url: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/old-cover.webp',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Simulate uploading a new cover image
    const [coverFileInput] = container.querySelectorAll('input[type="file"]');
    const newFile = new File(['fake-image'], 'new-cover.png', { type: 'image/png' });
    fireEvent.change(coverFileInput, { target: { files: [newFile] } });

    // Wait for the new cover image upload to complete
    await waitFor(() => {
      expect(storage.uploadStorageImage).toHaveBeenCalled();
    });

    const draftButton = screen.getByRole('button', { name: /borrador/i });
    fireEvent.click(draftButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(removeStorageImagesSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.arrayContaining(['publications/covers/u1/old-cover.webp'])
      );
    });

    expect(window.localStorage.getItem(draftKey)).toBeNull();
  });

  it('deletes intermediate unused cover uploads and previous cover when replaced multiple times', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage')
      .mockResolvedValueOnce({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/intermediate-cover.webp',
        path: 'publications/covers/u1/intermediate-cover.webp',
        width: 1200,
        height: 800,
      })
      .mockResolvedValueOnce({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/final-cover.webp',
        path: 'publications/covers/u1/final-cover.webp',
        width: 1200,
        height: 800,
      });

    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-4',
          title: { gl: 'Título', es: 'Título' },
          cover_image_url: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/initial-cover.webp',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const [coverFileInput] = container.querySelectorAll('input[type="file"]');

    // First cover change (intermediate)
    fireEvent.change(coverFileInput, { target: { files: [new File(['img1'], 'img1.png', { type: 'image/png' })] } });
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));

    // Second cover change (final)
    fireEvent.change(coverFileInput, { target: { files: [new File(['img2'], 'img2.png', { type: 'image/png' })] } });
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(2));

    const draftButton = screen.getByRole('button', { name: /borrador/i });
    fireEvent.click(draftButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });

    await waitFor(() => {
      // Both initial cover AND intermediate cover should be deleted, but NOT final cover
      expect(removeStorageImagesSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.arrayContaining([
          'publications/covers/u1/initial-cover.webp',
          'publications/covers/u1/intermediate-cover.webp',
        ])
      );
      const calledPaths = removeStorageImagesSpy.mock.calls[0][1];
      expect(calledPaths).not.toContain('publications/covers/u1/final-cover.webp');
    });
  });

  it('toggles declarative showIndex for live writing preview, publication preview modal, and save payload', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-toc-1',
          title: { gl: 'Ensaio con Índice', es: 'Ensayo con Índice' },
          content: {
            gl: '<h1>Primeira Parte</h1><p>Texto inicial.</p><h2>Subparte</h2><p>Máis texto.</p>',
            es: '<h1>Primera Parte</h1><p>Texto inicial.</p>',
          },
          show_index: false,
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const tocButton = screen.getByRole('button', { name: /táboa de contidos/i });
    expect(tocButton).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('switch', { name: /índice automático/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /índice do artigo/i })).not.toBeInTheDocument();

    // Turn index on via top toolbar and confirm live writing preview appears above the editor body
    fireEvent.click(tocButton);
    expect(tocButton).toHaveAttribute('aria-pressed', 'true');
    const liveNav = await screen.findByRole('navigation', { name: /índice do artigo/i });
    expect(liveNav).toHaveTextContent('Primeira Parte');
    expect(liveNav).toHaveTextContent('Subparte');

    // Open preview modal and confirm coupled index also appears in modal preview
    const previewButton = screen.getByRole('button', { name: /vista previa/i });
    fireEvent.click(previewButton);
    const navLandmarks = await screen.findAllByRole('navigation', { name: /índice do artigo/i });
    expect(navLandmarks.length).toBeGreaterThanOrEqual(2);

    // Close preview modal and save draft
    fireEvent.click(screen.getByRole('button', { name: /volver ao editor/i }));
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          show_index: true,
        }),
        'draft'
      );
    });
    const savedPayload = onSave.mock.calls[0][0];
    expect(savedPayload.content?.gl).not.toContain('data-type="article-index"');
  });

  it('infers showIndex=true and strips legacy embedded <nav data-type="article-index"> on load and save', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-legacy-1',
          title: { gl: 'Artigo Legado', es: 'Artículo Legado' },
          content: {
            gl: '<nav data-type="article-index"><div>Old</div></nav><h1>Sección Legada</h1><p>Contido.</p>',
            es: '',
          },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const tocButton = screen.getByRole('button', { name: /táboa de contidos/i });
    expect(tocButton).toHaveAttribute('aria-pressed', 'true');
    const liveNav = await screen.findByRole('navigation', { name: /índice do artigo/i });
    expect(liveNav).toHaveTextContent('Sección Legada');

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const savedPayload = onSave.mock.calls[0][0];
    expect(savedPayload.show_index).toBe(true);
    expect(savedPayload.content?.gl).not.toContain('data-type="article-index"');
  });

  it('switches locale tabs dynamically and saves updated localized titles', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-i18n-1',
          title: { gl: 'Título Galego', es: 'Título Español' },
          content: { gl: '<p>Contido</p>', es: '<p>Contenido</p>' },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const esTab = screen.getByRole('button', { name: /^castellano$/i });
    fireEvent.click(esTab);

    const titleInput = screen.getByDisplayValue('Título Español');
    fireEvent.change(titleInput, { target: { value: 'Título Actualizado ES' } });

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: { gl: 'Título Galego', es: 'Título Actualizado ES' },
        }),
        'draft'
      );
    });
  });

  it('parses both canonical and legacy localStorage drafts cleanly', () => {
    const legacyParsed = parseDraft(JSON.stringify({ tituloGl: 'Borrador legado', tipo: 'essay' }));
    expect(legacyParsed?.titles).toEqual({ gl: 'Borrador legado' });
    expect(legacyParsed?.type).toBe('essay');

    const serialized = serializeDraft({
      title: { gl: 'Novo', es: 'Nuevo' },
      subtitle: { gl: 'Sub', es: 'Sub ES' },
      content: { gl: '<p>A</p>', es: '<p>B</p>' },
      cover_image_url: '',
      tags: ['etica'],
      type: 'article',
      original_language: 'gl',
      show_index: true,
    });
    const canonicalParsed = parseDraft(serialized);
    expect(canonicalParsed?.titles).toEqual({ gl: 'Novo', es: 'Nuevo' });
    expect(canonicalParsed?.tags).toEqual(['etica']);
    expect(canonicalParsed?.showIndex).toBe(true);
  });

  it('passes publicationId to uploadStorageImage for cover and inline uploads on an existing publication', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage')
      .mockResolvedValueOnce({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-existing-42/cover-123.webp',
        path: 'publications/pub-existing-42/cover-123.webp',
        width: 1200,
        height: 800,
      })
      .mockResolvedValueOnce({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-existing-42/inline/fig-123.webp',
        path: 'publications/pub-existing-42/inline/fig-123.webp',
        width: 800,
        height: 600,
      });

    const { container } = render(
      <ArticleEditor
        mode="edit"
        permissions={resolvePermissionsForRoles([USER_ROLES.ADMIN])}
        initialData={{
          id: 'pub-existing-42',
          title: { gl: 'Artigo doutra autora', es: 'Artículo de otra autora' },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const [coverFileInput, inlineFileInput] = container.querySelectorAll('input[type="file"]');

    fireEvent.change(coverFileInput, {
      target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: storage.STORAGE_CATEGORIES.PUBLICATION_COVER,
          publicationId: 'pub-existing-42',
        })
      );
    });

    fireEvent.change(inlineFileInput, {
      target: { files: [new File(['inline'], 'figure.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: storage.STORAGE_CATEGORIES.PUBLICATION_INLINE,
          publicationId: 'pub-existing-42',
          originalFilename: 'figure.png',
        })
      );
    });

    expect(articlesActions.saveArticleAction).not.toHaveBeenCalled();
  });

  it('lazily creates a draft via saveArticleAction, updates URL with replaceState, and reuses publicationId on subsequent uploads', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const onDraftCreated = vi.fn();
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

    vi.mocked(articlesActions.saveArticleAction).mockResolvedValue({
      success: true,
      id: 'pub-lazy-99',
      slug: 'sen-titulo-99',
    });

    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage')
      .mockResolvedValueOnce({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-lazy-99/cover-1.webp',
        path: 'publications/pub-lazy-99/cover-1.webp',
        width: 1200,
        height: 800,
      })
      .mockResolvedValueOnce({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-lazy-99/inline/chart-1.webp',
        path: 'publications/pub-lazy-99/inline/chart-1.webp',
        width: 800,
        height: 600,
      });

    const { container } = render(
      <ArticleEditor
        mode="create"
        onSave={onSave}
        onDraftCreated={onDraftCreated}
        isPublishing={false}
      />
    );

    const [coverFileInput, inlineFileInput] = container.querySelectorAll('input[type="file"]');

    // First upload: cover triggers lazy draft creation
    fireEvent.change(coverFileInput, {
      target: { files: [new File(['cover'], 'cover.jpg', { type: 'image/jpeg' })] },
    });

    await waitFor(() => {
      expect(articlesActions.saveArticleAction).toHaveBeenCalledTimes(1);
      expect(articlesActions.saveArticleAction).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'draft',
          lang: 'gl',
        })
      );
      expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/gl/escritorio/editar/sen-titulo-99');
      expect(onDraftCreated).toHaveBeenCalledWith({ id: 'pub-lazy-99', slug: 'sen-titulo-99' });
      expect(uploadSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: storage.STORAGE_CATEGORIES.PUBLICATION_COVER,
          publicationId: 'pub-lazy-99',
        })
      );
    });

    // Second upload: inline reuses bound publicationId without calling saveArticleAction again
    fireEvent.change(inlineFileInput, {
      target: { files: [new File(['inline'], 'chart.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: storage.STORAGE_CATEGORIES.PUBLICATION_INLINE,
          publicationId: 'pub-lazy-99',
          originalFilename: 'chart.png',
        })
      );
    });
    expect(articlesActions.saveArticleAction).toHaveBeenCalledTimes(1);

    replaceStateSpy.mockRestore();
  });

  it('surfaces error toast and aborts upload without calling uploadStorageImage when lazy draft creation fails (e.g. Guest Author quota)', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage');

    vi.mocked(articlesActions.saveArticleAction).mockResolvedValue({
      success: false,
      error: 'Alcanzaches o límite anual de publicacións para autores convidados.',
    });

    const { container } = render(
      <ArticleEditor
        mode="create"
        permissions={resolvePermissionsForRoles([USER_ROLES.GUEST])}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const [coverFileInput] = container.querySelectorAll('input[type="file"]');
    fireEvent.change(coverFileInput, {
      target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(articlesActions.saveArticleAction).toHaveBeenCalledTimes(1);
      expect(mockToastError).toHaveBeenCalledWith(
        'Alcanzaches o límite anual de publicacións para autores convidados.'
      );
    });

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).not.toHaveBeenCalled();

    replaceStateSpy.mockRestore();
  });

  it('cleans up superseded cover and removed inline image after save succeeds for a monolingual publication', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    vi.spyOn(storage, 'uploadStorageImage').mockResolvedValue({
      publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-mono-1/cover-new.webp',
      path: 'publications/pub-mono-1/cover-new.webp',
      width: 1200,
      height: 800,
    });

    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'pub-mono-1',
          title: { gl: 'Ensaio Monolingüe', es: '' },
          content: {
            gl: '<p>Texto</p><p><img src="https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-mono-1/inline/removed-fig.webp" /></p>',
            es: '',
          },
          cover_image_url: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-mono-1/cover-old.webp',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Clear content to remove the inline image, then upload a new cover
    fireEvent.click(screen.getByRole('button', { name: /limpar/i }));
    await waitFor(() => {
      expect(screen.queryByDisplayValue('Ensaio Monolingüe')).not.toBeInTheDocument();
    });

    const [coverFileInput] = container.querySelectorAll('input[type="file"]');
    fireEvent.change(coverFileInput, {
      target: { files: [new File(['new-cover'], 'new-cover.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(storage.uploadStorageImage).toHaveBeenCalledWith(
        expect.objectContaining({ publicationId: 'pub-mono-1' })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
      expect(removeStorageImagesSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.arrayContaining([
          'publications/pub-mono-1/cover-old.webp',
          'publications/pub-mono-1/inline/removed-fig.webp',
        ])
      );
    });
  });

  it('migrates cached draft from _new key to entity key when lazy publicationId is created, and cleans old key only when setItem succeeds', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

    vi.mocked(articlesActions.saveArticleAction).mockResolvedValue({
      success: true,
      id: 'pub-migrated-1',
      slug: 'borrador-previo-1',
    });

    vi.spyOn(storage, 'uploadStorageImage').mockResolvedValue({
      publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-migrated-1/cover.webp',
      path: 'publications/pub-migrated-1/cover.webp',
      width: 1200,
      height: 800,
    });

    const { container } = render(
      <ArticleEditor
        mode="create"
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Wait for fetchProfile() to resolve currentUserId ('usr-test') so draftKey becomes cerna_draft_usr-test_new
    await new Promise((resolve) => setTimeout(resolve, 20));

    const cachedPayload = serializeDraft({
      title: { gl: 'Borrador Previo', es: '' },
      subtitle: { gl: '', es: '' },
      content: { gl: '<p>Contido en caché</p>', es: '' },
      cover_image_url: '',
      tags: [],
      type: 'article',
      original_language: 'gl',
      show_index: false,
    });
    window.localStorage.setItem('cerna_draft_usr-test_new', cachedPayload);

    const [coverFileInput] = container.querySelectorAll('input[type="file"]');
    fireEvent.change(coverFileInput, {
      target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(window.localStorage.getItem('cerna_draft_pub-migrated-1')).toBe(cachedPayload);
    });
    expect(window.localStorage.getItem('cerna_draft_usr-test_new')).toBeNull();

    // Verify old key is preserved if setItem throws during migration
    const { container: container2 } = render(
      <ArticleEditor
        mode="create"
        onSave={onSave}
        isPublishing={false}
      />
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    window.localStorage.setItem('cerna_draft_usr-test_new', cachedPayload);
    const origSetItem = window.localStorage.setItem;
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, val: string) => {
      if (key === 'cerna_draft_pub-migrated-2') {
        throw new Error('QuotaExceededError');
      }
      return origSetItem(key, val);
    });

    vi.mocked(articlesActions.saveArticleAction).mockResolvedValueOnce({
      success: true,
      id: 'pub-migrated-2',
      slug: 'borrador-previo-2',
    });

    const [coverFileInput2] = container2.querySelectorAll('input[type="file"]');
    fireEvent.change(coverFileInput2, {
      target: { files: [new File(['cover2'], 'cover2.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(articlesActions.saveArticleAction).toHaveBeenCalledTimes(2);
    });
    expect(window.localStorage.getItem('cerna_draft_usr-test_new')).toBe(cachedPayload);
    expect(window.localStorage.getItem('cerna_draft_pub-migrated-2')).toBeNull();

    replaceStateSpy.mockRestore();
  });

  it('clears both _new draftKey and cerna_draft_<id> after a base64-triggered lazy save succeeds', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

    vi.mocked(articlesActions.saveArticleAction).mockResolvedValue({
      success: true,
      id: 'pub-b64-1',
      slug: 'con-base64-1',
    });

    vi.spyOn(storage, 'uploadStorageImage').mockResolvedValue({
      publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-b64-1/inline/pasted.webp',
      path: 'publications/pub-b64-1/inline/pasted.webp',
      width: 400,
      height: 300,
    });

    render(
      <ArticleEditor
        mode="create"
        initialData={{
          title: { gl: 'Con Base64', es: '' },
          content: { gl: '<p><img src="data:image/png;base64,AAAA" /></p>', es: '' },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    window.localStorage.setItem('cerna_draft_usr-test_new', JSON.stringify({ title: { gl: 'Con Base64' } }));
    window.localStorage.setItem('cerna_draft_pub-b64-1', JSON.stringify({ title: { gl: 'Stale entity cache' } }));

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'pub-b64-1' }),
        'draft'
      );
    });

    expect(window.localStorage.getItem('cerna_draft_usr-test_new')).toBeNull();
    expect(window.localStorage.getItem('cerna_draft_pub-b64-1')).toBeNull();

    replaceStateSpy.mockRestore();
  });

  it('plain-text save awaits an in-flight lazy draft creation and passes the resolved publicationId to onSave', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

    let resolveLazyDraft!: (val: { success: boolean; id: string; slug: string }) => void;
    const lazyDraftDeferred = new Promise<{ success: boolean; id: string; slug: string }>((resolve) => {
      resolveLazyDraft = resolve;
    });

    vi.mocked(articlesActions.saveArticleAction).mockReturnValueOnce(lazyDraftDeferred);

    vi.spyOn(storage, 'uploadStorageImage').mockResolvedValue({
      publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-inflight-7/inline/pasted.webp',
      path: 'publications/pub-inflight-7/inline/pasted.webp',
      width: 400,
      height: 300,
    });

    render(
      <ArticleEditor
        mode="create"
        initialData={{
          title: { gl: 'Concorrente', es: '' },
          content: { gl: '<p><img src="data:image/png;base64,BBBB" /></p>', es: '' },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    window.localStorage.setItem('cerna_draft_usr-test_new', JSON.stringify({ title: { gl: 'Concorrente' } }));

    // Trigger first save (with base64) so lazyDraftPromiseRef.current is in flight
    const draftButton = screen.getByRole('button', { name: /borrador/i });
    fireEvent.click(draftButton);

    await waitFor(() => {
      expect(articlesActions.saveArticleAction).toHaveBeenCalledTimes(1);
    });

    // Clear content to plain text and trigger a second plain-text save while lazy draft is still pending
    fireEvent.click(screen.getByRole('button', { name: /limpar/i }));
    await waitFor(() => {
      expect(screen.queryByDisplayValue('Concorrente')).not.toBeInTheDocument();
    });

    fireEvent.click(draftButton);
    // Neither save can complete until the in-flight lazy draft resolves
    expect(onSave).not.toHaveBeenCalled();

    resolveLazyDraft({
      success: true,
      id: 'pub-inflight-7',
      slug: 'concorrente-7',
    });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(2);
    });

    expect(articlesActions.saveArticleAction).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'pub-inflight-7' }),
      'draft'
    );
    expect(onSave).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'pub-inflight-7' }),
      'draft'
    );
    expect(window.localStorage.getItem('cerna_draft_usr-test_new')).toBeNull();
    expect(window.localStorage.getItem('cerna_draft_pub-inflight-7')).toBeNull();

    replaceStateSpy.mockRestore();
  });

  it('defaults to Bilingual mode for new publications with AI Translate and Original Language visible', () => {
    render(
      <ArticleEditor
        mode="create"
        permissions={[PERMISSIONS.AI_TRANSLATE]}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const modeSwitch = screen.getByRole('switch', { name: /modo de idioma/i });
    expect(modeSwitch).toHaveAttribute('aria-checked', 'false');
    expect(modeSwitch).toHaveTextContent(/bilingüe/i);
    expect(screen.getByRole('button', { name: /traducir a/i })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /idioma orixinal/i })).toBeInTheDocument();
  });

  it('initializes an existing Spanish-only Monolingual Publication directly in Monolingual mode on Spanish', async () => {
    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-mono-es',
          title: { es: 'Ensayo solo en español' },
          content: { es: '<p>Cuerpo exclusivamente en español.</p>' },
          original_language: 'es',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const modeSwitch = screen.getByRole('switch', { name: /modo de idioma/i });
    expect(modeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(modeSwitch).toHaveTextContent(/monolingüe/i);

    // Spanish title and body loaded directly (not empty Galician tab)
    expect(screen.getByDisplayValue('Ensayo solo en español')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Cuerpo exclusivamente en español.')).toBeInTheDocument();
    });

    // Only the active Spanish tab is shown in Monolingual mode (Galician tab hidden)
    expect(screen.getByRole('button', { name: /^castellano$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^galego$/i })).not.toBeInTheDocument();

    // AI Translate button is hidden; single-language selector is shown with 'es' selected
    expect(screen.queryByRole('button', { name: /traducir a/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /idioma orixinal/i })).not.toBeInTheDocument();
    const singleLangSelect = screen.getByRole('combobox', { name: /idioma da publicación/i });
    expect(singleLangSelect).toHaveValue('es');
  });

  it('shows only the selected language tab and updates both active language and original_language via the monolingual selector', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="create"
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Toggle to Monolingual mode -> only Galego tab visible
    fireEvent.click(screen.getByRole('switch', { name: /modo de idioma/i }));
    expect(screen.getByRole('button', { name: /^galego$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^castellano$/i })).not.toBeInTheDocument();

    // Switch single language to Spanish via the monolingual selector
    const singleLangSelect = screen.getByRole('combobox', { name: /idioma da publicación/i });
    fireEvent.change(singleLangSelect, { target: { value: 'es' } });

    // Now only Castellano tab is visible
    expect(screen.getByRole('button', { name: /^castellano$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^galego$/i })).not.toBeInTheDocument();

    const titleInput = screen.getByPlaceholderText(/el título de tu investigación/i);
    fireEvent.change(titleInput, { target: { value: 'Título Monolingüe ES' } });

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          language_mode: 'monolingual',
          original_language: 'es',
          title: { es: 'Título Monolingüe ES' },
        }),
        'draft'
      );
    });
  });

  it('preserves inactive language unsaved edits in memory and draft serialization across Bilingual -> Monolingual -> Bilingual toggles', () => {
    render(
      <ArticleEditor
        mode="create"
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    // Edit Galician title
    fireEvent.change(screen.getByPlaceholderText(/o título da túa investigación/i), {
      target: { value: 'Título GL sen gardar' },
    });

    // Switch to Spanish and edit Spanish title
    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    fireEvent.change(screen.getByPlaceholderText(/el título de tu investigación/i), {
      target: { value: 'Título ES sen gardar' },
    });

    // Switch back to Galician, toggle to Monolingual, then back to Bilingual
    fireEvent.click(screen.getByRole('button', { name: /^galego$/i }));
    const modeSwitch = screen.getByRole('switch', { name: /modo de idioma/i });
    fireEvent.click(modeSwitch); // -> Monolingual
    expect(modeSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(modeSwitch); // -> Bilingual
    expect(modeSwitch).toHaveAttribute('aria-checked', 'false');

    // Switch to Spanish tab and verify unsaved Spanish title is still intact
    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    expect(screen.getByDisplayValue('Título ES sen gardar')).toBeInTheDocument();

    // Draft serialization preserves language_mode
    const serialized = serializeDraft({
      title: { gl: 'GL', es: 'ES' },
      subtitle: { gl: '', es: '' },
      content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
      cover_image_url: '',
      tags: [],
      type: 'article',
      original_language: 'gl',
      language_mode: 'monolingual',
      show_index: false,
    });
    const parsed = parseDraft(serialized);
    expect(parsed?.languageMode).toBe('monolingual');
    expect(parsed?.titles).toEqual({ gl: 'GL', es: 'ES' });
  });

  it('allows upgrading an existing Monolingual Publication to Bilingual and saving both languages', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        permissions={[PERMISSIONS.AI_TRANSLATE]}
        initialData={{
          id: 'art-upgrade-1',
          title: { gl: 'Título Galego Orixinal' },
          content: { gl: '<p>Contido en galego.</p>' },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const modeSwitch = screen.getByRole('switch', { name: /modo de idioma/i });
    expect(modeSwitch).toHaveAttribute('aria-checked', 'true');

    // Flip to Bilingual
    fireEvent.click(modeSwitch);
    expect(modeSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('button', { name: /traducir a/i })).toBeInTheDocument();

    // Author Spanish title
    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    fireEvent.change(screen.getByPlaceholderText(/el título de tu investigación/i), {
      target: { value: 'Título Español Añadido' },
    });

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          language_mode: 'bilingual',
          title: { gl: 'Título Galego Orixinal', es: 'Título Español Añadido' },
        }),
        'draft'
      );
    });
  });

  it('restores and saves a Spanish monolingual local draft over the initial Galician locale', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    window.localStorage.setItem('cerna_draft_restore-es', JSON.stringify({
      title: { es: 'Título del borrador' },
      content: { es: '<p>Cuerpo del borrador</p>' },
      original_language: 'es',
      language_mode: 'monolingual',
    }));

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'restore-es',
          title: { gl: 'Título orixinal', es: 'Título guardado' },
          content: { gl: '<p>Corpo orixinal</p>', es: '<p>Cuerpo guardado</p>' },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    await screen.findByText('Cuerpo del borrador');
    expect(await screen.findByRole('combobox', { name: 'Idioma da publicación' })).toHaveValue('es');
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          original_language: 'es',
          title: { es: 'Título del borrador' },
          content: { es: '<p>Cuerpo del borrador</p>' },
        }),
        'draft'
      );
    });
  });

  it('saves the original tab body if the locale changes during the auth lookup', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'auth-wait',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>Corpo galego</p>', es: '<p>Cuerpo español</p>' },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    await screen.findByText('Corpo galego');
    let resolveAuth!: (result: { data: { user: { id: string } } }) => void;
    mockGetUser.mockReturnValueOnce(new Promise((resolve) => { resolveAuth = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    await screen.findByText('Cuerpo español');
    resolveAuth({ data: { user: { id: 'usr-test' } } });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          content: { gl: '<p>Corpo galego</p>', es: '<p>Cuerpo español</p>' },
        }),
        'draft'
      );
    });
  });

  it('prompts for confirmation before downgrading a saved bilingual publication to monolingual and cleans up dropped-language inline images once confirmed', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-downgrade-1',
          cover_image_url: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/cover.webp',
          title: { gl: 'Título Galego', es: 'Título Español' },
          content: {
            gl: '<p>Contido GL <img src="https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/inline/u1/shared.webp" /></p>',
            es: '<p>Contenido ES <img src="https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/inline/u1/shared.webp" /><img src="https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/inline/u1/es-only.webp" /><img src="https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/covers/u1/cover.webp" /></p>',
          },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Toggle to Monolingual (keeping Galician, dropping Spanish)
    fireEvent.click(screen.getByRole('switch', { name: /modo de idioma/i }));

    // First attempt: user cancels downgrade confirmation
    mockConfirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(mockConfirm).toHaveBeenCalledTimes(1);
    });
    expect(onSave).not.toHaveBeenCalled();

    // Second attempt: user confirms downgrade
    mockConfirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          language_mode: 'monolingual',
          original_language: 'gl',
          title: { gl: 'Título Galego' },
        }),
        'draft'
      );
    });

    const savedPayload = onSave.mock.calls[0][0];
    expect(savedPayload.title).not.toHaveProperty('es');
    expect(savedPayload.content).not.toHaveProperty('es');

    await waitFor(() => {
      expect(removeStorageImagesSpy).toHaveBeenCalledWith(
        expect.anything(),
        ['publications/inline/u1/es-only.webp']
      );
    });
  });

  it('validates required title and meaningful body for the chosen mode before publishing or submitting for review', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    // Member submitting incomplete Bilingual publication (missing Spanish)
    const { unmount } = render(
      <ArticleEditor
        mode="edit"
        permissions={resolvePermissionsForRoles([USER_ROLES.MEMBER])}
        initialData={{
          id: 'art-val-bi',
          title: { gl: 'Título Galego', es: '' },
          content: { gl: '<p>Contido en galego.</p>', es: '<p></p>' },
          original_language: 'gl',
          language_mode: 'bilingual',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /enviar para aprobación/i }));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(expect.stringMatching(/bilingüe/i));
    });
    expect(onSave).not.toHaveBeenCalled();
    unmount();

    // Founder publishing incomplete Monolingual publication (empty body)
    mockToastError.mockClear();
    render(
      <ArticleEditor
        mode="edit"
        permissions={resolvePermissionsForRoles([USER_ROLES.FOUNDER])}
        initialData={{
          id: 'art-val-mono',
          title: { es: 'Solo título' },
          content: { es: '<p></p>' },
          original_language: 'es',
          language_mode: 'monolingual',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^publicar$/i }));
    expect(mockToastError).toHaveBeenCalledWith(expect.stringMatching(/castellano/i));
    expect(screen.queryByText(/¿publicar cambios\?/i)).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('displays exact target language summary in PublishConfirmModal for Galician-only, Spanish-only, and Bilingual modes', () => {
    // 1. Bilingual
    const { unmount: unmountBi } = render(
      <ArticleEditor
        mode="edit"
        permissions={resolvePermissionsForRoles([USER_ROLES.FOUNDER])}
        initialData={{
          id: 'art-pub-bi',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>Contido GL</p>', es: '<p>Contenido ES</p>' },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^publicar$/i }));
    expect(screen.getByText(/galego e castelán/i)).toBeInTheDocument();
    unmountBi();

    // 2. Monolingual Galician
    const { unmount: unmountGl } = render(
      <ArticleEditor
        mode="edit"
        permissions={resolvePermissionsForRoles([USER_ROLES.FOUNDER])}
        initialData={{
          id: 'art-pub-gl',
          title: { gl: 'Título GL' },
          content: { gl: '<p>Contido GL</p>' },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^publicar$/i }));
    expect(screen.getByText(/idiomas a publicar/i).parentElement).toHaveTextContent(/só en galego/i);
    unmountGl();

    // 3. Monolingual Spanish
    render(
      <ArticleEditor
        mode="edit"
        permissions={resolvePermissionsForRoles([USER_ROLES.FOUNDER])}
        initialData={{
          id: 'art-pub-es',
          title: { es: 'Título ES' },
          content: { es: '<p>Contenido ES</p>' },
          original_language: 'es',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^publicar$/i }));
    expect(screen.getByText(/idiomas a publicar/i).parentElement).toHaveTextContent(/só en castellano/i);
  });

  it('forwards explicit permissions to EditorToolbar and fails closed when permissions is []', () => {
    const { rerender } = render(
      <ArticleEditor
        mode="create"
        permissions={[PERMISSIONS.PUBLICATIONS_PUBLISH]}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    expect(screen.getByRole('button', { name: /^publicar$/i })).toBeInTheDocument();

    rerender(
      <ArticleEditor
        mode="create"
        permissions={[]}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    expect(screen.queryByRole('button', { name: /^publicar$/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enviar para aprobación/i })).toBeInTheDocument();
  });

  it('gates AI translate button on ai:translate permission and fails closed when omitted or empty', () => {
    const { rerender } = render(
      <ArticleEditor
        mode="create"
        permissions={[PERMISSIONS.AI_TRANSLATE]}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    expect(screen.getByRole('button', { name: /traducir a/i })).toBeInTheDocument();

    rerender(
      <ArticleEditor
        mode="create"
        permissions={[]}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    expect(screen.queryByRole('button', { name: /traducir a/i })).not.toBeInTheDocument();

    rerender(
      <ArticleEditor
        mode="create"
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    expect(screen.queryByRole('button', { name: /traducir a/i })).not.toBeInTheDocument();
  });
});

describe('ArticleEditor Hyperlink Authoring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the link dialog from toolbar, normalizes bare domains, and saves the link in article HTML', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-1',
          title: { gl: 'Artigo con ligazón' },
          content: { gl: '<p>Texto inicial</p>' },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const linkBtn = screen.getByRole('button', { name: 'Ligazón' });
    fireEvent.click(linkBtn);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();

    const urlInput = screen.getByLabelText('Enderezo URL');
    fireEvent.change(urlInput, { target: { value: 'rae.es' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const draftButton = screen.getByRole('button', { name: /borrador/i });
    fireEvent.click(draftButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });

    const savedPayload = onSave.mock.calls[0][0];
    expect(savedPayload.content.gl).toContain('href="https://rae.es"');
  });

  it('rejects unsafe schemes and blank values with clear validation feedback', async () => {
    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-2',
          title: { gl: 'Validación URL' },
          content: { gl: '<p>Parágrafo</p>' },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ligazón' }));

    // Empty submission
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/introduce un enderezo url/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Unsafe scheme
    const urlInput = screen.getByLabelText('Enderezo URL');
    fireEvent.change(urlInput, { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/url válida/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Escape closes dialog
    fireEvent.keyDown(urlInput, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('traps Tab and Shift+Tab keyboard focus inside EditorLinkDialog without escaping to underlying editor controls', async () => {
    const user = userEvent.setup();

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-focus-trap',
          title: { gl: 'Foco diálogo' },
          content: { gl: '<p>Parágrafo</p>' },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ligazón' }));

    const dialog = screen.getByRole('dialog');
    const urlInput = screen.getByLabelText('Enderezo URL');
    expect(document.activeElement).toBe(urlInput);

    // Forward Tab cycle: input -> Cancel -> Apply -> Close (wrap) -> input
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }

    // Backward Shift+Tab cycle: stays strictly contained within dialog
    for (let i = 0; i < 6; i += 1) {
      await user.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }

    // Escape still closes the dialog
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('opens via Ctrl+K on an existing link, pre-fills its URL, edits it, and removes it', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-3',
          title: { gl: 'Editar ligazón' },
          content: { gl: '<p>Visita <a href="https://example.org">este sitio</a> agora.</p>' },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const proseMirror = await waitFor(() => {
      const el = container.querySelector('.ProseMirror') as HTMLElement | null;
      expect(el).not.toBeNull();
      expect(el?.querySelector('a')).not.toBeNull();
      return el!;
    });

    // Focus editor and place selection inside the existing link text node
    proseMirror.focus();
    const anchor = proseMirror.querySelector('a')!;
    const range = document.createRange();
    range.setStart(anchor.firstChild!, 1);
    range.setEnd(anchor.firstChild!, 4);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(anchor);
    fireEvent(document, new Event('selectionchange'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ligazón' })).toHaveAttribute('aria-pressed', 'true');
    });

    // Open with Ctrl+K
    fireEvent.keyDown(proseMirror, { key: 'k', ctrlKey: true });

    const urlInput = await screen.findByLabelText('Enderezo URL');
    expect(urlInput).toHaveValue('https://example.org');

    // Update URL
    fireEvent.change(urlInput, { target: { value: '/gl/artigos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    await waitFor(() => {
      expect(proseMirror.querySelector('a')).toHaveAttribute('href', '/gl/artigos');
    });

    // Reopen and remove link
    fireEvent.keyDown(proseMirror, { key: 'k', metaKey: true });
    const removeBtn = await screen.findByRole('button', { name: 'Eliminar ligazón' });
    fireEvent.click(removeBtn);

    await waitFor(() => {
      expect(proseMirror.querySelector('a')).toBeNull();
    });
    expect(proseMirror.textContent).toContain('este sitio');
  });

  it('preserves hyperlinks inside inline figure captions', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-4',
          title: { gl: 'Figura con ligazón' },
          content: {
            gl: '<figure class="image-figure"><img src="https://example.org/photo.webp" /><figcaption>Fonte: <a href="https://arquivo.org/1">Arquivo</a></figcaption></figure>',
          },
          original_language: 'gl',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    const figcaptionLink = await waitFor(() => {
      const link = container.querySelector('.ProseMirror figcaption a');
      expect(link).not.toBeNull();
      return link!;
    });

    expect(figcaptionLink).toHaveAttribute('href', 'https://arquivo.org/1');
    expect(figcaptionLink.textContent).toBe('Arquivo');
  });

  it('turns selected text into a hyperlink when pasting a valid URL', async () => {
    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-5',
          title: { gl: 'Pegar URL' },
          content: { gl: '<p>Consultar fonte oficial agora.</p>' },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const proseMirror = await waitFor(() => {
      const el = container.querySelector('.ProseMirror') as HTMLElement | null;
      expect(el).not.toBeNull();
      expect(el?.querySelector('p')).not.toBeNull();
      return el!;
    });

    const paragraph = proseMirror.querySelector('p')!;
    proseMirror.focus();
    const range = document.createRange();
    range.setStart(paragraph.firstChild!, 10);
    range.setEnd(paragraph.firstChild!, 23); // "fonte oficial"
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(paragraph);
    fireEvent(document, new Event('selectionchange'));

    const clipboardData = {
      getData: (type: string) => (type === 'text/plain' ? 'https://rae.es/drae' : ''),
      types: ['text/plain'],
    };
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', { value: clipboardData });
    proseMirror.dispatchEvent(pasteEvent);

    await waitFor(() => {
      const link = proseMirror.querySelector('a');
      expect(link).not.toBeNull();
      expect(link).toHaveAttribute('href', 'https://rae.es/drae');
      expect(link?.textContent).toBe('fonte oficial');
    });
  });

  it('rejects ftp:// and ftps:// paste onto selected text without creating an empty-href link mark, while allowing mailto:', async () => {
    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-ftp',
          title: { gl: 'Pegar protocolos' },
          content: { gl: '<p>Consultar fonte oficial agora.</p>' },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const proseMirror = await waitFor(() => {
      const el = container.querySelector('.ProseMirror') as HTMLElement | null;
      expect(el).not.toBeNull();
      expect(el?.querySelector('p')).not.toBeNull();
      return el!;
    });

    const selectRangeInParagraph = (start: number, end: number) => {
      const paragraph = proseMirror.querySelector('p')!;
      proseMirror.focus();
      const range = document.createRange();
      range.setStart(paragraph.firstChild!, start);
      range.setEnd(paragraph.firstChild!, end);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      fireEvent.mouseUp(paragraph);
      fireEvent(document, new Event('selectionchange'));
    };

    const pasteText = (text: string) => {
      const clipboardData = {
        getData: (type: string) => (type === 'text/plain' ? text : ''),
        types: ['text/plain'],
      };
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, 'clipboardData', { value: clipboardData });
      proseMirror.dispatchEvent(pasteEvent);
    };

    // Disallowed protocols must NOT create a broken <a href=""> mark
    selectRangeInParagraph(10, 23);
    pasteText('ftp://files.example.org/doc.pdf');
    expect(proseMirror.querySelector('a')).toBeNull();

    selectRangeInParagraph(0, 9);
    pasteText('ftps://files.example.org/doc.pdf');
    expect(proseMirror.querySelector('a')).toBeNull();

    // Allowed mailto: protocol MUST still link selected text
    const paragraphAfter = proseMirror.querySelector('p')!;
    const textLen = paragraphAfter.firstChild?.textContent?.length ?? 0;
    selectRangeInParagraph(0, Math.min(9, textLen));
    pasteText('mailto:contacto@cernapensamento.org');

    await waitFor(() => {
      const link = proseMirror.querySelector('a');
      expect(link).not.toBeNull();
      expect(link).toHaveAttribute('href', 'mailto:contacto@cernapensamento.org');
    });
  });

  it('allows adding a hyperlink inside a figure caption and keeps Backspace deletion working for empty captions', async () => {
    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-link-6',
          title: { gl: 'Figura interactiva' },
          content: {
            gl: '<figure class="image-figure"><img src="https://example.org/photo.webp" /><figcaption>Crédito fotográfico</figcaption></figure>',
          },
          original_language: 'gl',
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const proseMirror = await waitFor(() => {
      const el = container.querySelector('.ProseMirror') as HTMLElement | null;
      expect(el).not.toBeNull();
      expect(el?.querySelector('figcaption')).not.toBeNull();
      return el!;
    });

    const figcaption = proseMirror.querySelector('figcaption')!;
    proseMirror.focus();
    const range = document.createRange();
    range.setStart(figcaption.firstChild!, 0);
    range.setEnd(figcaption.firstChild!, 7); // "Crédito"
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(figcaption);
    fireEvent(document, new Event('selectionchange'));

    fireEvent.click(screen.getByRole('button', { name: 'Ligazón' }));
    const urlInput = await screen.findByLabelText('Enderezo URL');
    fireEvent.change(urlInput, { target: { value: 'museo.gal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    await waitFor(() => {
      const link = proseMirror.querySelector('figcaption a');
      expect(link).not.toBeNull();
      expect(link).toHaveAttribute('href', 'https://museo.gal');
      expect(link?.textContent).toBe('Crédito');
    });
  });
});

describe('ArticleEditor Cover Image Preview, Caption & Preview Modal', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let removeStorageImagesSpy: any;
  let mockStorage: Record<string, string> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
    removeStorageImagesSpy = vi.spyOn(storage, 'removeStorageImages').mockResolvedValue();
    mockStorage = {};

    const localStorageMock = {
      getItem: vi.fn((key: string) => mockStorage[key] || null),
      setItem: vi.fn((key: string, val: string) => {
        mockStorage[key] = val;
      }),
      removeItem: vi.fn((key: string) => {
        delete mockStorage[key];
      }),
      clear: vi.fn(() => {
        mockStorage = {};
      }),
    };

    Object.defineProperty(window, 'localStorage', {
      value: localStorageMock,
      writable: true,
    });
    global.localStorage = localStorageMock as unknown as Storage;
  });

  it('hides cover preview and caption input when no cover image is present, and shows them when a cover image exists', () => {
    const { unmount } = render(
      <ArticleEditor
        mode="create"
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    expect(screen.queryByLabelText(/pé de foto da portada/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /eliminar portada/i })).not.toBeInTheDocument();

    unmount();

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-1',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/cover.webp',
          cover_image_caption: { gl: 'Crédito inicial GL', es: 'Crédito inicial ES' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const captionInput = screen.getByLabelText(/pé de foto da portada/i) as HTMLInputElement;
    expect(captionInput).toBeInTheDocument();
    expect(captionInput.value).toBe('Crédito inicial GL');
    expect(captionInput.maxLength).toBe(500);
    expect(screen.getByRole('button', { name: /substituír portada/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /eliminar portada/i })).toBeInTheDocument();
  });

  it('edits localized cover captions across language tabs in bilingual mode and filters to active locale in monolingual mode', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-2',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/cover.webp',
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    // Edit GL caption
    const glInput = screen.getByLabelText(/pé de foto da portada/i);
    fireEvent.change(glInput, { target: { value: 'Foto en galego' } });

    // Switch to ES tab and edit ES caption
    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    const esInput = screen.getByLabelText(/pie de foto de la portada/i);
    fireEvent.change(esInput, { target: { value: 'Foto en castellano' } });

    // Save draft in bilingual mode
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          cover_image_url: 'https://example.com/cover.webp',
          cover_image_caption: { gl: 'Foto en galego', es: 'Foto en castellano' },
        }),
        'draft'
      );
    });

    // Switch to monolingual mode (activeLang is 'es') and save
    onSave.mockClear();
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          language_mode: 'monolingual',
          cover_image_caption: { es: 'Foto en castellano' },
        }),
        'draft'
      );
    });
  });

  it('clears cover image URL and localized captions across all locales when removing cover image', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-3',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/cover.webp',
          cover_image_caption: { gl: 'Pé GL', es: 'Pie ES' },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /eliminar portada/i }));

    expect(screen.queryByLabelText(/pé de foto da portada/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          cover_image_url: '',
          cover_image_caption: null,
        }),
        'draft'
      );
    });
  });

  it('persists and restores localized cover_image_caption via local draft storage', async () => {
    const draftPayload = serializeDraft({
      title: { gl: 'Borrador', es: 'Borrador' },
      subtitle: { gl: '', es: '' },
      content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
      cover_image_url: 'https://example.com/cover.webp',
      cover_image_caption: { gl: 'Pé gardado GL', es: 'Pie guardado ES' },
      tags: [],
      type: 'article',
      original_language: 'gl',
      language_mode: 'bilingual',
      show_index: false,
    });

    const parsed = parseDraft(draftPayload);
    expect(parsed?.coverImageCaptions).toEqual({
      gl: 'Pé gardado GL',
      es: 'Pie guardado ES',
    });

    window.localStorage.setItem('cerna_draft_art-cov-4', draftPayload);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-4',
          title: { gl: 'Orixinal', es: 'Original' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    await waitFor(() => {
      const captionInput = screen.getByLabelText(/pé de foto da portada/i) as HTMLInputElement;
      expect(captionInput.value).toBe('Pé gardado GL');
    });
  });

  it('restores a cleared cover image from local draft storage when editing a publication with a saved cover', async () => {
    const draftPayload = serializeDraft({
      title: { gl: 'Borrador', es: 'Borrador' },
      subtitle: { gl: '', es: '' },
      content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
      cover_image_url: '',
      cover_image_caption: { gl: '', es: '' },
      tags: [],
      type: 'article',
      original_language: 'gl',
      language_mode: 'bilingual',
      show_index: false,
    });

    const parsed = parseDraft(draftPayload);
    expect(parsed?.coverImageUrl).toBe('');

    window.localStorage.setItem('cerna_draft_art-cov-cleared', draftPayload);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-cleared',
          title: { gl: 'Orixinal', es: 'Original' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/existing-cover.webp',
          cover_image_caption: { gl: 'Pé existente', es: 'Pie existente' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    await waitFor(() => {
      expect(screen.queryByAltText(/vista previa da portada/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/pé de foto da portada/i)).not.toBeInTheDocument();
    });
  });

  it('renders the active locale cover caption inside ArticlePreviewModal', () => {
    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-5',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/cover.webp',
          cover_image_caption: { gl: 'Crédito vista previa GL', es: 'Crédito vista previa ES' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /vista previa/i }));
    expect(screen.getByText('Crédito vista previa GL')).toBeInTheDocument();
  });

  it('sends active locale coverImageCaption on AI translate and populates target locale cover caption', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          title: 'Título en español',
          subtitle: 'Subtítulo en español',
          coverImageCaption: 'Pie de foto traducido al español',
          htmlContent: '<p>Contenido traducido</p>',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      render(
        <ArticleEditor
          mode="edit"
          permissions={[PERMISSIONS.AI_TRANSLATE]}
          initialData={{
            id: 'art-cov-translate',
            title: { gl: 'Título en galego', es: 'Título previo' },
            subtitle: { gl: 'Subtítulo en galego', es: '' },
            content: { gl: '<p>Contido en galego</p>', es: '<p>Previo</p>' },
            cover_image_url: 'https://example.com/cover.webp',
            cover_image_caption: { gl: 'Pé de foto en galego', es: '' },
          }}
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /traducir a/i }));

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(
          '/api/translate',
          expect.objectContaining({
            method: 'POST',
          })
        );
      });

      const [, init] = fetchSpy.mock.calls[0];
      const sentBody = JSON.parse(String((init as RequestInit).body));
      expect(sentBody).toMatchObject({
        title: 'Título en galego',
        subtitle: 'Subtítulo en galego',
        coverImageCaption: 'Pé de foto en galego',
        targetLanguage: 'es',
      });

      // Switch to ES tab and verify translated cover caption populated
      fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
      await waitFor(() => {
        const esCaptionInput = screen.getByLabelText(/pie de foto de la portada/i) as HTMLInputElement;
        expect(esCaptionInput.value).toBe('Pie de foto traducido al español');
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('discards a late translated cover caption if the cover is removed while translation is in flight', async () => {
    let resolveFetch!: (res: Response) => void;
    const deferredFetch = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchSpy = vi.spyOn(global, 'fetch').mockReturnValueOnce(deferredFetch);
    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage').mockResolvedValueOnce({
      publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-race/cover-b.webp',
      path: 'publications/art-cov-race/cover-b.webp',
      width: 1200,
      height: 800,
    });
    global.URL.createObjectURL = vi.fn(() => 'blob:cover-b-preview');
    global.URL.revokeObjectURL = vi.fn();
    const onSave = vi.fn().mockResolvedValue(true);

    try {
      const { container } = render(
        <ArticleEditor
          mode="edit"
          permissions={[PERMISSIONS.AI_TRANSLATE]}
          initialData={{
            id: 'art-cov-race',
            title: { gl: 'Título GL', es: 'Título previo' },
            content: { gl: '<p>Contido GL</p>', es: '<p>Previo</p>' },
            cover_image_url: 'https://example.com/cover-a.webp',
            cover_image_caption: { gl: 'Pé da portada A', es: '' },
          }}
          onSave={onSave}
          isPublishing={false}
        />
      );

      // Start AI translation while cover A is present
      fireEvent.click(screen.getByRole('button', { name: /traducir a/i }));

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      // Remove cover A before the translation request finishes
      fireEvent.click(screen.getByRole('button', { name: /eliminar portada/i }));
      expect(screen.queryByLabelText(/pé de foto da portada/i)).not.toBeInTheDocument();

      // Now resolve the late translation response containing cover A's translated caption
      resolveFetch(
        new Response(
          JSON.stringify({
            title: 'Título ES',
            subtitle: '',
            coverImageCaption: 'Pie de foto A traducido',
            htmlContent: '<p>Contenido ES</p>',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      await waitFor(() => {
        expect(mockToastSuccess).toHaveBeenCalled();
      });

      // Upload a replacement cover B and switch to ES tab — cover A's late caption must NOT appear
      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover-b'], 'cover-b.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
      const esCaptionInput = screen.getByLabelText(/pie de foto de la portada/i) as HTMLInputElement;
      expect(esCaptionInput.value).toBe('');
    } finally {
      fetchSpy.mockRestore();
      uploadSpy.mockRestore();
    }
  });

  it('keeps the cover removed when an in-flight cover upload resolves or rejects after removal', async () => {
    let resolveUpload!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    let rejectUpload!: (err: Error) => void;
    const deferredResolve = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveUpload = resolve;
      }
    );
    const deferredReject = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (_resolve, reject) => {
        rejectUpload = reject;
      }
    );

    const uploadSpy = vi
      .spyOn(storage, 'uploadStorageImage')
      .mockReturnValueOnce(deferredResolve)
      .mockReturnValueOnce(deferredReject);
    const revokeSpy = vi.fn();
    let blobCounter = 0;
    global.URL.createObjectURL = vi.fn(() => `blob:cover-preview-${++blobCounter}`);
    global.URL.revokeObjectURL = revokeSpy;

    try {
      // Case 1: In-flight upload resolves after handleRemoveCover
      const onSaveResolve = vi.fn().mockResolvedValue(true);
      const { container, unmount } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-upload-resolve',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
            cover_image_url: 'https://example.com/initial-cover.webp',
            cover_image_caption: { gl: 'Pé inicial', es: 'Pie inicial' },
          }}
          onSave={onSaveResolve}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['new-cover'], 'new-cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Remove the cover while the upload is still pending
      fireEvent.click(screen.getByRole('button', { name: /eliminar portada/i }));
      expect(screen.queryByAltText(/vista previa da portada/i)).not.toBeInTheDocument();

      // Upload resolves late — must NOT restore a cover image
      resolveUpload({
        publicUrl: 'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-upload-resolve/late-cover.webp',
        path: 'publications/art-cov-upload-resolve/late-cover.webp',
        width: 1200,
        height: 800,
      });

      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-preview-1');
      });

      expect(screen.queryByAltText(/vista previa da portada/i)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSaveResolve).toHaveBeenCalledWith(
          expect.objectContaining({
            cover_image_url: '',
            cover_image_caption: null,
          }),
          'draft'
        );
      });

      unmount();

      // Case 2: In-flight upload rejects after handleRemoveCover — rollback must NOT restore previous cover
      const onSaveReject = vi.fn().mockResolvedValue(true);
      const { container: container2 } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-upload-reject',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
            cover_image_url: 'https://example.com/previous-cover.webp',
            cover_image_caption: { gl: 'Pé previo', es: 'Pie previo' },
          }}
          onSave={onSaveReject}
          isPublishing={false}
        />
      );

      const [coverFileInput2] = container2.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput2, {
        target: { files: [new File(['failing-cover'], 'failing-cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(2);
      });

      fireEvent.click(screen.getByRole('button', { name: /eliminar portada/i }));
      expect(screen.queryByAltText(/vista previa da portada/i)).not.toBeInTheDocument();

      rejectUpload(new Error('Network failure'));

      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-preview-2');
      });

      expect(screen.queryByAltText(/vista previa da portada/i)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSaveReject).toHaveBeenCalledWith(
          expect.objectContaining({
            cover_image_url: '',
            cover_image_caption: null,
          }),
          'draft'
        );
      });
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('applies the uploaded cover URL, clears the upload lock, and lets save succeed when cover caption is edited while upload is in flight', async () => {
    let resolveUpload!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    const deferredUpload = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveUpload = resolve;
      }
    );

    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage').mockReturnValueOnce(deferredUpload);
    const revokeSpy = vi.fn();
    global.URL.createObjectURL = vi.fn(() => 'blob:cover-caption-race');
    global.URL.revokeObjectURL = revokeSpy;
    const onSave = vi.fn().mockResolvedValue(true);

    try {
      const { container } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-caption-race',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          }}
          onSave={onSave}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Edit the cover caption while the cover upload is still pending
      const captionInput = screen.getByLabelText(/pé de foto da portada/i);
      fireEvent.change(captionInput, { target: { value: 'Pé editado durante a subida' } });

      // Saving while the upload is genuinely in flight should still be blocked
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      expect(mockToastWarning).toHaveBeenCalledTimes(1);
      expect(onSave).not.toHaveBeenCalled();
      mockToastWarning.mockClear();

      // Finish the upload — must apply publicUrl and clear isUploadingCover
      const uploadedUrl =
        'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-caption-race/cover-uploaded.webp';
      resolveUpload({
        publicUrl: uploadedUrl,
        path: 'publications/art-cov-caption-race/cover-uploaded.webp',
        width: 1200,
        height: 800,
      });

      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-caption-race');
      });

      await waitFor(() => {
        expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute('src', uploadedUrl);
      });

      // Subsequent save must NOT be blocked by the upload-in-progress guard
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith(
          expect.objectContaining({
            cover_image_url: uploadedUrl,
            cover_image_caption: { gl: 'Pé editado durante a subida', es: '' },
          }),
          'draft'
        );
      });
      expect(mockToastWarning).not.toHaveBeenCalled();
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('rolls back cover URL, clears the upload lock, and lets save succeed when cover caption is edited before an upload failure', async () => {
    let rejectUpload!: (err: Error) => void;
    const deferredUpload = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (_resolve, reject) => {
        rejectUpload = reject;
      }
    );

    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage').mockReturnValueOnce(deferredUpload);
    const revokeSpy = vi.fn();
    global.URL.createObjectURL = vi.fn(() => 'blob:cover-caption-reject-race');
    global.URL.revokeObjectURL = revokeSpy;
    const onSave = vi.fn().mockResolvedValue(true);

    try {
      const { container } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-caption-reject-race',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
            cover_image_url: 'https://example.com/previous-cover.webp',
            cover_image_caption: { gl: 'Pé anterior', es: '' },
          }}
          onSave={onSave}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Edit caption while replacement upload is pending
      const captionInput = screen.getByLabelText(/pé de foto da portada/i);
      fireEvent.change(captionInput, { target: { value: 'Pé editado antes do erro' } });

      // Fail the upload — must rollback to previous cover and clear upload lock
      rejectUpload(new Error('Upload failed'));

      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-caption-reject-race');
      });

      await waitFor(() => {
        expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute(
          'src',
          'https://example.com/previous-cover.webp'
        );
      });
      expect(mockToastError).toHaveBeenCalled();

      // Saving must succeed immediately without being blocked by the upload lock
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith(
          expect.objectContaining({
            cover_image_url: 'https://example.com/previous-cover.webp',
            cover_image_caption: { gl: 'Pé editado antes do erro', es: '' },
          }),
          'draft'
        );
      });
      expect(mockToastWarning).not.toHaveBeenCalled();
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('still discards a late translated cover caption if the caption is edited while translation is in flight', async () => {
    let resolveFetch!: (res: Response) => void;
    const deferredFetch = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchSpy = vi.spyOn(global, 'fetch').mockReturnValueOnce(deferredFetch);

    try {
      render(
        <ArticleEditor
          mode="edit"
          permissions={[PERMISSIONS.AI_TRANSLATE]}
          initialData={{
            id: 'art-cov-translate-caption-edit',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>Contido GL</p>', es: '<p>Contenido ES</p>' },
            cover_image_url: 'https://example.com/cover.webp',
            cover_image_caption: { gl: 'Pé orixinal GL', es: '' },
          }}
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /traducir a/i }));

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      // Edit the target caption manually while translation is in flight
      fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
      const esCaptionInput = screen.getByLabelText(/pie de foto de la portada/i) as HTMLInputElement;
      fireEvent.change(esCaptionInput, { target: { value: 'Pie editado manualmente' } });

      resolveFetch(
        new Response(
          JSON.stringify({
            title: 'Título ES traducido',
            subtitle: '',
            coverImageCaption: 'Pie traducido tardío',
            htmlContent: '<p>Contenido ES traducido</p>',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      await waitFor(() => {
        expect(mockToastSuccess).toHaveBeenCalled();
      });

      expect(esCaptionInput.value).toBe('Pie editado manualmente');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('rolls back to the stable non-blob cover URL (or empty string) when overlapping upload B fails while upload A is pending', async () => {
    let resolveUploadA!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    let rejectUploadB!: (err: Error) => void;
    const deferredA = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveUploadA = resolve;
      }
    );
    const deferredB = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (_resolve, reject) => {
        rejectUploadB = reject;
      }
    );

    let resolveUploadAEmpty!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    let rejectUploadBEmpty!: (err: Error) => void;
    const deferredAEmpty = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveUploadAEmpty = resolve;
      }
    );
    const deferredBEmpty = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (_resolve, reject) => {
        rejectUploadBEmpty = reject;
      }
    );

    const uploadSpy = vi
      .spyOn(storage, 'uploadStorageImage')
      .mockReturnValueOnce(deferredA)
      .mockReturnValueOnce(deferredB)
      .mockReturnValueOnce(deferredAEmpty)
      .mockReturnValueOnce(deferredBEmpty);
    const revokeSpy = vi.fn();
    let blobCounter = 0;
    global.URL.createObjectURL = vi.fn(() => `blob:cover-overlap-${++blobCounter}`);
    global.URL.revokeObjectURL = revokeSpy;

    try {
      // Case 1: Existing stable cover URL
      const initialCoverUrl =
        'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-overlap/initial-cover.webp';
      const onSaveWithInitial = vi.fn().mockResolvedValue(true);

      const { container, unmount } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-overlap',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
            cover_image_url: initialCoverUrl,
          }}
          onSave={onSaveWithInitial}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');

      // Start upload A (blob:cover-overlap-1)
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover-a'], 'cover-a.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Start upload B while A is still pending (blob:cover-overlap-2)
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover-b'], 'cover-b.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(2);
      });

      // Upload B fails -> must roll back to initialCoverUrl, NEVER blob:cover-overlap-1
      rejectUploadB(new Error('Upload B failed'));
      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-overlap-2');
      });
      await waitFor(() => {
        expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute('src', initialCoverUrl);
      });

      // Upload A settles late -> its blob URL is revoked and displayed cover stays initialCoverUrl
      resolveUploadA({
        publicUrl:
          'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-overlap/cover-a.webp',
        path: 'publications/art-cov-overlap/cover-a.webp',
        width: 1200,
        height: 800,
      });
      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-overlap-1');
      });
      expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute('src', initialCoverUrl);

      // Subsequent save must pass the valid non-blob initialCoverUrl and NOT delete it
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSaveWithInitial).toHaveBeenCalledWith(
          expect.objectContaining({
            cover_image_url: initialCoverUrl,
          }),
          'draft'
        );
      });
      const deletedPaths = removeStorageImagesSpy.mock.calls.flatMap(
        (call: unknown[]) => (call[1] as string[]) ?? []
      );
      expect(deletedPaths).not.toContain('publications/art-cov-overlap/initial-cover.webp');

      unmount();

      // Case 2: No initial cover -> rollback restores '' (never A's blob URL)
      const onSaveEmpty = vi.fn().mockResolvedValue(true);
      const { container: container2 } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-overlap-empty',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          }}
          onSave={onSaveEmpty}
          isPublishing={false}
        />
      );

      const [coverFileInput2] = container2.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput2, {
        target: { files: [new File(['cover-a2'], 'cover-a2.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(3);
      });

      fireEvent.change(coverFileInput2, {
        target: { files: [new File(['cover-b2'], 'cover-b2.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(4);
      });

      rejectUploadBEmpty(new Error('Upload B2 failed'));
      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-overlap-4');
      });
      expect(screen.queryByAltText(/imaxe de portada/i)).not.toBeInTheDocument();

      resolveUploadAEmpty({
        publicUrl:
          'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-overlap-empty/cover-a2.webp',
        path: 'publications/art-cov-overlap-empty/cover-a2.webp',
        width: 1200,
        height: 800,
      });
      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-overlap-3');
      });

      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSaveEmpty).toHaveBeenCalledWith(
          expect.objectContaining({
            cover_image_url: '',
            cover_image_caption: null,
          }),
          'draft'
        );
      });
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('immediately cleans up a discarded cover upload when it settles after cover removal (even after save) or clear-all', async () => {
    let resolveRemoveUpload!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    let resolveClearUpload!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    const deferredRemove = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveRemoveUpload = resolve;
      }
    );
    const deferredClear = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveClearUpload = resolve;
      }
    );

    const uploadSpy = vi
      .spyOn(storage, 'uploadStorageImage')
      .mockReturnValueOnce(deferredRemove)
      .mockReturnValueOnce(deferredClear);
    const revokeSpy = vi.fn();
    let blobCounter = 0;
    global.URL.createObjectURL = vi.fn(() => `blob:cover-late-cleanup-${++blobCounter}`);
    global.URL.revokeObjectURL = revokeSpy;
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      // Case 1: Cover removed during upload, save completes first, then late upload settles
      const onSave = vi.fn().mockResolvedValue(true);
      const { container, unmount } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-late-remove',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
            cover_image_url:
              'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-late-remove/initial.webp',
          }}
          onSave={onSave}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Remove cover and save BEFORE the upload settles (save clears uploadedCoverImages)
      fireEvent.click(screen.getByRole('button', { name: /eliminar portada/i }));
      fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith(
          expect.objectContaining({ cover_image_url: '' }),
          'draft'
        );
      });
      await waitFor(() => {
        expect(removeStorageImagesSpy).toHaveBeenCalledWith(
          expect.anything(),
          ['publications/art-cov-late-remove/initial.webp']
        );
      });

      removeStorageImagesSpy.mockClear();

      // Now the discarded upload settles — must trigger immediate storage cleanup
      resolveRemoveUpload({
        publicUrl:
          'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-late-remove/late-after-remove.webp',
        path: 'publications/art-cov-late-remove/late-after-remove.webp',
        width: 1200,
        height: 800,
      });

      await waitFor(() => {
        expect(removeStorageImagesSpy).toHaveBeenCalledWith(
          expect.anything(),
          ['publications/art-cov-late-remove/late-after-remove.webp']
        );
      });
      expect(revokeSpy).toHaveBeenCalledWith('blob:cover-late-cleanup-1');

      unmount();

      // Case 2: Clear-all during upload triggers immediate cleanup on settle, and cleanup errors are caught
      const { container: container2 } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-late-clear',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          }}
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      const [coverFileInput2] = container2.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput2, {
        target: { files: [new File(['cover-clear'], 'cover-clear.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(2);
      });

      fireEvent.click(screen.getByRole('button', { name: /limpar/i }));
      await waitFor(() => {
        expect(screen.queryByDisplayValue('Título GL')).not.toBeInTheDocument();
      });

      removeStorageImagesSpy.mockClear();
      removeStorageImagesSpy.mockRejectedValueOnce(new Error('Storage cleanup failed'));

      resolveClearUpload({
        publicUrl:
          'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-late-clear/late-after-clear.webp',
        path: 'publications/art-cov-late-clear/late-after-clear.webp',
        width: 1200,
        height: 800,
      });

      await waitFor(() => {
        expect(removeStorageImagesSpy).toHaveBeenCalledWith(
          expect.anything(),
          ['publications/art-cov-late-clear/late-after-clear.webp']
        );
      });
      await waitFor(() => {
        expect(revokeSpy).toHaveBeenCalledWith('blob:cover-late-cleanup-2');
      });
    } finally {
      uploadSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    }
  });

  it('clears saved cover captions when restoring a legacy draft without cover_image_caption that replaces the cover URL, but preserves them when the cover URL is unchanged', async () => {
    // Case 1: Legacy draft (no cover_image_caption) with a DIFFERENT cover URL -> clears saved captions
    const legacyDraftDifferentCover = JSON.stringify({
      title: { gl: 'Borrador legado', es: 'Borrador legado' },
      content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
      cover_image_url: 'https://example.com/restored-draft-cover.webp',
    });
    window.localStorage.setItem('cerna_draft_art-cov-legacy-diff', legacyDraftDifferentCover);

    const onSaveDiff = vi.fn().mockResolvedValue(true);
    const { unmount } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-legacy-diff',
          title: { gl: 'Orixinal', es: 'Original' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/saved-row-cover.webp',
          cover_image_caption: { gl: 'Pé da fila gardada GL', es: 'Pie de la fila guardada ES' },
        }}
        onSave={onSaveDiff}
        isPublishing={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute(
        'src',
        'https://example.com/restored-draft-cover.webp'
      );
    });

    const glCaptionInput = screen.getByLabelText(/pé de foto da portada/i) as HTMLInputElement;
    expect(glCaptionInput.value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    const esCaptionInput = screen.getByLabelText(/pie de foto de la portada/i) as HTMLInputElement;
    expect(esCaptionInput.value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));
    await waitFor(() => {
      expect(onSaveDiff).toHaveBeenCalledWith(
        expect.objectContaining({
          cover_image_url: 'https://example.com/restored-draft-cover.webp',
          cover_image_caption: { gl: '', es: '' },
        }),
        'draft'
      );
    });

    unmount();

    // Case 2: Legacy draft (no cover_image_caption) with the SAME cover URL -> preserves saved captions
    const legacyDraftSameCover = JSON.stringify({
      title: { gl: 'Borrador mesma portada', es: 'Borrador misma portada' },
      content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
      cover_image_url: 'https://example.com/saved-row-cover.webp',
    });
    window.localStorage.setItem('cerna_draft_art-cov-legacy-same', legacyDraftSameCover);

    const onSaveSame = vi.fn().mockResolvedValue(true);
    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-legacy-same',
          title: { gl: 'Orixinal', es: 'Original' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'https://example.com/saved-row-cover.webp',
          cover_image_caption: { gl: 'Pé conservado GL', es: 'Pie conservado ES' },
        }}
        onSave={onSaveSame}
        isPublishing={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Borrador mesma portada')).toBeInTheDocument();
    });

    const preservedGlCaption = screen.getByLabelText(/pé de foto da portada/i) as HTMLInputElement;
    expect(preservedGlCaption.value).toBe('Pé conservado GL');

    fireEvent.click(screen.getByRole('button', { name: /^castellano$/i }));
    const preservedEsCaption = screen.getByLabelText(/pie de foto de la portada/i) as HTMLInputElement;
    expect(preservedEsCaption.value).toBe('Pie conservado ES');
  });

  it('does not open the lightbox inside the TipTap canvas, but opens it inside ArticlePreviewModal for cover and inline images', () => {
    const { container } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-6',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: {
            gl: '<figure><img src="https://example.com/inline.webp" alt="Inline GL" /><figcaption>Pé inline GL</figcaption></figure>',
            es: '<p>ES</p>',
          },
          cover_image_url: 'https://example.com/cover.webp',
          cover_image_caption: { gl: 'Crédito portada GL', es: 'Crédito portada ES' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    // Clicking an inline image inside the TipTap editing canvas must NOT open the lightbox
    const editorInlineImg = screen.getByAltText('Inline GL');
    fireEvent.click(editorInlineImg);
    expect(screen.queryByRole('dialog', { name: 'Visor de imaxes do artigo' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /vista previa/i }));

    // Click inline image inside preview modal -> opens lightbox
    const previewInlineImg = container.querySelector('.article-lightbox-scope .article-content img') as HTMLElement;
    expect(previewInlineImg).toBeInTheDocument();
    fireEvent.click(previewInlineImg);
    const dialog = screen.getByRole('dialog', { name: 'Visor de imaxes do artigo' });
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/inline.webp');
    expect(dialog).toHaveTextContent('Pé inline GL');
    expect(dialog).toHaveTextContent('2 de 2');

    // Escape closes only the lightbox, leaving the preview modal open
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Visor de imaxes do artigo' })).not.toBeInTheDocument();
    expect(screen.getByText('Crédito portada GL')).toBeInTheDocument();
  });

  it('never writes transient blob: cover URLs or orphan captions to localStorage during debounced auto-save', async () => {
    let resolveUpload!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    const deferredUpload = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveUpload = resolve;
      }
    );
    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage').mockReturnValueOnce(deferredUpload);
    global.URL.createObjectURL = vi.fn(() => 'blob:transient-autosave-cover');
    global.URL.revokeObjectURL = vi.fn();

    try {
      const { container, unmount } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-autosave-blob',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          }}
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      // Wait for initial mount & TipTap initialization
      await waitFor(() => {
        expect(container.querySelector('.ProseMirror')).not.toBeNull();
      });

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Type a caption while the initial upload is still in flight (coverImageUrl is blob:...)
      const captionInput = screen.getByLabelText(/pé de foto da portada/i);
      fireEvent.change(captionInput, { target: { value: 'Pé durante subida' } });

      // Wait for the 1500ms debounced auto-save timer to flush
      await waitFor(
        () => {
          const saved = window.localStorage.getItem('cerna_draft_art-cov-autosave-blob');
          expect(saved).not.toBeNull();
          const parsed = JSON.parse(saved!);
          expect(parsed.cover_image_url).toBe('');
          expect(parsed.cover_image_caption).toEqual({ gl: '', es: '' });
        },
        { timeout: 3000 }
      );

      unmount();
      resolveUpload({
        publicUrl:
          'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-autosave-blob/cover.webp',
        path: 'publications/art-cov-autosave-blob/cover.webp',
        width: 1200,
        height: 800,
      });
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('ignores blob: cover_image_url values during draft hydration without hydrating dead previews or resetting saved covers', async () => {
    const blobDraft = JSON.stringify({
      title: { gl: 'Título dende borrador', es: 'Título desde borrador' },
      content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
      cover_image_url: 'blob:https://cernapensamento.org/dead-preview-123',
      cover_image_caption: { gl: 'Pé corrupto', es: 'Pie corrupto' },
    });

    const parsed = parseDraft(blobDraft);
    expect(parsed?.coverImageUrl).toBeUndefined();
    expect(parsed?.coverImageCaptions).toEqual({});

    // Case 1: Existing publication with a saved cover preserves its saved cover and caption
    const savedCoverUrl =
      'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-hydrate-existing/saved.webp';
    window.localStorage.setItem('cerna_draft_art-cov-hydrate-existing', blobDraft);

    const { unmount } = render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-hydrate-existing',
          title: { gl: 'Título orixinal', es: 'Título original' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: savedCoverUrl,
          cover_image_caption: { gl: 'Pé gardado', es: 'Pie guardado' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Título dende borrador')).toBeInTheDocument();
    });
    expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute('src', savedCoverUrl);
    expect(screen.getByLabelText(/pé de foto da portada/i)).toHaveValue('Pé gardado');

    unmount();

    // Case 2: Publication without a saved cover does not hydrate a dead blob preview or orphan caption
    window.localStorage.setItem('cerna_draft_art-cov-hydrate-empty', blobDraft);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-hydrate-empty',
          title: { gl: 'Título orixinal', es: 'Título original' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
        }}
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Título dende borrador')).toBeInTheDocument();
    });
    expect(screen.queryByAltText(/imaxe de portada/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/pé de foto da portada/i)).not.toBeInTheDocument();
  });

  it('strips blob: cover_image_url and cover_image_caption in handleSubmit', async () => {
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <ArticleEditor
        mode="edit"
        initialData={{
          id: 'art-cov-blob-submit',
          title: { gl: 'Título GL', es: 'Título ES' },
          content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          cover_image_url: 'blob:https://cernapensamento.org/stale-blob',
          cover_image_caption: { gl: 'Pé blob', es: 'Pie blob' },
        }}
        onSave={onSave}
        isPublishing={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /borrador/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          cover_image_url: '',
          imagen_url: '',
          cover_image_caption: null,
        }),
        'draft'
      );
    });
  });

  it('clears cover captions typed during a failed initial cover upload so they do not reappear on a later upload', async () => {
    let rejectFirstUpload!: (err: Error) => void;
    const deferredFirst = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (_resolve, reject) => {
        rejectFirstUpload = reject;
      }
    );

    const secondCoverUrl =
      'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-rollback-caption/second.webp';
    const uploadSpy = vi
      .spyOn(storage, 'uploadStorageImage')
      .mockReturnValueOnce(deferredFirst)
      .mockResolvedValueOnce({
        publicUrl: secondCoverUrl,
        path: 'publications/art-cov-rollback-caption/second.webp',
        width: 1200,
        height: 800,
      });
    global.URL.createObjectURL = vi.fn(() => 'blob:initial-fail-preview');
    global.URL.revokeObjectURL = vi.fn();

    try {
      const { container } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-rollback-caption',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          }}
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');

      // Start initial upload and type a caption while pending
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['first'], 'first.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      const captionInput = screen.getByLabelText(/pé de foto da portada/i);
      fireEvent.change(captionInput, { target: { value: 'Pé dunha subida fallida' } });

      // Fail initial upload -> cover rolls back to empty and clears caption
      rejectFirstUpload(new Error('Upload failed'));
      await waitFor(() => {
        expect(screen.queryByLabelText(/pé de foto da portada/i)).not.toBeInTheDocument();
      });

      // Upload a new cover later -> stale caption from failed upload must NOT reappear
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['second'], 'second.png', { type: 'image/png' })] },
      });
      await waitFor(() => {
        expect(screen.getByAltText(/imaxe de portada/i)).toHaveAttribute('src', secondCoverUrl);
      });

      const nextCaptionInput = screen.getByLabelText(/pé de foto da portada/i) as HTMLInputElement;
      expect(nextCaptionInput.value).toBe('');
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('cleans up orphaned cover storage object if ArticleEditor unmounts while cover upload is in flight', async () => {
    let resolveUpload!: (res: { publicUrl: string; path: string; width: number; height: number }) => void;
    const deferredUpload = new Promise<{ publicUrl: string; path: string; width: number; height: number }>(
      (resolve) => {
        resolveUpload = resolve;
      }
    );
    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage').mockReturnValueOnce(deferredUpload);
    const revokeSpy = vi.fn();
    global.URL.createObjectURL = vi.fn(() => 'blob:unmount-inflight-cover');
    global.URL.revokeObjectURL = revokeSpy;

    try {
      const { container, unmount } = render(
        <ArticleEditor
          mode="edit"
          initialData={{
            id: 'art-cov-unmount',
            title: { gl: 'Título GL', es: 'Título ES' },
            content: { gl: '<p>GL</p>', es: '<p>ES</p>' },
          }}
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });

      // Unmount while the upload is still in flight
      unmount();

      // Upload finishes after unmount -> must remove the orphaned storage object and revoke blob URL
      resolveUpload({
        publicUrl:
          'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/art-cov-unmount/orphan-cover.webp',
        path: 'publications/art-cov-unmount/orphan-cover.webp',
        width: 1200,
        height: 800,
      });

      await waitFor(() => {
        expect(removeStorageImagesSpy).toHaveBeenCalledWith(expect.anything(), [
          'publications/art-cov-unmount/orphan-cover.webp',
        ]);
      });
      expect(revokeSpy).toHaveBeenCalledWith('blob:unmount-inflight-cover');
    } finally {
      uploadSpy.mockRestore();
    }
  });

  it('forwards language_mode to saveArticleAction during lazy draft creation in monolingual mode', async () => {
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    vi.mocked(articlesActions.saveArticleAction).mockResolvedValueOnce({
      success: true,
      id: 'pub-lazy-mono-1',
      slug: 'ensaio-mono-1',
    });
    const uploadSpy = vi.spyOn(storage, 'uploadStorageImage').mockResolvedValueOnce({
      publicUrl:
        'https://srbrnpbtfmilohkicpbb.supabase.co/storage/v1/object/public/media/publications/pub-lazy-mono-1/cover.webp',
      path: 'publications/pub-lazy-mono-1/cover.webp',
      width: 1200,
      height: 800,
    });
    global.URL.createObjectURL = vi.fn(() => 'blob:lazy-mono-cover');
    global.URL.revokeObjectURL = vi.fn();

    try {
      const { container } = render(
        <ArticleEditor
          mode="create"
          onSave={vi.fn().mockResolvedValue(true)}
          isPublishing={false}
        />
      );

      // Switch to Monolingual mode and choose Spanish
      fireEvent.click(screen.getByRole('switch', { name: /modo de idioma/i }));
      fireEvent.change(screen.getByRole('combobox', { name: /idioma da publicación/i }), {
        target: { value: 'es' },
      });

      const [coverFileInput] = container.querySelectorAll('input[type="file"]');
      fireEvent.change(coverFileInput, {
        target: { files: [new File(['cover'], 'cover.png', { type: 'image/png' })] },
      });

      await waitFor(() => {
        expect(articlesActions.saveArticleAction).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'draft',
            language_mode: 'monolingual',
            original_language: 'es',
          })
        );
      });
    } finally {
      uploadSpy.mockRestore();
      replaceStateSpy.mockRestore();
    }
  });

  it('prevents line breaks in the title textarea when pressing Enter or pasting multiline text', () => {
    render(
      <ArticleEditor
        mode="create"
        onSave={vi.fn().mockResolvedValue(true)}
        isPublishing={false}
      />
    );

    const titleInput = screen.getByPlaceholderText(/o título da túa investigación/i) as HTMLTextAreaElement;
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    titleInput.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);

    const composingEnterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    titleInput.dispatchEvent(composingEnterEvent);
    expect(composingEnterEvent.defaultPrevented).toBe(false);

    const webkitImeEnterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    });
    titleInput.dispatchEvent(webkitImeEnterEvent);
    expect(webkitImeEnterEvent.defaultPrevented).toBe(false);

    let valueAtResizeMeasurement = '';
    Object.defineProperty(titleInput, 'scrollHeight', {
      configurable: true,
      get() {
        valueAtResizeMeasurement = titleInput.value;
        return titleInput.value.includes('\n') ? 144 : 48;
      },
    });

    fireEvent.change(titleInput, {
      target: { value: 'Verwertungsprozess.\nO Mecanismo.\nExtra' },
    });
    expect(titleInput.value).toBe('Verwertungsprozess. O Mecanismo. Extra');
    expect(valueAtResizeMeasurement).toBe('Verwertungsprozess. O Mecanismo. Extra');
    expect(titleInput.style.height).toBe('48px');
  });
});
