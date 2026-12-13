import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDictionaryClient } from '@/dictionaries/client';
import { USER_ROLES } from '@/lib/db/schema';
import type { AdminUserListItem } from '@/lib/db/types';
import AdminUsersTable from './AdminUsersTable';

const mockReplace = vi.fn();
const mockRefresh = vi.fn();
let mockPathname = '/gl/admin/users';
let mockSearchParams = new URLSearchParams('');

const mockGrantUserRoleAction = vi.fn();
const mockRevokeUserRoleAction = vi.fn();
const mockDeleteUserAction = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ replace: mockReplace, refresh: mockRefresh }),
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/actions/admin/users', () => ({
  grantUserRoleAction: (...args: unknown[]) => mockGrantUserRoleAction(...args),
  revokeUserRoleAction: (...args: unknown[]) => mockRevokeUserRoleAction(...args),
  deleteUserAction: (...args: unknown[]) => mockDeleteUserAction(...args),
}));

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TARGET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SINGLE_ROLE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const SAMPLE_USERS: AdminUserListItem[] = [
  {
    id: ACTOR_ID,
    full_name: 'Ana Administradora',
    slug: 'ana-administradora',
    avatar_url: null,
    newsletter_subscribed: true,
    email: 'admin@cernapensamento.org',
    created_at: '2026-01-05T10:00:00Z',
    last_sign_in_at: '2026-03-10T14:30:00Z',
    email_confirmed_at: '2026-01-05T10:05:00Z',
    roles: [USER_ROLES.ADMIN, USER_ROLES.FOUNDER],
    draft_count: 1,
    in_review_count: 2,
    published_count: 7,
    comments_count: 4,
  },
  {
    id: TARGET_ID,
    full_name: 'Martiño Rodríguez',
    slug: 'martino-rodriguez',
    avatar_url: 'https://cdn.example/martino.webp',
    newsletter_subscribed: false,
    email: 'martino@cernapensamento.org',
    created_at: '2026-02-01T09:00:00Z',
    last_sign_in_at: '2026-03-08T11:00:00Z',
    email_confirmed_at: '2026-02-01T09:15:00Z',
    roles: [USER_ROLES.MEMBER, USER_ROLES.READER],
    draft_count: 3,
    in_review_count: 1,
    published_count: 4,
    comments_count: 12,
  },
  {
    id: SINGLE_ROLE_ID,
    full_name: 'Lucía Lectora',
    slug: null,
    avatar_url: null,
    newsletter_subscribed: true,
    email: 'lucia@cernapensamento.org',
    created_at: '2026-02-15T08:00:00Z',
    last_sign_in_at: null,
    email_confirmed_at: null,
    roles: [USER_ROLES.READER],
    draft_count: 0,
    in_review_count: 0,
    published_count: 0,
    comments_count: 1,
  },
];

