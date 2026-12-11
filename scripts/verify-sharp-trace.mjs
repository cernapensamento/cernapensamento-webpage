import fs from 'node:fs';
import path from 'node:path';

const nftPath = path.resolve(
  process.cwd(),
  '.next/server/app/api/storage/upload/route.js.nft.json'
);

if (!fs.existsSync(nftPath)) {
  console.error(`[verify-sharp-trace] Missing NFT trace file: ${nftPath}`);
  process.exit(1);
}

const { files = [] } = JSON.parse(fs.readFileSync(nftPath, 'utf8'));
const normalizedFiles = files.map((entry) => entry.replace(/\\/g, '/'));

const hasSharpAddon = normalizedFiles.some((entry) =>
  /node_modules\/@img\/sharp-[^/]+\/lib\/sharp-.*\.node$/.test(entry)
);

const imgDir = path.resolve(process.cwd(), 'node_modules/@img');
const expectsSeparateLibvips =
  fs.existsSync(imgDir) &&
  fs.readdirSync(imgDir).some((name) => name.startsWith('sharp-libvips-'));

const hasLibvipsBinary =
  !expectsSeparateLibvips ||
  normalizedFiles.some((entry) =>
    /node_modules\/@img\/sharp-libvips-[^/]+\/lib\/libvips-cpp\.(so(\.\d+)*|(\d+\.)*dylib|dll)$/.test(
      entry
    )
  );

if (!hasSharpAddon || !hasLibvipsBinary) {
  console.error('[verify-sharp-trace] /api/storage/upload NFT trace is incomplete:');
  console.error(`  - @img/sharp-* native .node addon present: ${hasSharpAddon}`);
  console.error(
    `  - @img/sharp-libvips-* libvips-cpp shared library present: ${hasLibvipsBinary}`
  );
  process.exit(1);
}

console.log('[verify-sharp-trace] OK: sharp native addon and libvips-cpp binary are traced.');
