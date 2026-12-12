import { describe, it, expect } from 'vitest';
import { PERMISSIONS } from '@/lib/db/schema';
import {
  ADMIN_SECTIONS,
  ADMIN_SECTION_CONFIGS,
  canAccessAdminSection,
  getPermittedAdminSections,
  resolveFirstPermittedAdminPath,
} from './navigation';

describe('Admin section navigation & permission gating', () => {
  it('defines sections in canonical tab order: publications -> users -> tags -> comments -> storage', () => {
    expect(ADMIN_SECTION_CONFIGS.map((s) => s.id)).toEqual([
      ADMIN_SECTIONS.PUBLICATIONS,
      ADMIN_SECTIONS.USERS,
      ADMIN_SECTIONS.TAGS,
      ADMIN_SECTIONS.COMMENTS,
      ADMIN_SECTIONS.STORAGE,
    ]);
  });

  it('evaluates each section gate accurately (including tags:* OR semantics)', () => {
    expect(canAccessAdminSection([PERMISSIONS.PUBLICATIONS_READ_ALL], ADMIN_SECTIONS.PUBLICATIONS)).toBe(true);
    expect(canAccessAdminSection([PERMISSIONS.PUBLICATIONS_PUBLISH], ADMIN_SECTIONS.PUBLICATIONS)).toBe(false);

    expect(canAccessAdminSection([PERMISSIONS.USERS_READ], ADMIN_SECTIONS.USERS)).toBe(true);
    expect(canAccessAdminSection([PERMISSIONS.USERS_ASSIGN_ROLE], ADMIN_SECTIONS.USERS)).toBe(false);

    expect(canAccessAdminSection([PERMISSIONS.TAGS_CREATE], ADMIN_SECTIONS.TAGS)).toBe(true);
    expect(canAccessAdminSection([PERMISSIONS.TAGS_UPDATE], ADMIN_SECTIONS.TAGS)).toBe(true);
    expect(canAccessAdminSection([PERMISSIONS.TAGS_DELETE], ADMIN_SECTIONS.TAGS)).toBe(true);
    expect(canAccessAdminSection([PERMISSIONS.ADMIN_ACCESS], ADMIN_SECTIONS.TAGS)).toBe(false);

    expect(canAccessAdminSection([PERMISSIONS.COMMENTS_DELETE_ANY], ADMIN_SECTIONS.COMMENTS)).toBe(true);
    expect(canAccessAdminSection([PERMISSIONS.STORAGE_READ], ADMIN_SECTIONS.STORAGE)).toBe(true);
  });

  it('resolves first permitted landing path in canonical priority order and returns null when zero sections match', () => {
    expect(
      resolveFirstPermittedAdminPath(
        [
          PERMISSIONS.ADMIN_ACCESS,
          PERMISSIONS.STORAGE_READ,
          PERMISSIONS.COMMENTS_DELETE_ANY,
          PERMISSIONS.TAGS_UPDATE,
          PERMISSIONS.USERS_READ,
          PERMISSIONS.PUBLICATIONS_READ_ALL,
        ],
        'gl'
      )
    ).toBe('/gl/admin/publications');

    expect(
      resolveFirstPermittedAdminPath(
        [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.USERS_READ, PERMISSIONS.STORAGE_READ],
        'es'
      )
    ).toBe('/es/admin/users');

    expect(
      resolveFirstPermittedAdminPath(
        [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.TAGS_DELETE, PERMISSIONS.COMMENTS_DELETE_ANY],
        'gl'
      )
    ).toBe('/gl/admin/tags');

    expect(
      resolveFirstPermittedAdminPath(
        [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.COMMENTS_DELETE_ANY, PERMISSIONS.STORAGE_READ],
        'es'
      )
    ).toBe('/es/admin/comments');

    expect(
      resolveFirstPermittedAdminPath([PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.STORAGE_READ], 'gl')
    ).toBe('/gl/admin/storage');

    expect(resolveFirstPermittedAdminPath([PERMISSIONS.ADMIN_ACCESS], 'gl')).toBeNull();
    expect(resolveFirstPermittedAdminPath([], 'gl')).toBeNull();
    expect(resolveFirstPermittedAdminPath(null, 'gl')).toBeNull();
  });

  it('filters visible tabs strictly to permitted sections', () => {
    expect(
      getPermittedAdminSections([
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.COMMENTS_DELETE_ANY,
        PERMISSIONS.STORAGE_READ,
      ])
    ).toEqual([ADMIN_SECTIONS.COMMENTS, ADMIN_SECTIONS.STORAGE]);
  });
});
