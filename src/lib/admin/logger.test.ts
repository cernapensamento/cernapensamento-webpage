import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAddBreadcrumb = vi.fn();

vi.mock('@sentry/nextjs', () => ({
  addBreadcrumb: mockAddBreadcrumb,
}));

describe('logAdminAction structured server/Sentry logger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emits structured server JSON log and Sentry breadcrumb with actorId, action, entityType, and entityId', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { logAdminAction } = await import('./logger');

    logAdminAction({
      actorId: 'admin-123',
      action: 'users.assign_role',
      entityType: 'user',
      entityId: 'user-456',
      metadata: { role: 'member' },
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(infoSpy.mock.calls[0][0] as string);
    expect(logged).toMatchObject({
      scope: 'admin_action',
      actorId: 'admin-123',
      action: 'users.assign_role',
      entityType: 'user',
      entityId: 'user-456',
      status: 'success',
      metadata: { role: 'member' },
    });
    expect(typeof logged.timestamp).toBe('string');

    expect(mockAddBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'admin.action',
        level: 'info',
        message: 'users.assign_role',
        data: expect.objectContaining({
          actorId: 'admin-123',
          entityType: 'user',
          entityId: 'user-456',
          status: 'success',
        }),
      })
    );

    infoSpy.mockRestore();
  });

  it('logs error status via console.error and warning Sentry level', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { logAdminAction } = await import('./logger');

    logAdminAction({
      actorId: 'admin-123',
      action: 'users.delete',
      entityType: 'user',
      entityId: 'user-789',
      status: 'blocked',
      metadata: { reason: 'has_publications' },
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(mockAddBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warning',
        message: 'users.delete',
      })
    );

    errorSpy.mockRestore();
  });

  it('truncates oversized entityId values to 128 characters in both logs and Sentry breadcrumbs', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { logAdminAction } = await import('./logger');
    const hugeEntityId = 'x'.repeat(500);

    logAdminAction({
      actorId: 'admin-123',
      action: 'publication.delete',
      entityType: 'publication',
      entityId: hugeEntityId,
    });

    const logged = JSON.parse(infoSpy.mock.calls[0][0] as string);
    expect(logged.entityId).toHaveLength(128);
    expect(mockAddBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityId: 'x'.repeat(128),
        }),
      })
    );

    infoSpy.mockRestore();
  });
});
