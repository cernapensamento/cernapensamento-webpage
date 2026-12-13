import {
  PERMISSIONS,
  hasAnyPermission,
  hasPermission,
  type PermissionValue,
} from '@/lib/db/schema';
import { resolveLocale } from '@/i18n-config';

export const ADMIN_SECTIONS = {
  PUBLICATIONS: 'publications',
  USERS: 'users',
  TAGS: 'tags',
  COMMENTS: 'comments',
  STORAGE: 'storage',
} as const;

export type AdminSectionId = (typeof ADMIN_SECTIONS)[keyof typeof ADMIN_SECTIONS];

export interface AdminSectionConfig {
  readonly id: AdminSectionId;
  readonly segment: AdminSectionId;
  readonly icon: string;
  readonly requiredAnyPermissions: readonly PermissionValue[];
}

/**
 * Canonical tab & landing-redirect order for the Admin Panel v1:
 * Publications -> Users -> Tags -> Comments -> Storage.
 */
export const ADMIN_SECTION_CONFIGS: readonly AdminSectionConfig[] = [
  {
    id: ADMIN_SECTIONS.PUBLICATIONS,
    segment: ADMIN_SECTIONS.PUBLICATIONS,
    icon: 'article',
    requiredAnyPermissions: [PERMISSIONS.PUBLICATIONS_READ_ALL],
  },
  {
    id: ADMIN_SECTIONS.USERS,
    segment: ADMIN_SECTIONS.USERS,
    icon: 'group',
    requiredAnyPermissions: [PERMISSIONS.USERS_READ],
  },
  {
    id: ADMIN_SECTIONS.TAGS,
    segment: ADMIN_SECTIONS.TAGS,
    icon: 'sell',
    requiredAnyPermissions: [
      PERMISSIONS.TAGS_CREATE,
      PERMISSIONS.TAGS_UPDATE,
      PERMISSIONS.TAGS_DELETE,
    ],
  },
  {
    id: ADMIN_SECTIONS.COMMENTS,
    segment: ADMIN_SECTIONS.COMMENTS,
    icon: 'chat_bubble',
    requiredAnyPermissions: [PERMISSIONS.COMMENTS_DELETE_ANY],
  },
  {
    id: ADMIN_SECTIONS.STORAGE,
    segment: ADMIN_SECTIONS.STORAGE,
    icon: 'hard_drive',
    requiredAnyPermissions: [PERMISSIONS.STORAGE_READ],
  },
] as const;

const SECTION_CONFIG_BY_ID: Readonly<Record<AdminSectionId, AdminSectionConfig>> =
  Object.fromEntries(ADMIN_SECTION_CONFIGS.map((cfg) => [cfg.id, cfg])) as Record<
    AdminSectionId,
    AdminSectionConfig
  >;

/**
 * Checks whether a permission set satisfies the entry gate for a given Admin Panel section.
 */
export function canAccessAdminSection(
  permissions: readonly (PermissionValue | string)[] | null | undefined,
  sectionId: AdminSectionId
): boolean {
  const config = SECTION_CONFIG_BY_ID[sectionId];
  if (!config) return false;
  if (config.requiredAnyPermissions.length === 1) {
    return hasPermission(permissions, config.requiredAnyPermissions[0]);
  }
  return hasAnyPermission(permissions, config.requiredAnyPermissions);
}

/**
 * Returns the ordered list of Admin Panel sections the caller is permitted to access.
 */
export function getPermittedAdminSections(
  permissions: readonly (PermissionValue | string)[] | null | undefined
): AdminSectionId[] {
  return ADMIN_SECTION_CONFIGS.filter((cfg) =>
    canAccessAdminSection(permissions, cfg.id)
  ).map((cfg) => cfg.id);
}

/**
 * Returns the localized path for a specific Admin Panel section.
 */
export function buildAdminSectionPath(lang: string, sectionId: AdminSectionId): string {
  const locale = resolveLocale(lang);
  return `/${locale}/admin/${sectionId}`;
}

/**
 * Resolves the first permitted Admin Panel section path in canonical tab order,
 * or null if the user holds zero matching section-entry permissions.
 */
export function resolveFirstPermittedAdminPath(
  permissions: readonly (PermissionValue | string)[] | null | undefined,
  lang: string
): string | null {
  const permitted = getPermittedAdminSections(permissions);
  if (permitted.length === 0) return null;
  return buildAdminSectionPath(lang, permitted[0]);
}