describe('AdminUsersTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname = '/gl/admin/users';
    mockSearchParams = new URLSearchParams('');
  });

  it('reveals inline account details (auth dates, publication breakdown, author link) on clicking user name with zero extra server calls', async () => {
    const user = userEvent.setup();
    const glDict = getDictionaryClient('gl');

    render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: SAMPLE_USERS,
          totalCount: SAMPLE_USERS.length,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole
        canRevokeRole
      />
    );

    expect(screen.queryByText(glDict.admin.users.details.viewAuthorProfile)).not.toBeInTheDocument();

    const nameButton = screen.getByRole('button', { name: 'Martiño Rodríguez' });
    await user.click(nameButton);

    expect(screen.getByText(glDict.admin.users.details.createdAt)).toBeInTheDocument();
    expect(screen.getByText(glDict.admin.users.details.lastSignInAt)).toBeInTheDocument();
    expect(screen.getByText(glDict.admin.users.details.emailConfirmedAt)).toBeInTheDocument();
    expect(screen.getByText('4 / 1 / 3')).toBeInTheDocument();

    const authorLink = screen.getByRole('link', {
      name: glDict.admin.users.details.viewAuthorProfile,
    });
    expect(authorLink).toHaveAttribute('href', '/gl/autor/martino-rodriguez');

    expect(mockGrantUserRoleAction).not.toHaveBeenCalled();
    expect(mockRevokeUserRoleAction).not.toHaveBeenCalled();
  });

  it('opens a confirmation modal naming target user and exact role when granting via + trigger', async () => {
    const user = userEvent.setup();
    const glDict = getDictionaryClient('gl');
    mockGrantUserRoleAction.mockResolvedValue({
      success: true,
      roles: [USER_ROLES.FOUNDER, USER_ROLES.MEMBER, USER_ROLES.READER],
    });

    render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: SAMPLE_USERS,
          totalCount: SAMPLE_USERS.length,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole
        canRevokeRole
      />
    );

    const addRoleBtn = screen.getByRole('button', {
      name: glDict.admin.users.roleManagement.addRoleAria.replace('{name}', 'Martiño Rodríguez'),
    });
    await user.click(addRoleBtn);

    const founderOption = screen.getByRole('menuitem', {
      name: glDict.admin.users.roles.founder,
    });
    await user.click(founderOption);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Martiño Rodríguez');
    expect(dialog).toHaveTextContent('martino@cernapensamento.org');
    expect(dialog).toHaveTextContent(glDict.admin.users.roles.founder);

    const confirmBtn = within(dialog).getByRole('button', {
      name: glDict.admin.users.roleManagement.grantConfirm,
    });
    await user.click(confirmBtn);

    expect(mockGrantUserRoleAction).toHaveBeenCalledWith({
      targetUserId: TARGET_ID,
      role: USER_ROLES.FOUNDER,
      lang: 'gl',
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('opens a confirmation modal when revoking a role chip and blocks self-demotion & last-role revocations', async () => {
    const user = userEvent.setup();
    const glDict = getDictionaryClient('gl');
    mockRevokeUserRoleAction.mockResolvedValue({
      success: true,
      roles: [USER_ROLES.READER],
    });

    render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: SAMPLE_USERS,
          totalCount: SAMPLE_USERS.length,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole
        canRevokeRole
      />
    );

    // 1. Valid revoke on Martiño (has 2 roles)
    const revokeMemberBtn = screen.getByRole('button', {
      name: glDict.admin.users.roleManagement.revokeRoleAria
        .replace('{role}', glDict.admin.users.roles.member)
        .replace('{name}', 'Martiño Rodríguez'),
    });
    await user.click(revokeMemberBtn);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Martiño Rodríguez');
    expect(dialog).toHaveTextContent(glDict.admin.users.roles.member);

    await user.click(
      within(dialog).getByRole('button', {
        name: glDict.admin.users.roleManagement.revokeConfirm,
      })
    );

    expect(mockRevokeUserRoleAction).toHaveBeenCalledWith({
      targetUserId: TARGET_ID,
      role: USER_ROLES.MEMBER,
      lang: 'gl',
    });

    // 2. Blocked self-demotion on current actor's admin chip
    const selfAdminBtn = screen.getByRole('button', {
      name: glDict.admin.users.roleManagement.revokeRoleAria
        .replace('{role}', glDict.admin.users.roles.admin)
        .replace('{name}', 'Ana Administradora'),
    });
    await user.click(selfAdminBtn);

    const selfBlockedDialog = screen.getByRole('dialog');
    expect(selfBlockedDialog).toHaveTextContent(glDict.admin.users.errors.selfDemotionBlocked);
    await user.click(within(selfBlockedDialog).getByRole('button', { name: glDict.admin.modal.close }));

    // 3. Blocked last-role revocation on Lucía (only 1 role)
    const lastRoleBtn = screen.getByRole('button', {
      name: glDict.admin.users.roleManagement.revokeRoleAria
        .replace('{role}', glDict.admin.users.roles.reader)
        .replace('{name}', 'Lucía Lectora'),
    });
    await user.click(lastRoleBtn);

    const lastRoleDialog = screen.getByRole('dialog');
    expect(lastRoleDialog).toHaveTextContent(glDict.admin.users.errors.lastRoleBlocked);
  });

  it('hides interactive role controls when caller lacks assign/revoke permissions and shows out-of-range fallback', () => {
    const glDict = getDictionaryClient('gl');
    const { rerender } = render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: [SAMPLE_USERS[1]],
          totalCount: 1,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole={false}
        canRevokeRole={false}
      />
    );

    expect(
      screen.queryByRole('button', {
        name: glDict.admin.users.roleManagement.addRoleAria.replace('{name}', 'Martiño Rodríguez'),
      })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: glDict.admin.users.roleManagement.revokeRoleAria
          .replace('{role}', glDict.admin.users.roles.member)
          .replace('{name}', 'Martiño Rodríguez'),
      })
    ).not.toBeInTheDocument();

    rerender(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: [],
          totalCount: 10,
          page: 5,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole={false}
        canRevokeRole={false}
      />
    );

    expect(screen.getByText(glDict.admin.pagination.outOfRange)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: glDict.admin.pagination.backToFirstPage })
    ).toHaveAttribute('href', '/gl/admin/users');
  });

  it('opens typed-email confirmation modal for an eligible 0-publication user showing roles and comment count, and deletes on exact email match', async () => {
    const user = userEvent.setup();
    const glDict = getDictionaryClient('gl');
    mockDeleteUserAction.mockResolvedValue({ success: true });

    render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: SAMPLE_USERS,
          totalCount: SAMPLE_USERS.length,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole
        canRevokeRole
        canDeleteUser
        adminCount={1}
      />
    );

    const deleteLuciaBtn = screen.getByRole('button', {
      name: glDict.admin.users.deleteActionAria.replace('{name}', 'Lucía Lectora'),
    });
    await user.click(deleteLuciaBtn);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(glDict.admin.users.deleteModal.rolesLabel);
    expect(dialog).toHaveTextContent(glDict.admin.users.roles.reader);
    expect(dialog).toHaveTextContent(glDict.admin.users.deleteModal.commentsLabel);
    expect(dialog).toHaveTextContent('1');

    const confirmBtn = within(dialog).getByRole('button', {
      name: glDict.admin.users.deleteModal.confirmLabel,
    });
    expect(confirmBtn).toBeDisabled();

    const emailInput = within(dialog).getByRole('textbox');
    await user.type(emailInput, 'wrong@cernapensamento.org');
    expect(confirmBtn).toBeDisabled();

    await user.clear(emailInput);
    await user.type(emailInput, 'lucia@cernapensamento.org');
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);

    expect(mockDeleteUserAction).toHaveBeenCalledWith({
      targetUserId: SINGLE_ROLE_ID,
      lang: 'gl',
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('shows blocked modal states without submission for self-deletion, users with publications, and last admin', async () => {
    const user = userEvent.setup();
    const glDict = getDictionaryClient('gl');

    const OTHER_ADMIN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const lastAdminItem: AdminUserListItem = {
      id: OTHER_ADMIN_ID,
      full_name: 'Última Admin',
      slug: null,
      avatar_url: null,
      newsletter_subscribed: false,
      email: 'ultima@cernapensamento.org',
      created_at: '2026-01-01T00:00:00Z',
      last_sign_in_at: null,
      email_confirmed_at: null,
      roles: [USER_ROLES.ADMIN],
      draft_count: 0,
      in_review_count: 0,
      published_count: 0,
      comments_count: 0,
    };

    render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: [...SAMPLE_USERS, lastAdminItem],
          totalCount: SAMPLE_USERS.length + 1,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole={false}
        canRevokeRole={false}
        canDeleteUser
        adminCount={1}
      />
    );

    // 1. Self-deletion blocked
    await user.click(
      screen.getByRole('button', {
        name: glDict.admin.users.deleteActionAria.replace('{name}', 'Ana Administradora'),
      })
    );
    let dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(glDict.admin.users.deleteErrors.selfDeletionBlocked);
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: glDict.admin.modal.close }));

    // 2. Publications exist blocked (Martiño has 3 + 1 + 4 = 8 publications)
    await user.click(
      screen.getByRole('button', {
        name: glDict.admin.users.deleteActionAria.replace('{name}', 'Martiño Rodríguez'),
      })
    );
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      glDict.admin.users.deleteErrors.hasPublicationsBlocked.replace('{count}', '8')
    );
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: glDict.admin.modal.close }));

    // 3. Last admin blocked (0 publications, not self, but adminCount === 1)
    await user.click(
      screen.getByRole('button', {
        name: glDict.admin.users.deleteActionAria.replace('{name}', 'Última Admin'),
      })
    );
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(glDict.admin.users.deleteErrors.lastAdminBlocked);
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(mockDeleteUserAction).not.toHaveBeenCalled();
  });

  it('hides Delete action buttons when canDeleteUser is false', () => {
    const glDict = getDictionaryClient('gl');
    render(
      <AdminUsersTable
        lang="gl"
        usersResult={{
          items: [SAMPLE_USERS[2]],
          totalCount: 1,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }}
        currentUserId={ACTOR_ID}
        canAssignRole={false}
        canRevokeRole={false}
        canDeleteUser={false}
      />
    );

    expect(
      screen.queryByRole('button', {
        name: glDict.admin.users.deleteActionAria.replace('{name}', 'Lucía Lectora'),
      })
    ).not.toBeInTheDocument();
  });
});
