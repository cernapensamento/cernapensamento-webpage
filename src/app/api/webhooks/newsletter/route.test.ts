import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PUBLICATION_STATUSES, PUBLICATION_TYPES } from '@/lib/db/schema';
import { POST } from './route';

const mockSentryCaptureMessage = vi.fn();
const mockSentryCaptureException = vi.fn();
const mockSentryFlush = vi.fn().mockResolvedValue(true);

vi.mock('@sentry/nextjs', () => ({
  captureMessage: (...args: unknown[]) => mockSentryCaptureMessage(...args),
  captureException: (...args: unknown[]) => mockSentryCaptureException(...args),
  flush: (...args: unknown[]) => mockSentryFlush(...args),
}));

const mockResendBatchSend = vi.fn();
vi.mock('resend', () => {
  return {
    Resend: class {
      batch = {
        send: mockResendBatchSend,
      };
    },
  };
});

const mockPublicationsUpdate = vi.fn();
const mockPublicationsEq = vi.fn();
const mockPublicationsIs = vi.fn();
const mockPublicationsSelect = vi.fn();
const mockPublicationsMaybeSingle = vi.fn();

const mockUsersSelect = vi.fn();
const mockUsersEq = vi.fn();
const mockUsersMaybeSingle = vi.fn();

const mockRpc = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === 'publications') {
        return {
          update: (...args: unknown[]) => {
            mockPublicationsUpdate(...args);
            interface MockQueryChain {
              eq: (col: string, val: unknown) => MockQueryChain;
              is: (isCol: string, isVal: unknown) => MockQueryChain;
              select: (...sArgs: unknown[]) => MockQueryChain;
              maybeSingle: typeof mockPublicationsMaybeSingle;
            }
            const chain: MockQueryChain = {
              eq: (col: string, val: unknown) => {
                mockPublicationsEq(col, val);
                return chain;
              },
              is: (isCol: string, isVal: unknown) => {
                mockPublicationsIs(isCol, isVal);
                return chain;
              },
              select: (...sArgs: unknown[]) => {
                mockPublicationsSelect(...sArgs);
                return chain;
              },
              maybeSingle: mockPublicationsMaybeSingle,
            };
            return chain;
          },
        };
      }
      if (table === 'users') {
        return {
          select: (...args: unknown[]) => {
            mockUsersSelect(...args);
            return {
              eq: (col: string, val: unknown) => {
                mockUsersEq(col, val);
                return {
                  maybeSingle: mockUsersMaybeSingle,
                };
              },
            };
          },
        };
      }
      return {};
    },
    rpc: mockRpc,
  })),
}));

