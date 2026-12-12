import { describe, it, expect, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const isDbTestEnabled = process.env.RUN_DB_TESTS === '1';

describe.skipIf(!isDbTestEnabled)(
  'Admin Publications & Newsletter Dispatches RLS Integration Tests (Local Supabase)',
  () => {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
    const anonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
    const serviceRoleKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const createdPubIds: string[] = [];

    async function createAuthenticatedClient(email: string) {
      const client = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await client.auth.signInWithPassword({
        email,
        password: 'Password123!',
      });
      if (error || !data.user) {
        throw new Error(`Failed to sign in as ${email}: ${error?.message}`);
      }
      return { client, user: data.user };
    }

    afterAll(async () => {
      if (createdPubIds.length > 0) {
        await serviceClient.from('publications').delete().in('id', createdPubIds);
      }
    });

    it('allows admin (publications:read_all) to read all statuses and newsletter_dispatches, while denying founder/member/reader on newsletter_dispatches', async () => {
      const { user: memberUser } = await createAuthenticatedClient('martino.rodriguez@cerna.org');
      const { client: adminClient } = await createAuthenticatedClient('admin@cernapensamento.org');
      const { client: founderClient } = await createAuthenticatedClient('diegoaraujo@cernapensamento.org');
      const { client: readerClient } = await createAuthenticatedClient('lector@cerna.org');

      const ts = Date.now();
      const { data: pubs, error: insertErr } = await serviceClient
        .from('publications')
        .insert([
          {
            author_id: memberUser.id,
            slug: `rls-t02-draft-${ts}`,
            status: 'draft',
            type: 'article',
            title: { gl: 'Borrador RLS T02' },
            content: { gl: '<p>Contido</p>' },
          },
          {
            author_id: memberUser.id,
            slug: `rls-t02-review-${ts}`,
            status: 'in_review',
            type: 'article',
            title: { gl: 'Revision RLS T02' },
            content: { gl: '<p>Contido</p>' },
          },
          {
            author_id: memberUser.id,
            slug: `rls-t02-pub-${ts}`,
            status: 'published',
            type: 'article',
            title: { gl: 'Publicado RLS T02' },
            content: { gl: '<p>Contido</p>' },
          },
        ])
        .select('id, status');

      expect(insertErr).toBeNull();
      expect(pubs).toHaveLength(3);
      for (const p of pubs ?? []) {
        createdPubIds.push(p.id);
      }

      const publishedId = pubs!.find((p) => p.status === 'published')!.id;

      // Inserting a published publication triggers trigger_publication_published_newsletter,
      // automatically creating a newsletter_dispatches row (attempts = 1).

      // Admin sees all 3 publications across every status
      const { data: adminPubs, error: adminPubErr } = await adminClient
        .from('publications')
        .select('id, status')
        .in('id', createdPubIds);
      expect(adminPubErr).toBeNull();
      expect(adminPubs).toHaveLength(3);

      // Admin sees trigger-created newsletter_dispatches row
      const { data: adminDispatch, error: adminDispErr } = await adminClient
        .from('newsletter_dispatches')
        .select('publication_id, status, attempts, last_status_code')
        .eq('publication_id', publishedId);
      expect(adminDispErr).toBeNull();
      expect(adminDispatch).toHaveLength(1);
      expect(adminDispatch?.[0]?.publication_id).toBe(publishedId);
      expect(adminDispatch?.[0]?.attempts).toBe(1);

      // Selecting request_id is rejected at the PostgreSQL column-privilege boundary
      const { error: requestIdErr } = await adminClient
        .from('newsletter_dispatches')
        .select('publication_id, request_id')
        .eq('publication_id', publishedId);
      expect(requestIdErr).not.toBeNull();
      expect(requestIdErr?.code).toBe('42501');

      // Founder (no publications:read_all) sees 0 newsletter_dispatches rows
      const { data: founderDispatch, error: founderDispErr } = await founderClient
        .from('newsletter_dispatches')
        .select('publication_id, status')
        .eq('publication_id', publishedId);
      expect(founderDispErr).toBeNull();
      expect(founderDispatch).toEqual([]);

      // Reader sees only the published publication and 0 newsletter_dispatches rows
      const { data: readerPubs } = await readerClient
        .from('publications')
        .select('id, status')
        .in('id', createdPubIds);
      expect(readerPubs).toHaveLength(1);
      expect(readerPubs?.[0]?.status).toBe('published');

      const { data: readerDispatch } = await readerClient
        .from('newsletter_dispatches')
        .select('publication_id')
        .eq('publication_id', publishedId);
      expect(readerDispatch).toEqual([]);
    });
  }
);
