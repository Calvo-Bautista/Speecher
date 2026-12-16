import { PRODUCT_MAP, DESCRIPTIONS } from './data.js';

const STATS_KEY = 'bap_daily_stats';
export const CATALOG_KEY = 'bap_catalog';
const PRUNE_DAYS = 90;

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

// Validación del catálogo recibido del content script antes de guardarlo
// (defensa en profundidad: textos acotados, ids GUID, listas de strings).
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 200;
const MAX_PRODUCTS = 1000;
const MAX_DESCRIPTIONS = 500;

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

function sanitizeApiProducts(products) {
  if (!Array.isArray(products)) return [];
  return products
    .slice(0, MAX_PRODUCTS)
    .map((p) => ({ id: String(p?.id || '').toLowerCase(), name: cleanText(p?.name) }))
    .filter((p) => p.name && GUID_RE.test(p.id));
}

function sanitizeApiDescriptions(byId) {
  const out = {};
  if (!byId || typeof byId !== 'object') return out;
  for (const [id, list] of Object.entries(byId)) {
    if (!GUID_RE.test(id) || !Array.isArray(list)) continue;
    out[id.toLowerCase()] = [...new Set(list.map(cleanText).filter(Boolean))].slice(0, MAX_DESCRIPTIONS);
  }
  return out;
}

export function mergeCatalogData(currentCatalog, rawProducts = [], rawDescriptionsByProductId = {}) {
  const apiProducts = sanitizeApiProducts(rawProducts);
  const apiDescriptionsByProductId = sanitizeApiDescriptions(rawDescriptionsByProductId);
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