describe('Newsletter Webhook API Route (/api/webhooks/newsletter)', () => {
  const originalEnv = { ...process.env };
  const WEBHOOK_SECRET = 'valid_webhook_secret_123';

  beforeEach(() => {
    process.env.WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.UNSUBSCRIBE_TOKEN_SECRET = 'valid_token_secret_456';
    process.env.RESEND_API_KEY = 're_test_key_abc';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_key_xyz';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';

    vi.clearAllMocks();

    mockPublicationsMaybeSingle.mockResolvedValue({
      data: {
        id: 'pub-uuid-1',
        title: { gl: 'Título Galego', es: 'Título Español' },
        subtitle: { gl: 'Subtítulo', es: 'Subtítulo' },
        slug: 'slug-test',
        original_language: 'gl',
        type: PUBLICATION_TYPES.ARTICLE,
        author_id: 'author-uuid-1',
      },
      error: null,
    });

    mockUsersMaybeSingle.mockResolvedValue({
      data: { full_name: 'Antón Reixa' },
      error: null,
    });

    mockRpc.mockResolvedValue({
      data: [
        { email: 'lector1@cerna.org', full_name: 'Lector Un' },
        { email: 'lector2@cerna.org', full_name: 'Lector Dous' },
      ],
      error: null,
    });

    mockResendBatchSend.mockResolvedValue({
      data: [{ id: 'email-1' }, { id: 'email-2' }],
      error: null,
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function createRequest(body: unknown, authHeader?: string): NextRequest {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (authHeader !== undefined) {
      headers.set('Authorization', authHeader);
    }
    return new NextRequest('http://localhost:3000/api/webhooks/newsletter', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  }

  it('rejects unauthorized requests with 401 when Authorization header is missing or invalid', async () => {
    const reqNoAuth = createRequest({ record: { id: '1', status: PUBLICATION_STATUSES.PUBLISHED } });
    const resNoAuth = await POST(reqNoAuth);
    expect(resNoAuth.status).toBe(401);

    const reqBadAuth = createRequest({ record: { id: '1', status: PUBLICATION_STATUSES.PUBLISHED } }, 'Bearer wrong_token');
    const resBadAuth = await POST(reqBadAuth);
    expect(resBadAuth.status).toBe(401);
  });

  it('returns 500 without claiming when RESEND_API_KEY or SUPABASE_SERVICE_ROLE_KEY is missing', async () => {
    delete process.env.RESEND_API_KEY;
    const req = createRequest(
      { record: { id: 'pub-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Configuración non dispoñible');
    expect(mockPublicationsUpdate).not.toHaveBeenCalled();
  });

  it('ignores event with 200 if publication is not in published status', async () => {
    const req = createRequest(
      { record: { id: 'pub-1', status: PUBLICATION_STATUSES.DRAFT } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.message).toContain('Non é un evento de publicación activa');
    expect(mockPublicationsUpdate).not.toHaveBeenCalled();
  });

  it('ignores event with 200 if publication has already been notified (newsletter_sent_at set)', async () => {
    const req = createRequest(
      { record: { id: 'pub-1', status: PUBLICATION_STATUSES.PUBLISHED, newsletter_sent_at: '2026-10-24T12:00:00Z' } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.message).toContain('xa foi notificada previamente');
    expect(mockPublicationsUpdate).not.toHaveBeenCalled();
  });

  it('returns 200 when another concurrent worker claimed the publication', async () => {
    mockPublicationsMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const req = createRequest(
      { record: { id: 'pub-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.message).toContain('xa foi reclamada');
  });

  it('resets newsletter_sent_at claim to null and returns 500 when fetching subscribers fails', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'Database query timeout' },
    });

    const req = createRequest(
      { record: { id: 'pub-uuid-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Erro ao obter a lista de subscritores');

    // Claim was initially set
    expect(mockPublicationsUpdate).toHaveBeenCalledTimes(2);
    // Second update resets newsletter_sent_at to null
    expect(mockPublicationsUpdate).toHaveBeenLastCalledWith({ newsletter_sent_at: null });
    expect(mockPublicationsEq).toHaveBeenLastCalledWith('id', 'pub-uuid-1');
  });

  it('resets newsletter_sent_at claim to null and returns non-2xx (500) when all email dispatches fail', async () => {
    mockResendBatchSend.mockResolvedValueOnce({
      data: null,
      error: { message: 'Resend API rate limit exceeded' },
    });

    const req = createRequest(
      { record: { id: 'pub-uuid-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Non se puido enviar ningún correo da newsletter');
    expect(json.successfulDispatches).toBe(0);

    // Released claim
    expect(mockPublicationsUpdate).toHaveBeenCalledTimes(2);
    expect(mockPublicationsUpdate).toHaveBeenLastCalledWith({ newsletter_sent_at: null });
  });

  it('successfully dispatches emails, preserves claim, and returns 200', async () => {
    const req = createRequest(
      { record: { id: 'pub-uuid-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.successfulDispatches).toBe(2);
    expect(json.totalSubscribers).toBe(2);

    // Claim was made and NOT released
    expect(mockPublicationsUpdate).toHaveBeenCalledTimes(1);
    expect(mockResendBatchSend).toHaveBeenCalledTimes(1);
  });

  it('dispatches newsletter cleanly for a Galician-only monolingual publication', async () => {
    mockPublicationsMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'pub-gl-only',
        title: { gl: 'Ensaio Só Galego' },
        subtitle: { gl: 'Subtítulo galego' },
        slug: 'ensaio-so-galego',
        original_language: 'gl',
        type: PUBLICATION_TYPES.ESSAY,
        author_id: 'author-uuid-1',
      },
      error: null,
    });

    const req = createRequest(
      { record: { id: 'pub-gl-only', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockResendBatchSend).toHaveBeenCalledTimes(1);
    const [batch] = mockResendBatchSend.mock.calls[0];
    expect(batch).toHaveLength(2);
    expect(batch[0].subject).toContain('Ensaio Só Galego');
    expect(batch[0].html).toContain('/gl/articulo/ensaio-so-galego');
    expect(batch[0].text).toContain('Subtítulo galego');
  });

  it('dispatches newsletter cleanly for a Spanish-only monolingual publication', async () => {
    mockPublicationsMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'pub-es-only',
        title: { es: 'Ensayo Solo Español' },
        subtitle: { es: 'Subtítulo español' },
        slug: 'ensayo-solo-espanol',
        original_language: 'es',
        type: PUBLICATION_TYPES.ESSAY,
        author_id: 'author-uuid-1',
      },
      error: null,
    });

    const req = createRequest(
      { record: { id: 'pub-es-only', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockResendBatchSend).toHaveBeenCalledTimes(1);
    const [batch] = mockResendBatchSend.mock.calls[0];
    expect(batch).toHaveLength(2);
    expect(batch[0].subject).toContain('Ensayo Solo Español');
    expect(batch[0].html).toContain('/es/articulo/ensayo-solo-espanol');
    expect(batch[0].text).toContain('Subtítulo español');
  });

  it('sanitizes multiline publication titles so Resend does not reject the subject with 422', async () => {
    mockPublicationsMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'ad5283c7-b3e1-4688-961c-63be8a8db14e',
        title: { gl: 'Verwertungsprozess.\nO Mecanismo.' },
        subtitle: { gl: 'A nova novela breve de Alberte Momán' },
        slug: 'verwertungsprozess-o-mecanismo-cr8qmi',
        original_language: 'gl',
        type: PUBLICATION_TYPES.ARTICLE,
        author_id: 'author-uuid-1',
      },
      error: null,
    });

    mockResendBatchSend.mockImplementationOnce(async (batch: Array<{ subject: string }>) => {
      if (batch.some((item) => /[\r\n]/.test(item.subject))) {
        return {
          data: null,
          error: {
            message: 'The `\\n` is not allowed in the `subject` field.',
            name: 'validation_error',
            statusCode: 422,
          },
        };
      }
      return {
        data: batch.map((_, idx) => ({ id: `email-${idx + 1}` })),
        error: null,
      };
    });

    const req = createRequest(
      { record: { id: 'ad5283c7-b3e1-4688-961c-63be8a8db14e', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.successfulDispatches).toBe(2);
    expect(mockPublicationsUpdate).toHaveBeenCalledTimes(1);

    const [batch] = mockResendBatchSend.mock.calls[0];
    expect(batch[0].subject).not.toMatch(/[\r\n]/);
    expect(batch[0].subject).toContain('Verwertungsprozess. O Mecanismo.');
  });

  it('redacts subscriber email PII from Sentry chunkErrors and flushes after releasing claim on total dispatch failure', async () => {
    mockResendBatchSend.mockResolvedValueOnce({
      data: null,
      error: {
        name: 'validation_error',
        statusCode: 422,
        message: 'Invalid recipient lector1@cerna.org in batch payload',
      },
    });

    const req = createRequest(
      { record: { id: 'pub-uuid-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(500);

    // Claim acquired (1) + claim released (2)
    expect(mockPublicationsUpdate).toHaveBeenCalledTimes(2);
    expect(mockPublicationsUpdate).toHaveBeenLastCalledWith({ newsletter_sent_at: null });

    expect(mockSentryCaptureMessage).toHaveBeenCalledTimes(1);
    const [message, context] = mockSentryCaptureMessage.mock.calls[0];
    expect(message).toBe('Newsletter webhook failed to dispatch any emails');
    expect(context).toEqual({
      level: 'error',
      extra: {
        publicationId: 'pub-uuid-1',
        totalSubscribers: 2,
        chunkErrors: [
          {
            chunkIndex: 0,
            name: 'validation_error',
            statusCode: 422,
            message: 'Invalid recipient [redacted-email] in batch payload',
          },
        ],
      },
    });
    expect(JSON.stringify(context)).not.toContain('lector1@cerna.org');
    expect(mockSentryFlush).toHaveBeenCalledWith(2000);
  });

  it('releases claim and captures/flushes Sentry on unhandled exceptions even if Sentry flush throws', async () => {
    mockRpc.mockRejectedValueOnce(new Error('Unexpected RPC crash'));
    mockSentryFlush.mockRejectedValueOnce(new Error('Sentry transport offline'));

    const req = createRequest(
      { record: { id: 'pub-uuid-1', status: PUBLICATION_STATUSES.PUBLISHED } },
      `Bearer ${WEBHOOK_SECRET}`
    );

    const res = await POST(req);
    expect(res.status).toBe(500);
    expect(mockPublicationsUpdate).toHaveBeenCalledTimes(2);
    expect(mockPublicationsUpdate).toHaveBeenLastCalledWith({ newsletter_sent_at: null });
    expect(mockSentryCaptureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Unexpected RPC crash' }),
      { extra: { publicationId: 'pub-uuid-1' } }
    );
    expect(mockSentryFlush).toHaveBeenCalledWith(2000);
  });
});
