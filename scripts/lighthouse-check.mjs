#!/usr/bin/env node
/**
 * Non-interactive mobile Lighthouse check against a running local or remote URL.
 * Usage: npm run perf:lighthouse -- http://127.0.0.1:3099/es
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:3000/es';
const outPath = process.argv[3] || path.join(os.tmpdir(), `cerna-lighthouse-${Date.now()}.json`);

const chromePath =
  process.env.CHROME_PATH ||
  '/usr/bin/google-chrome-stable';

execFileSync(
  'npx',
  [
    '-y',
    'lighthouse',
    url,
    '--only-categories=performance',
    '--no-enable-error-reporting',
    '--output=json',
    `--output-path=${outPath}`,
    '--chrome-flags=--headless=new --no-sandbox',
    '--quiet',
  ],
  {
    env: { ...process.env, CHROME_PATH: chromePath },
    stdio: 'inherit',
  }
);

const r = JSON.parse(readFileSync(outPath, 'utf8'));
const rawScore = r.categories.performance.score || 0;
const score = Math.round(rawScore * 100);
const fcp = Math.round(r.audits['first-contentful-paint']?.numericValue || 0);
const lcp = Math.round(r.audits['largest-contentful-paint']?.numericValue || 0);
const tbt = Math.round(r.audits['total-blocking-time']?.numericValue || 0);
const rawCls = r.audits['cumulative-layout-shift']?.numericValue || 0;
const cls = Number(rawCls.toFixed(4));
const si = Math.round(r.audits['speed-index']?.numericValue || 0);
const rawTotalBytes = r.audits['total-byte-weight']?.numericValue || 0;
const totalKiB = Math.round(rawTotalBytes / 1024);

console.log(`\n=== Lighthouse Mobile: ${r.finalDisplayedUrl} ===`);
console.log(
  `Score: ${score}/100 | FCP: ${fcp}ms | LCP: ${lcp}ms | TBT: ${tbt}ms | CLS: ${cls} | SI: ${si}ms | Payload: ${totalKiB} KiB`
);
console.log(`Full JSON report: ${outPath}`);

const failures = [];
if (rawScore < 0.85) failures.push(`Performance ${score} < 85`);
if (rawCls > 0.1) failures.push(`CLS ${cls} > 0.1`);
if (rawTotalBytes > 1500 * 1024) failures.push(`Payload ${totalKiB} KiB > 1500 KiB`);

if (failures.length > 0) {
  console.error('\nFAILED budgets:', failures.join(' | '));
  process.exit(1);
}
console.log('\nOK: Performance budgets met.');
