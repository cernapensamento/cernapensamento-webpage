import { describe, it, expect } from 'vitest';
import glDict from '@/dictionaries/gl.json';
import esDict from '@/dictionaries/es.json';

function collectLeafKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return prefix ? [prefix] : [];
  }
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe('Bilingual dictionary key parity (gl.json <-> es.json)', () => {
  it('maintains strict recursive key parity across gl.json and es.json', () => {
    const glKeys = collectLeafKeys(glDict);
    const esKeys = collectLeafKeys(esDict);

    expect(esKeys).toEqual(glKeys);
  });

  it('includes all base Admin Panel shell, section, modal, and pagination keys in both locales', () => {
    for (const dict of [glDict, esDict]) {
      expect(dict.nav.userMenu.admin).toBeTruthy();
      expect(dict.dashboard.adminPanelLink).toBeTruthy();
      expect(dict.admin.title).toBeTruthy();
      expect(Object.keys(dict.admin.sections).sort()).toEqual([
        'comments',
        'publications',
        'storage',
        'tags',
        'users',
      ]);
      expect(dict.admin.accessDenied.title).toBeTruthy();
      expect(dict.admin.emptySections.title).toBeTruthy();
      expect(dict.admin.modal.blockedTitle).toBeTruthy();
      expect(dict.admin.pagination.backToFirstPage).toBeTruthy();
    }
  });
});
