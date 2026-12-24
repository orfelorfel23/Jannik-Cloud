import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ASSETS_DIR = '/app/client/dist/assets';
const LABEL = '"MiniMax (5h)"';
const TARGET_KEYS = ['com_ui_current_usage', 'com_ui_usage'];

const REPLACEMENTS = TARGET_KEYS.flatMap((key) => [
  // Direct string literal (e.g. index.*.js English bundle): com_ui_usage:`Usage`
  { regex: new RegExp(`(\\b${key}:)(?:\`[^\`]*\`|"[^"]*"|'[^']*')`, 'g'), replacement: `$1${LABEL}` },
  // Rolldown ESM getter (locale-*.js): com_ui_usage:()=>QN
  { regex: new RegExp(`(\\b${key}:\\(\\)=>)[A-Za-z0-9_$]+`, 'g'), replacement: `$1${LABEL}` },
  // Rolldown object property (locale-*.js): com_ui_usage:QN,
  { regex: new RegExp(`(\\b${key}:)[A-Za-z0-9_$]+(?=[,}])`, 'g'), replacement: `$1${LABEL}` },
]);

function patchAssets() {
  if (!fs.existsSync(ASSETS_DIR)) {
    console.warn(`[patch-minimax-label] Assets dir not found: ${ASSETS_DIR}`);
    return;
  }

  let patchedCount = 0;

  for (const entry of fs.readdirSync(ASSETS_DIR)) {
    if (!entry.endsWith('.js')) {
      continue;
    }

    const fullPath = path.join(ASSETS_DIR, entry);
    const original = fs.readFileSync(fullPath, 'utf8');
    let updated = original;

    for (const { regex, replacement } of REPLACEMENTS) {
      updated = updated.replace(regex, replacement);
    }

    if (updated === original) {
      continue;
    }

    const buf = Buffer.from(updated, 'utf8');
    fs.writeFileSync(fullPath, buf);

    const gzPath = `${fullPath}.gz`;
    if (fs.existsSync(gzPath)) {
      fs.writeFileSync(gzPath, zlib.gzipSync(buf, { level: 9 }));
    }

    const brPath = `${fullPath}.br`;
    if (fs.existsSync(brPath)) {
      fs.writeFileSync(brPath, zlib.brotliCompressSync(buf));
    }

    patchedCount += 1;
  }

  console.log(`[patch-minimax-label] Patched ${patchedCount} asset file(s)`);
}

try {
  patchAssets();
} catch (error) {
  console.error('[patch-minimax-label] Failed to patch frontend assets:', error?.message || error);
}
