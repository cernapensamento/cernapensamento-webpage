import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { MATERIAL_SYMBOLS_ICONS, MATERIAL_SYMBOLS_HREF } from './MaterialSymbolsLoader';

const IGNORED_NON_ICON_TOKENS = new Set(['loading']);

function collectUsedMaterialIcons(dir: string, found = new Set<string>()): Set<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectUsedMaterialIcons(fullPath, found);
      continue;
    }
    if (
      !/\.(tsx?|jsx?)$/.test(entry.name) ||
      /\.test\.(tsx?|jsx?)$/.test(entry.name) ||
      entry.name === 'MaterialSymbolsLoader.tsx'
    ) {
      continue;
    }

    const source = fs.readFileSync(fullPath, 'utf8');
    if (!source.includes('material-symbols') && !source.includes('data-icon=')) {
      continue;
    }

    for (const match of source.matchAll(/data-icon=["']([a-z][a-z0-9_]*)["']/g)) {
      found.add(match[1]);
    }
    for (const match of source.matchAll(/\b(?:icon|iconName)\s*[:=]\s*["']([a-z][a-z0-9_]*)["']/g)) {
      found.add(match[1]);
    }
    for (const match of source.matchAll(/material-symbols[^>]*>([\s\S]*?)<\/span>/g)) {
      const inner = match[1].trim();
      if (/^[a-z][a-z0-9_]*$/.test(inner)) {
        found.add(inner);
      } else {
        for (const lit of inner.matchAll(/["']([a-z][a-z0-9_]*)["']/g)) {
          if (!IGNORED_NON_ICON_TOKENS.has(lit[1])) {
            found.add(lit[1]);
          }
        }
      }
    }
  }
  return found;
}

describe('MaterialSymbolsLoader icon subset parity', () => {
  it('keeps MATERIAL_SYMBOLS_ICONS alphabetically sorted and unique (required by Google Fonts)', () => {
    const icons = [...MATERIAL_SYMBOLS_ICONS];
    const sortedUnique = [...new Set(icons)].sort();
    expect(icons).toEqual(sortedUnique);
    expect(MATERIAL_SYMBOLS_HREF).toContain(`icon_names=${sortedUnique.join(',')}`);
  });

  it('includes every Material Symbols icon referenced across src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const usedIcons = collectUsedMaterialIcons(srcDir);
    const registered = new Set<string>(MATERIAL_SYMBOLS_ICONS);
    const missing = [...usedIcons].filter((icon) => !registered.has(icon)).sort();

    expect(
      missing,
      `Add missing Material Symbols icons to MATERIAL_SYMBOLS_ICONS in MaterialSymbolsLoader.tsx: ${missing.join(', ')}`
    ).toEqual([]);
  });
});
