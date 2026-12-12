import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DB_RPCS, USER_ROLES } from '../schema';
import { MAX_PAGE_SIZE } from '@/lib/admin/searchParams';
import { countUserPublications, getAdminUsers, isLastAdminUser } from './adminUsers';

function createMockRpcClient(response: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(response);
  return {
    client: { rpc } as unknown as SupabaseClient,
    rpc,
  };
}

describe('getAdminUsers DAL query', () => {
  it('invokes admin_list_users with clamped pageSize, offset, trimmed search, role, and newsletter filter', async () => {
    const { client, rpc } = createMockRpcClient({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          full_name: 'Ana Admin',
          slug: 'ana-admin',
          avatar_url: 'https://cdn.example/avatar.webp',
          newsletter_subscribed: true,
          email: 'ana@cernapensamento.org',
          created_at: '2026-01-10T10:00:00Z',
          last_sign_in_at: '2026-03-01T12:00:00Z',
          email_confirmed_at: '2026-01-10T10:05:00Z',
          roles: ['reader', 'admin', 'unknown_role', 'founder'],
          draft_count: 2,
          in_review_count: 1,
          published_count: 5,
          comments_count: 9,
          total_count: '42',
        },
      ],
      error: null,
    });

    const result = await getAdminUsers(
      {
        search: '  ana%  ',
        role: USER_ROLES.ADMIN,
        newsletterSubscribed: true,
        page: 2,
        pageSize: 500, // exceeds MAX_PAGE_SIZE
      },
      client
    );

    expect(rpc).toHaveBeenCalledWith(DB_RPCS.ADMIN_LIST_USERS, {
      p_search: 'ana%',
      p_role: USER_ROLES.ADMIN,
      p_newsletter_subscribed: true,
      p_limit: MAX_PAGE_SIZE,
      p_offset: MAX_PAGE_SIZE,
    });

    expect(result.totalCount).toBe(42);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(MAX_PAGE_SIZE);
    expect(result.totalPages).toBe(1);
    expect(result.items).toEqual([
      {
        id: '11111111-1111-4111-8111-111111111111',
        full_name: 'Ana Admin',
        slug: 'ana-admin',
        avatar_url: 'https://cdn.example/avatar.webp',
        newsletter_subscribed: true,
        email: 'ana@cernapensamento.org',
        created_at: '2026-01-10T10:00:00Z',
        last_sign_in_at: '2026-03-01T12:00:00Z',
        email_confirmed_at: '2026-01-10T10:05:00Z',
        roles: [USER_ROLES.ADMIN, USER_ROLES.FOUNDER, USER_ROLES.READER],
        draft_count: 2,
        in_review_count: 1,
        published_count: 5,
        comments_count: 9,
      },
    ]);
  });

  it('ignores invalid role filters and defaults to 25 per page', async () => {
    const { client, rpc } = createMockRpcClient({ data: [], error: null });

    const result = await getAdminUsers(
      {
        search: '   ',
        role: 'superadmin' as never,
        page: 0,
      },
      client
    );

    expect(rpc).toHaveBeenCalledWith(DB_RPCS.ADMIN_LIST_USERS, {
      p_search: null,
      p_role: null,
      p_newsletter_subscribed: null,
      p_limit: 25,
      p_offset: 0,
    });
    expect(result).toEqual({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
  });

  it('fails closed with an empty result when the RPC returns an error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = createMockRpcClient({
      data: null,
      error: { message: 'Forbidden: missing users:read permission.', code: '42501' },
    });

    const result = await getAdminUsers({ page: 1 }, client);
    expect(result).toEqual({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
    warnSpy.mockRestore();
  });
});

describe('countUserPublications DAL query', () => {
  it('invokes admin_count_user_publications RPC and parses numeric count', async () => {
    const { client, rpc } = createMockRpcClient({ data: '3', error: null });
    const targetId = '22222222-2222-4222-8222-222222222222';

    const result = await countUserPublications(targetId, client);

    expect(rpc).toHaveBeenCalledWith(DB_RPCS.ADMIN_COUNT_USER_PUBLICATIONS, {
      target_user_id: targetId,
    });
    expect(result).toEqual({ count: 3, error: null });
  });

  it('surfaces RPC permission error without swallowing it', async () => {
    const rpcError = { message: 'Permission denied: users:delete required', code: '42501' };
    const { client } = createMockRpcClient({ data: null, error: rpcError });

    const result = await countUserPublications('22222222-2222-4222-8222-222222222222', client);

    expect(result).toEqual({ count: 0, error: rpcError });
  });
});

describe('isLastAdminUser DAL query', () => {
  it('invokes admin_is_last_admin RPC and returns boolean result', async () => {
    const { client, rpc } = createMockRpcClient({ data: true, error: null });
    const targetId = '22222222-2222-4222-8222-222222222222';

    const result = await isLastAdminUser(targetId, client);

    expect(rpc).toHaveBeenCalledWith(DB_RPCS.ADMIN_IS_LAST_ADMIN, {
      target_user_id: targetId,
    });
    expect(result).toEqual({ isLastAdmin: true, error: null });
  });

  it('surfaces RPC permission error without swallowing it', async () => {
    const rpcError = { message: 'Permission denied: users:delete required', code: '42501' };
    const { client } = createMockRpcClient({ data: null, error: rpcError });

    const result = await isLastAdminUser('22222222-2222-4222-8222-222222222222', client);

    expect(result).toEqual({ isLastAdmin: false, error: rpcError });
  });
});
