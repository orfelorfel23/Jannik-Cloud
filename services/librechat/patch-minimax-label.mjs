import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = '/app/client/dist';
const ASSETS_DIR = path.join(DIST_DIR, 'assets');
const SW_PATH = path.join(DIST_DIR, 'sw.js');
const SW_IMMEDIATE_ACTIVATE =
  'self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(self.clients.claim()));\n';

const TARGET_LABELS = {
  com_ui_current_usage: '"MiniMax (5h)"',
  com_ui_usage: '"MiniMax (5h)"',
  com_ui_usage_used: '"genutzt"',
  com_ui_balance_on_date: '"am {{0}}"',
};

const REPLACEMENTS = Object.entries(TARGET_LABELS).flatMap(([key, label]) => [
  // Direct string literal (e.g. index.*.js English bundle): com_ui_usage:`Usage`
  { regex: new RegExp(`(\\b${key}:)(?:\`[^\`]*\`|"[^"]*"|'[^']*')`, 'g'), replacement: `$1${label}` },
  // Rolldown ESM getter (locale-*.js): com_ui_usage:()=>QN
  { regex: new RegExp(`(\\b${key}:\\(\\)=>)[A-Za-z0-9_$]+`, 'g'), replacement: `$1${label}` },
  // Rolldown object property (locale-*.js): com_ui_usage:QN,
  { regex: new RegExp(`(\\b${key}:)[A-Za-z0-9_$]+(?=[,}])`, 'g'), replacement: `$1${label}` },
]).concat([
  // Poll /api/balance every 60s while tab is active (even during long streaming turns)
  {
    regex: /(\(\)=>[A-Za-z0-9_$]+\.getUserBalance\(\),\{refetchOnWindowFocus:!0,refetchOnReconnect:!0,refetchOnMount:!0,)(?!refetchInterval:)/g,
    replacement: '$1refetchInterval:6e4,',
  },
]);

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function writeWithCompressedSiblings(filePath, content) {
  const buf = Buffer.from(content, 'utf8');
  fs.writeFileSync(filePath, buf);

  const gzPath = `${filePath}.gz`;
  if (fs.existsSync(gzPath)) {
    fs.writeFileSync(gzPath, zlib.gzipSync(buf, { level: 9 }));
  }

  const brPath = `${filePath}.br`;
  if (fs.existsSync(brPath)) {
    fs.writeFileSync(brPath, zlib.brotliCompressSync(buf));
  }

  return buf;
}

function patchAssets() {
  if (!fs.existsSync(ASSETS_DIR)) {
    console.warn(`[patch-minimax-label] Assets dir not found: ${ASSETS_DIR}`);
    return;
  }

  const patchedRevisions = new Map();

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

    const buf = writeWithCompressedSiblings(fullPath, updated);
    const rev = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
    patchedRevisions.set(entry, rev);
  }

  console.log(`[patch-minimax-label] Patched ${patchedRevisions.size} asset file(s)`);

  if (patchedRevisions.size > 0 && fs.existsSync(SW_PATH)) {
    const originalSw = fs.readFileSync(SW_PATH, 'utf8');
    let updatedSw = originalSw;
    let swUpdatedCount = 0;

    for (const [fileName, rev] of patchedRevisions.entries()) {
      const escapedFileName = escapeRegExp(fileName);
      const revRegex = new RegExp(`(url:"assets/${escapedFileName}",revision:)(?:null|"[^"]*")`, 'g');
      const nextSw = updatedSw.replace(revRegex, `$1"${rev}"`);
      if (nextSw !== updatedSw) {
        updatedSw = nextSw;
        swUpdatedCount += 1;
      }
    }

    if (!updatedSw.startsWith(SW_IMMEDIATE_ACTIVATE)) {
      updatedSw = SW_IMMEDIATE_ACTIVATE + updatedSw;
    }

    if (updatedSw !== originalSw) {
      writeWithCompressedSiblings(SW_PATH, updatedSw);
      console.log(`[patch-minimax-label] Updated sw.js revisions for ${swUpdatedCount} asset(s)`);
    }
  }
}

try {
  patchAssets();
} catch (error) {
  console.error('[patch-minimax-label] Failed to patch frontend assets:', error?.message || error);
}
