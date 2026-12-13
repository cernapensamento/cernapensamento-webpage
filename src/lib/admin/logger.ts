import 'server-only';
import * as Sentry from '@sentry/nextjs';

export type AdminActionStatus = 'success' | 'blocked' | 'error';

export interface AdminActionLogInput {
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  status?: AdminActionStatus;
  metadata?: Record<string, unknown>;
}

const MAX_LOG_ENTITY_ID_LENGTH = 128;

/**
 * Emits a lightweight structured server log and Sentry breadcrumb for every
 * Admin Panel mutation (zero-schema observability per ADR 0004).
 */
export function logAdminAction(input: AdminActionLogInput): void {
  const status: AdminActionStatus = input.status ?? 'success';
  const safeEntityId =
    typeof input.entityId === 'string'
      ? input.entityId.slice(0, MAX_LOG_ENTITY_ID_LENGTH)
      : '';
  const payload = {
    scope: 'admin_action',
    timestamp: new Date().toISOString(),
    actorId: input.actorId,
    action: input.action,
    entityType: input.entityType,
    entityId: safeEntityId,
    status,
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };

  const serialized = JSON.stringify(payload);
  if (status === 'success') {
    console.info(serialized);
  } else {
    console.error(serialized);
  }

  try {
    Sentry.addBreadcrumb({
      category: 'admin.action',
      message: input.action,
      level: status === 'success' ? 'info' : status === 'blocked' ? 'warning' : 'error',
      data: {
        actorId: input.actorId,
        entityType: input.entityType,
        entityId: safeEntityId,
        status,
        ...(input.metadata ?? {}),
      },
    });
  } catch {
    // Never let observability failures disrupt an admin mutation
  }
}
