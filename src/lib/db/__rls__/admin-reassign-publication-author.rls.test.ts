import { describe, it, expect, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import {
  DB_RPCS,
  DB_TABLES,
  PUBLICATION_COLS,
  PUBLICATION_STATUSES,
  PUBLICATION_TYPES,
} from '../schema';

const isDbTestEnabled = process.env.RUN_DB_TESTS === '1';

describe.skipIf(!isDbTestEnabled)(
  'Admin Publication Author Reassignment RPC & Column Privileges (Local Supabase)',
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
        await serviceClient
          .from(DB_TABLES.PUBLICATIONS)
          .delete()
          .in(PUBLICATION_COLS.ID, createdPubIds);
      }
    });

    it('blocks direct UPDATE(author_id), rejects unauthorized callers & ineligible targets, and allows authorized reassignment', async () => {
      const { client: adminClient } = await createAuthenticatedClient('admin@cernapensamento.org');
      const { client: founderClient } = await createAuthenticatedClient(
        'diegoaraujo@cernapensamento.org'
      );
      const { client: memberClient, user: memberUser } = await createAuthenticatedClient(
        'martino.rodriguez@cerna.org'
      );
      const { user: guestUser } = await createAuthenticatedClient('lucia.vazquez@cerna.org');
      const { client: readerClient, user: readerUser } = await createAuthenticatedClient(
        'lector@cerna.org'
      );

      const ts = Date.now();
      const { data: pub, error: insertErr } = await serviceClient
        .from(DB_TABLES.PUBLICATIONS)
        .insert({
          [PUBLICATION_COLS.AUTHOR_ID]: memberUser.id,
          [PUBLICATION_COLS.SLUG]: `rls-t03-reassign-${ts}`,
          [PUBLICATION_COLS.STATUS]: PUBLICATION_STATUSES.DRAFT,
          [PUBLICATION_COLS.TYPE]: PUBLICATION_TYPES.ARTICLE,
          [PUBLICATION_COLS.TITLE]: { gl: 'Borrador RLS T03' },
          [PUBLICATION_COLS.CONTENT]: { gl: '<p>Contido T03</p>' },
        })
        .select(`${PUBLICATION_COLS.ID}, ${PUBLICATION_COLS.SLUG}, ${PUBLICATION_COLS.AUTHOR_ID}`)
        .single();

      expect(insertErr).toBeNull();
      expect(pub).toBeTruthy();
      createdPubIds.push(pub!.id);

      // 1. Direct UPDATE(author_id) as admin must fail due to revoked column privilege
      const { error: directUpdateErr } = await adminClient
        .from(DB_TABLES.PUBLICATIONS)
        .update({ [PUBLICATION_COLS.AUTHOR_ID]: guestUser.id })
        .eq(PUBLICATION_COLS.ID, pub!.id);
      expect(directUpdateErr).not.toBeNull();

      // 2. Unauthorized callers (founder without admin:access, member, reader) cannot invoke reassign_publication_author
      const { error: founderRpcErr } = await founderClient.rpc(
        DB_RPCS.REASSIGN_PUBLICATION_AUTHOR,
        {
          p_publication_id: pub!.id,
          p_new_author_id: guestUser.id,
        }
      );
      expect(founderRpcErr).not.toBeNull();
      expect(founderRpcErr?.code).toBe('42501');

      const { error: memberRpcErr } = await memberClient.rpc(
        DB_RPCS.REASSIGN_PUBLICATION_AUTHOR,
        {
          p_publication_id: pub!.id,
          p_new_author_id: guestUser.id,
        }
      );
      expect(memberRpcErr).not.toBeNull();
      expect(memberRpcErr?.code).toBe('42501');

      const { error: readerRpcErr } = await readerClient.rpc(
        DB_RPCS.REASSIGN_PUBLICATION_AUTHOR,
        {
          p_publication_id: pub!.id,
          p_new_author_id: guestUser.id,
        }
      );
      expect(readerRpcErr).not.toBeNull();
      expect(readerRpcErr?.code).toBe('42501');

      // 3. Admin cannot reassign to reader (lacks publications:create)
      const { error: ineligibleErr } = await adminClient.rpc(
        DB_RPCS.REASSIGN_PUBLICATION_AUTHOR,
        {
          p_publication_id: pub!.id,
          p_new_author_id: readerUser.id,
        }
      );
      expect(ineligibleErr).not.toBeNull();
      expect(ineligibleErr?.code).toBe('22023');

      // 4. Admin can reassign to eligible guest author (holds publications:create)
      const { data: reassigned, error: reassignErr } = await adminClient.rpc(
        DB_RPCS.REASSIGN_PUBLICATION_AUTHOR,
        {
          p_publication_id: pub!.id,
          p_new_author_id: guestUser.id,
        }
      );
      expect(reassignErr).toBeNull();
      const row = Array.isArray(reassigned) ? reassigned[0] : reassigned;
      expect(row).toEqual(
        expect.objectContaining({
          publication_id: pub!.id,
          previous_author_id: memberUser.id,
          new_author_id: guestUser.id,
          slug: pub!.slug,
        })
      );

      // Verify persisted author_id
      const { data: updatedPub } = await serviceClient
        .from(DB_TABLES.PUBLICATIONS)
        .select(PUBLICATION_COLS.AUTHOR_ID)
        .eq(PUBLICATION_COLS.ID, pub!.id)
        .single();
      expect(updatedPub?.author_id).toBe(guestUser.id);
    });
  }
);
