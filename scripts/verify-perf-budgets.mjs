#!/usr/bin/env node
/**
 * Postbuild guardrail verifying:
 * 1. Public localized homepages (/gl, /es) remain ISR-prerendered (not accidentally opted into Dynamic via headers()/cookies()).
 * 2. Favicon and active hero media assets stay within strict byte budgets.
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const errors = [];

// 1. Verify /gl and /es are prerendered ISR routes
const prerenderManifestPath = path.join(cwd, '.next', 'prerender-manifest.json');
if (!fs.existsSync(prerenderManifestPath)) {
  errors.push('Missing .next/prerender-manifest.json — run `next build` first.');
} else {
  const manifest = JSON.parse(fs.readFileSync(prerenderManifestPath, 'utf8'));
  const routes = manifest.routes || {};
  for (const localeRoute of ['/gl', '/es']) {
    const routeEntry = routes[localeRoute];
    if (!routeEntry) {
      errors.push(
        `Route ${localeRoute} is missing from prerender-manifest.json. A root layout or homepage component likely called headers() or cookies(), breaking ISR.`
      );
    } else if (
      typeof routeEntry.initialRevalidateSeconds !== 'number' ||
      routeEntry.initialRevalidateSeconds <= 0
    ) {
      errors.push(
        `Route ${localeRoute} has initialRevalidateSeconds=${String(routeEntry.initialRevalidateSeconds)} instead of a positive ISR revalidate interval.`
      );
    }
  }
}

// 2. Verify favicon and hero media byte budgets
const assetBudgets = [
  { relPath: 'public/images/logo/favicon-48.png', maxBytes: 50 * 1024 },
  { relPath: 'public/images/logo/apple-touch-icon.png', maxBytes: 80 * 1024 },
  { relPath: 'public/images/hero/cerna-presentation.mp4', maxBytes: 250 * 1024 },
  { relPath: 'public/images/hero/cerna-presentation-dark.mp4', maxBytes: 250 * 1024 },
  { relPath: 'public/images/hero/cerna-presentation-last-frame.webp', maxBytes: 50 * 1024 },
  { relPath: 'public/images/hero/cerna-presentation-dark-last-frame.webp', maxBytes: 50 * 1024 },
];

for (const { relPath, maxBytes } of assetBudgets) {
  const absPath = path.join(cwd, relPath);
  if (!fs.existsSync(absPath)) {
    errors.push(`Expected asset missing: ${relPath}`);
    continue;
  }
  const { size } = fs.statSync(absPath);
  if (size > maxBytes) {
    errors.push(
      `Asset ${relPath} is ${Math.round(size / 1024)} KiB, exceeding budget of ${Math.round(maxBytes / 1024)} KiB.`
    );
  }
}

if (errors.length > 0) {
  console.error('[verify-perf-budgets] FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('[verify-perf-budgets] OK: /gl and /es are ISR-prerendered and hero/favicon assets are within budget.');
