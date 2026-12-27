import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = '/app/client/dist';
const ASSETS_DIR = path.join(DIST_DIR, 'assets');
const SW_PATH = path.join(DIST_DIR, 'sw.js');
const SW_IMMEDIATE_ACTIVATE =
  'self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(self.clients.claim()));\n';
const POE_METER_MARKER = '/*__LIBRECHAT_POE_METER__*/';
const POE_METER_SNIPPET = `${POE_METER_MARKER}
;(function(){
  if (typeof window === 'undefined' || window.__lcPoeMeterInit) return;
  window.__lcPoeMeterInit = true;

  var lastFetchAt = 0;
  var lastData = null;
  var inFlight = false;

  function formatClock(iso) {
    if (!iso) return '--:--';
    try {
      return new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    } catch (e) {
      return '--:--';
    }
  }

  function formatNum(n) {
    var v = Number(n);
    return Number.isFinite(v) ? v.toLocaleString('de-DE') : '0';
  }

  function applyData(card, d) {
    if (!card || !d) return;
    var pct = Math.min(100, Math.max(0, Math.round(Number(d.percent) || 0)));
    var dailyLimit = Number(d.dailyLimit) || 75000;
    var usedCapped = Math.min(dailyLimit, Math.max(0, Number(d.usedCapped) || 0));
    var remaining = Math.max(0, Number(d.remainingDaily) || 0);
    var available = Math.max(0, Number(d.available) || 0);
    var resetClock = formatClock(d.nextResetIso);
    var toneColor = pct >= 100 ? '#ef4444' : pct >= 90 ? '#f59e0b' : 'currentColor';

    var pctEl = card.querySelector('[data-poe-pct]');
    var pctWrap = card.querySelector('[data-poe-pct-wrap]');
    var barEl = card.querySelector('[data-poe-bar]');
    var subEl = card.querySelector('[data-poe-sub]');

    if (pctEl) pctEl.textContent = pct + '%';
    if (pctWrap) pctWrap.style.color = pct >= 90 ? toneColor : '';
    if (barEl) {
      barEl.style.width = pct + '%';
      barEl.style.backgroundColor = toneColor;
    }
    if (subEl) {
      if (remaining <= 0) {
        subEl.textContent = 'Tagesbudget verbraucht · Reset ' + resetClock;
        subEl.style.color = '#ef4444';
      } else {
        subEl.textContent = formatNum(remaining) + ' Pkt. übrig · Reset ' + resetClock;
        subEl.style.color = '';
      }
    }
    card.title =
      'Poe Tagesbudget (' + formatNum(dailyLimit) + '/Tag): ' +
      formatNum(usedCapped) + ' / ' + formatNum(dailyLimit) + ' Pkt. · ' +
      'Guthaben gesamt: ' + formatNum(available) + ' Pkt.';
  }

  function ensureCard() {
    var container = document.querySelector('[data-sidebar-usage-card]');
    if (!container) return null;
    var existing = container.querySelector('[data-poe-usage-card]');
    if (existing) return existing;

    var baseBtn = container.querySelector('[data-usage-card]');
    var card = document.createElement('a');
    card.setAttribute('data-poe-usage-card', '');
    card.href = 'https://tw.orfel.de';
    card.target = '_blank';
    card.rel = 'noopener noreferrer';
    card.className = baseBtn && baseBtn.className
      ? baseBtn.className + ' mt-2 w-full text-left no-underline'
      : 'mt-2 flex w-full flex-col gap-1.5 rounded-xl border border-border-light bg-surface-secondary p-2.5 text-left text-sm no-underline';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.gap = '0.375rem';
    card.style.textDecoration = 'none';
    card.innerHTML =
      '<span class="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">' +
        '<span class="text-text-primary font-medium">Poe (Tag)</span>' +
        '<span data-poe-pct-wrap class="min-w-0 font-medium wrap-anywhere tabular-nums text-text-primary">' +
          '<span data-poe-pct>--%</span> ' +
          '<span class="text-text-secondary text-xs font-normal">genutzt</span>' +
        '</span>' +
      '</span>' +
      '<span class="h-1.5 w-full overflow-hidden rounded-full" style="display:block;background-color:rgba(128,128,128,0.22)">' +
        '<span data-poe-bar style="display:block;height:100%;width:0%;border-radius:9999px;background-color:currentColor;transition:width .25s ease"></span>' +
      '</span>' +
      '<span data-poe-sub class="text-text-secondary text-xs">Lade …</span>';

    container.appendChild(card);
    if (lastData) applyData(card, lastData);
    return card;
  }

  function refreshPoe(minGapMs) {
    var now = Date.now();
    if (inFlight) return;
    if (minGapMs && now - lastFetchAt < minGapMs) return;
    if (!document.querySelector('[data-sidebar-usage-card]')) return;

    inFlight = true;
    lastFetchAt = now;
    fetch('/api/poe-balance', { credentials: 'include', cache: 'no-store' })
      .then(function(res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function(data) {
        if (!data || typeof data.percent !== 'number') return;
        lastData = data;
        var card = ensureCard();
        if (card) applyData(card, data);
      })
      .catch(function() {})
      .finally(function() {
        inFlight = false;
      });
  }

  function mount() {
    var hadCard = Boolean(document.querySelector('[data-poe-usage-card]'));
    var card = ensureCard();
    if (card && !hadCard) {
      refreshPoe(0);
    }
  }

  var observer = new MutationObserver(mount);
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  mount();

  setInterval(function() {
    if (document.visibilityState === 'visible') {
      refreshPoe(0);
    }
  }, 60000);

  window.addEventListener('focus', function() { refreshPoe(10000); });
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') refreshPoe(10000);
  });

  if (typeof PerformanceObserver !== 'undefined') {
    try {
      var perfObs = new PerformanceObserver(function(list) {
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) {
          var name = entries[i] && entries[i].name;
          if (name && name.indexOf('/api/balance') !== -1) {
            refreshPoe(5000);
            break;
          }
        }
      });
      perfObs.observe({ type: 'resource', buffered: false });
    } catch (e) {}
  }
})();`;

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

    if (entry.startsWith('index.') && entry.endsWith('.js') && !updated.includes(POE_METER_MARKER)) {
      updated = `${updated}\n${POE_METER_SNIPPET}\n`;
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
