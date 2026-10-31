import { PRODUCT_MAP, DESCRIPTIONS } from './data.js';

const STATS_KEY = 'bap_daily_stats';
const LOG_KEY = 'bap_daily_log';
export const CATALOG_KEY = 'bap_catalog';
const PRUNE_DAYS = 90;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function pruneOldData(data) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - PRUNE_DAYS);
  const cutoffKey = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
  for (const key of Object.keys(data)) {
    if (key < cutoffKey) delete data[key];
  }
}

export function normalizeForMatch(text) {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function generateProductCode(name, existingCodes) {
  const norm = normalizeForMatch(name);
  const words = norm
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !['de', 'en', 'para', 'y', 'a', 'la', 'el', 'con', 'del', 'los', 'las'].includes(w));

  const candidates = [];
  if (words.length >= 2) {
    candidates.push(words.map((w) => w[0]).join(''));
  }
  if (words.length >= 2) {
    candidates.push(words[0].slice(0, 2) + words[1][0]);
  }
  if (words.length >= 1) {
    candidates.push(words[0].slice(0, 2));
    candidates.push(words[0].slice(0, 3));
  }
  if (words.length >= 2) {
    candidates.push(words[0][0] + words[1].slice(0, 2));
  }

  for (const c of candidates) {
    if (c && !existingCodes.has(c)) {
      return c;
    }
  }

  const base = candidates[0] || 'p';
  let num = 1;
  while (existingCodes.has(`${base}${num}`)) {
    num += 1;
  }
  return `${base}${num}`;
}

export function mergeCatalogData(currentCatalog, apiProducts = [], apiDescriptionsByProductId = {}) {
  const baseMap = { ...(currentCatalog?.productMap || PRODUCT_MAP) };
  const baseIds = { ...(currentCatalog?.productIds || {}) };
  const baseDescs = { ...(currentCatalog?.descriptions || DESCRIPTIONS) };

  const normToCode = new Map();
  for (const [code, name] of Object.entries(baseMap)) {
    normToCode.set(normalizeForMatch(name), code);
  }

  const usedCodes = new Set(Object.keys(baseMap));

  const updatedProductMap = { ...baseMap };
  const updatedProductIds = { ...baseIds };
  const updatedDescriptions = { ...baseDescs };

  for (const prod of apiProducts) {
    const pName = (prod.name || '').trim();
    if (!pName) continue;

    const norm = normalizeForMatch(pName);
    let code = normToCode.get(norm);

    if (!code && prod.id) {
      for (const [c, id] of Object.entries(baseIds)) {
        if (id === prod.id) {
          code = c;
          break;
        }
      }
    }

    if (!code) {
      code = generateProductCode(pName, usedCodes);
      usedCodes.add(code);
      normToCode.set(norm, code);
    }

    updatedProductMap[code] = pName;
    if (prod.id) {
      updatedProductIds[code] = prod.id;
    }

    const descs = apiDescriptionsByProductId[prod.id];
    if (Array.isArray(descs)) {
      updatedDescriptions[code] = descs;
    }
  }

  return {
    version: 1,
    lastSyncedAt: new Date().toISOString(),
    productMap: updatedProductMap,
    productIds: updatedProductIds,
    descriptions: updatedDescriptions,
  };
}

export function loadCatalog(cb) {
  chrome.storage.local.get([CATALOG_KEY], (data) => {
    const cached = data[CATALOG_KEY];
    if (cached?.productMap && Object.keys(cached.productMap).length > 0) {
      cb(cached);
    } else {
      cb({
        version: 1,
        lastSyncedAt: null,
        productMap: { ...PRODUCT_MAP },
        productIds: {},
        descriptions: { ...DESCRIPTIONS },
      });
    }
  });
}

export function saveCatalog(catalog, cb) {
  chrome.storage.local.set({ [CATALOG_KEY]: catalog }, cb);
}

