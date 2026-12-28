import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './route';
import * as auth from '@/lib/auth';
import { USER_ROLES, PERMISSIONS, resolvePermissionsForRoles } from '@/lib/db/schema';
import type { User } from '@supabase/supabase-js';

const mockGenerateContent = vi.fn().mockResolvedValue({
  text: '---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo traducido\n---HTMLCONTENT---\n<p>Contido traducido</p>',
});

vi.mock('@google/genai', () => {
  return {
    GoogleGenAI: vi.fn().mockImplementation(() => ({
      models: {
        generateContent: mockGenerateContent,
      },
    })),
  };
});

describe('POST /api/translate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerateContent.mockResolvedValue({
      text: '---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo traducido\n---HTMLCONTENT---\n<p>Contido traducido</p>',
    });
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  });

  it('rejects unauthenticated requests with 401', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: null,
      profile: null,
      roles: [],
      permissions: [],
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Original Title',
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('Autenticación requerida');
  });

  it('rejects reader role with 403', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'reader-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.READER],
      permissions: resolvePermissionsForRoles([USER_ROLES.READER]),
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Original Title',
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('Permisos insuficientes para traducir');
  });

  it('rejects oversized payload with 413', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'a'.repeat(600), // Exceeds 500 limit
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(413);
  });

  it('allows authorized writer to translate', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Original Title',
        subtitle: 'Original Subtitle',
        htmlContent: '<p>Contenido original</p>',
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.title).toBe('Título traducido');
    expect(json.subtitle).toBe('Subtítulo traducido');
    expect(json.htmlContent).toBe('<p>Contido traducido</p>');
  });

  it('rejects zero-role user and desk:access-only user without ai:translate with 403', async () => {
    for (const permissions of [[], [PERMISSIONS.DESK_ACCESS]]) {
      vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
        user: { id: 'no-ai-1' } as unknown as User,
        profile: null,
        roles: [],
        permissions,
      });

      const req = new Request('http://localhost:3000/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Original Title',
          targetLanguage: 'gl',
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(403);
    }
  });

  it('allows guest + member, founder + admin, and ai:translate-only permissions to translate', async () => {
    const cases = [
      {
        roles: [USER_ROLES.GUEST, USER_ROLES.MEMBER],
        permissions: resolvePermissionsForRoles([USER_ROLES.GUEST, USER_ROLES.MEMBER]),
      },
      {
        roles: [USER_ROLES.FOUNDER, USER_ROLES.ADMIN],
        permissions: resolvePermissionsForRoles([USER_ROLES.FOUNDER, USER_ROLES.ADMIN]),
      },
      {
        roles: [],
        permissions: [PERMISSIONS.AI_TRANSLATE],
      },
    ];

    for (const c of cases) {
      vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
        user: { id: 'translator-1' } as unknown as User,
        profile: null,
        roles: c.roles,
        permissions: c.permissions,
      });

      const req = new Request('http://localhost:3000/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Original Title',
          targetLanguage: 'gl',
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
    }
  });

  it('translates optional coverImageCaption alongside title, subtitle, and htmlContent', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    mockGenerateContent.mockResolvedValueOnce({
      text: '---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo traducido\n---COVER_CAPTION---\nPé de foto traducido\n---HTMLCONTENT---\n<p>Contido traducido</p>',
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Título original',
        subtitle: 'Subtítulo original',
        coverImageCaption: 'Pie de foto original',
        htmlContent: '<p>Contenido original</p>',
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      title: 'Título traducido',
      subtitle: 'Subtítulo traducido',
      coverImageCaption: 'Pé de foto traducido',
      htmlContent: '<p>Contido traducido</p>',
    });

    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        contents: expect.stringContaining('---COVER_CAPTION---\nPie de foto original'),
        config: expect.objectContaining({
          systemInstruction: expect.stringContaining('---COVER_CAPTION---'),
        }),
      })
    );
  });

  it('remains backward-compatible when coverImageCaption is omitted', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Original Title',
        subtitle: 'Original Subtitle',
        htmlContent: '<p>Contenido original</p>',
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      title: 'Título traducido',
      subtitle: 'Subtítulo traducido',
      coverImageCaption: '',
      htmlContent: '<p>Contido traducido</p>',
    });

    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        contents: expect.not.stringContaining('---COVER_CAPTION---'),
      })
    );
  });

  it('rejects coverImageCaption exceeding 500 characters with 413', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Original Title',
        coverImageCaption: 'a'.repeat(501),
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('accepts a request containing only coverImageCaption', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    mockGenerateContent.mockResolvedValueOnce({
      text: '---TITLE---\n\n---SUBTITLE---\n\n---COVER_CAPTION---\nPé só de portada\n---HTMLCONTENT---\n',
    });

    const req = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coverImageCaption: 'Pie solo de portada',
        targetLanguage: 'gl',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.coverImageCaption).toBe('Pé só de portada');
  });

  it('returns 502 when non-empty coverImageCaption is sent but the model omits or empties ---COVER_CAPTION---', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const malformedOutputs = [
      '---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo traducido\n---HTMLCONTENT---\n<p>Contido</p>',
      '---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo traducido\n---COVER_CAPTION---\n   \n---HTMLCONTENT---\n<p>Contido</p>',
    ];

    for (const output of malformedOutputs) {
      mockGenerateContent.mockResolvedValueOnce({ text: output });

      const req = new Request('http://localhost:3000/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Título original',
          coverImageCaption: 'Pie de foto original',
          htmlContent: '<p>Contenido</p>',
          targetLanguage: 'gl',
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(502);
      const json = await res.json();
      expect(json.error).toBe('Non foi posible completar a tradución');
    }
  });

  it('returns 422 when translated coverImageCaption exceeds 500 characters and allows exact 500-char boundary', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const overLimitCaption = 'x'.repeat(501);
    mockGenerateContent.mockResolvedValueOnce({
      text: `---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo\n---COVER_CAPTION---\n${overLimitCaption}\n---HTMLCONTENT---\n<p>Contido</p>`,
    });

    const overLimitReq = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Título original',
        coverImageCaption: 'Pie de foto original',
        htmlContent: '<p>Contenido</p>',
        targetLanguage: 'es',
      }),
    });

    const overLimitRes = await POST(overLimitReq);
    expect(overLimitRes.status).toBe(422);
    const overLimitJson = await overLimitRes.json();
    expect(overLimitJson.error).toBe(
      'El pie de foto de la portada no puede superar los 500 caracteres.'
    );

    const exactLimitCaption = 'y'.repeat(500);
    mockGenerateContent.mockResolvedValueOnce({
      text: `---TITLE---\nTítulo traducido\n---SUBTITLE---\nSubtítulo\n---COVER_CAPTION---\n${exactLimitCaption}\n---HTMLCONTENT---\n<p>Contido</p>`,
    });

    const exactLimitReq = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Título original',
        coverImageCaption: 'Pie de foto original',
        htmlContent: '<p>Contenido</p>',
        targetLanguage: 'gl',
      }),
    });

    const exactLimitRes = await POST(exactLimitReq);
    expect(exactLimitRes.status).toBe(200);
    const exactLimitJson = await exactLimitRes.json();
    expect(exactLimitJson.coverImageCaption).toBe(exactLimitCaption);
  });

  it('remains backward-compatible when coverImageCaption is empty or whitespace-only', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    for (const emptyCaption of ['', '   ']) {
      const req = new Request('http://localhost:3000/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Original Title',
          coverImageCaption: emptyCaption,
          htmlContent: '<p>Contenido</p>',
          targetLanguage: 'gl',
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.coverImageCaption).toBe('');
    }
  });

  it('extracts title, coverImageCaption, and htmlContent cleanly when Gemini omits ---SUBTITLE---', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    mockGenerateContent.mockResolvedValueOnce({
      text: '---TITLE---\nTítulo sen subtítulo\n---COVER_CAPTION---\nPé de foto traducido\n---HTMLCONTENT---\n<p>Contido traducido</p>',
    });

    const withCaptionReq = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Título sin subtítulo',
        coverImageCaption: 'Pie de foto original',
        htmlContent: '<p>Contenido original</p>',
        targetLanguage: 'gl',
      }),
    });

    const withCaptionRes = await POST(withCaptionReq);
    expect(withCaptionRes.status).toBe(200);
    expect(await withCaptionRes.json()).toEqual({
      title: 'Título sen subtítulo',
      subtitle: '',
      coverImageCaption: 'Pé de foto traducido',
      htmlContent: '<p>Contido traducido</p>',
    });

    mockGenerateContent.mockResolvedValueOnce({
      text: '---TITLE---\nTítulo sen subtítulo nin portada\n---HTMLCONTENT---\n<p>Contido traducido</p>',
    });

    const withoutCaptionReq = new Request('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Título sin subtítulo ni portada',
        htmlContent: '<p>Contenido original</p>',
        targetLanguage: 'gl',
      }),
    });

    const withoutCaptionRes = await POST(withoutCaptionReq);
    expect(withoutCaptionRes.status).toBe(200);
    expect(await withoutCaptionRes.json()).toEqual({
      title: 'Título sen subtítulo nin portada',
      subtitle: '',
      coverImageCaption: '',
      htmlContent: '<p>Contido traducido</p>',
    });
  });

  it('rejects non-string title, subtitle, coverImageCaption, and htmlContent inputs without calling Gemini', async () => {
    vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({
      user: { id: 'writer-1' } as unknown as User,
      profile: null,
      roles: [USER_ROLES.MEMBER],
      permissions: resolvePermissionsForRoles([USER_ROLES.MEMBER]),
    });

    const invalidPayloads = [
      { title: { malicious: 'object' }, targetLanguage: 'gl' },
      { title: ['a'.repeat(1000)], targetLanguage: 'gl' },
      { title: 'Valid Title', subtitle: { nested: true }, targetLanguage: 'gl' },
      { title: 'Valid Title', subtitle: 12345, targetLanguage: 'gl' },
      { title: 'Valid Title', coverImageCaption: ['caption'], targetLanguage: 'gl' },
      { title: 'Valid Title', htmlContent: ['<p>' + 'x'.repeat(200000) + '</p>'], targetLanguage: 'gl' },
      { title: 'Valid Title', htmlContent: { html: '<p>obj</p>' }, targetLanguage: 'gl' },
    ];

    for (const payload of invalidPayloads) {
      const req = new Request('http://localhost:3000/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(mockGenerateContent).not.toHaveBeenCalled();
    }
  });
});
