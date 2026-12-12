import { describe, it, expect } from 'vitest';
import {
  MAX_PAGE_SIZE,
  ADMIN_PAGE_SIZES,
  clampPageSize,
  escapeIlikePattern,
  parseAdminSearchParams,
  buildAdminQueryString,
  buildAdminPageHref,
} from './searchParams';

describe('Admin URL searchParams parsing, sanitization & query building', () => {
  it('enforces MAX_PAGE_SIZE = 100 and canonical per-section page sizes', () => {
    expect(MAX_PAGE_SIZE).toBe(100);
    expect(ADMIN_PAGE_SIZES).toEqual({
      PUBLICATIONS: 25,
      USERS: 25,
      COMMENTS: 25,
      STORAGE: 25,
      TAGS: 50,
    });
    expect(clampPageSize(250, 25)).toBe(100);
    expect(clampPageSize(0, 25)).toBe(25);
    expect(clampPageSize(-5, 25)).toBe(25);
    expect(clampPageSize(Number.NaN, 25)).toBe(25);
    expect(clampPageSize(40, 25)).toBe(40);
  });

  it('parses valid q, page, cursor, sort, and enum filters while falling back safely on invalid values', () => {
    const valid = parseAdminSearchParams(
      {
        q: '  filosofía  ',
        page: '3',
        cursor: 'opaque-token-123',
        sort: 'published',
        status: 'draft',
        pinned: 'true',
      },
      {
        allowedSorts: ['updated', 'published'] as const,
        defaultSort: 'updated',
        filters: {
          status: ['draft', 'in_review', 'published'] as const,
          pinned: ['true', 'false'] as const,
        },
      }
    );

    expect(valid).toEqual({
      q: 'filosofía',
      page: 3,
      cursor: 'opaque-token-123',
      sort: 'published',
      filters: {
        status: 'draft',
        pinned: 'true',
      },
    });

    const invalid = parseAdminSearchParams(
      {
        q: ['first', 'second'],
        page: '-99abc',
        cursor: '   ',
        sort: 'drop_table',
        status: 'nonexistent',
        pinned: 'maybe',
      },
      {
        allowedSorts: ['updated', 'published'] as const,
        defaultSort: 'updated',
        filters: {
          status: ['draft', 'in_review', 'published'] as const,
          pinned: ['true', 'false'] as const,
        },
      }
    );

    expect(invalid).toEqual({
      q: 'first',
      page: 1,
      cursor: null,
      sort: 'updated',
      filters: {
        status: undefined,
        pinned: undefined,
      },
    });
  });

  it('escapes ILIKE wildcard characters (%, _, backslash)', () => {
    expect(escapeIlikePattern('100%_test\\path')).toBe('100\\%\\_test\\\\path');
  });

  it('resets page and clears cursor when search/filter/sort updates, and omits page=1', () => {
    const current = new URLSearchParams('q=old&page=4&cursor=abc&status=draft');

    const afterSearch = buildAdminQueryString(current, { q: 'new' });
    expect(afterSearch).toBe('q=new&status=draft');

    const afterClearSearch = buildAdminQueryString(current, { q: '' });
    expect(afterClearSearch).toBe('status=draft');

    const pageOneHref = buildAdminPageHref('/gl/admin/publications', current, 1);
    expect(pageOneHref).toBe('/gl/admin/publications?q=old&status=draft');

    const pageTwoHref = buildAdminPageHref('/gl/admin/publications', current, 2);
    expect(pageTwoHref).toBe('/gl/admin/publications?q=old&page=2&status=draft');
  });
});