export async function syncCatalogWithCRM(cb) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://supervielle.crm.dynamics.com/*' });
    const tab = tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];

    if (!tab?.id) {
      cb({ ok: false, reason: 'no_crm_tab', message: 'Abrí una pestaña de Dynamics CRM para sincronizar.' });
      return;
    }

    chrome.tabs.sendMessage(tab.id, { type: 'BAP_SYNC_CATALOG' }, (response) => {
      if (chrome.runtime.lastError || !response?.ok) {
        cb({
          ok: false,
          reason: 'request_failed',
          message: response?.error || chrome.runtime.lastError?.message || 'Error al consultar la API de Dynamics CRM.',
        });
        return;
      }

      loadCatalog((currentCatalog) => {
        const merged = mergeCatalogData(
          currentCatalog,
          response.products || [],
          response.descriptionsByProductId || {}
        );

        saveCatalog(merged, () => {
          const productsCount = Object.keys(merged.productMap).length;
          const descriptionsCount = Object.values(merged.descriptions).reduce(
            (acc, list) => acc + (Array.isArray(list) ? list.length : 1),
            0
          );
          cb({
            ok: true,
            productsCount,
            descriptionsCount,
            lastSyncedAt: merged.lastSyncedAt,
            catalog: merged,
          });
        });
      });
    });
  } catch (err) {
    cb({ ok: false, reason: 'exception', message: String(err?.message || err) });
  }
}

export function exportCatalogAsDataJs(catalog) {
  const pMap = JSON.stringify(catalog?.productMap || PRODUCT_MAP);
  const descs = JSON.stringify(catalog?.descriptions || DESCRIPTIONS);
  return `// Datos compartidos: códigos de producto y descripciones para todos los módulos.\n\nexport const PRODUCT_MAP = ${pMap};\n\nexport const DESCRIPTIONS = ${descs};\n`;
}

export function loadStats(cb) {
  chrome.storage.local.get([STATS_KEY], (data) => cb(data[STATS_KEY] || {}));
}

function saveStats(stats, cb) {
  chrome.storage.local.set({ [STATS_KEY]: stats }, cb);
}

export function recordUsage(productCode, descripcion, cb) {
  loadStats((stats) => {
    const key = todayKey();
    if (!stats[key]) stats[key] = {};
    if (!stats[key][productCode]) stats[key][productCode] = {};
    stats[key][productCode][descripcion] = (stats[key][productCode][descripcion] || 0) + 1;
    pruneOldData(stats);
    saveStats(stats, cb);
  });
}

export function sortedDescriptions(code, stats, customDescriptions = null) {
  const source = customDescriptions || DESCRIPTIONS;
  const rawBase = source[code] || source.default || DESCRIPTIONS.default || [];
  const base = Array.isArray(rawBase) ? rawBase : [rawBase];
  const todayStats = (stats[todayKey()] || {})[code] || {};
  return [...base].sort((a, b) => (todayStats[b] || 0) - (todayStats[a] || 0));
}

function loadLog(cb) {
  chrome.storage.local.get([LOG_KEY], (data) => cb(data[LOG_KEY] || {}));
}

function saveLog(log, cb) {
  chrome.storage.local.set({ [LOG_KEY]: log }, cb);
}

export function recordLogEntry({ cliente, segmento, producto, descripcion, exposicion }, cb) {
  loadLog((log) => {
    const key = todayKey();
    if (!log[key]) log[key] = [];

    if (cliente) {
      const clienteNorm = cliente.trim().toLowerCase();
      const now = Date.now();
      const recent = log[key].find((entry) => {
        if ((entry.cliente || '').trim().toLowerCase() !== clienteNorm) return false;
        const [hh, mm] = (entry.hora || '00:00').split(':').map(Number);
        const entryDate = new Date();
        entryDate.setHours(hh, mm, 0, 0);
        return Math.abs(now - entryDate.getTime()) < DEDUPE_WINDOW_MS;
      });
      if (recent) {
        if (typeof cb === 'function') cb({ saved: false, reason: 'duplicate' });
        return;
      }
    }

    const now = new Date();
    const hora = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    log[key].push({ cliente, segmento, producto, descripcion, exposicion, hora });
    pruneOldData(log);
    saveLog(log, () => {
      if (typeof cb === 'function') cb({ saved: true });
    });
  });
}
