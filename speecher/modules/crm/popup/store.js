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

// Clave tolerante a renombres de puntuación: "Seguro _ Hogar", "Seguro | Hogar"
// y "Seguro Hogar" son el mismo producto (sólo letras y números).
function productKey(name) {
  return normalizeForMatch(name).replace(/[^a-z0-9]+/g, '');
}

/*
 * Une el catálogo actual con los productos de la vista de interacciones del CRM.
 *  - El catálogo resultante tiene exactamente los productos que devolvió el CRM:
 *    los que se desactivaron o dejaron de ser de interacción salen de la lista.
 *  - Los códigos son estables: se reutiliza el código por id del CRM o por nombre
 *    (aunque cambie la puntuación) y se recuerda en codeHistory, así un producto
 *    que vuelve recupera su código y ninguno se reasigna a otro producto.
 *  - Los productos nuevos reciben un código generado.
 *  - Si el CRM no devuelve productos, se mantiene el catálogo actual.
 */
export function mergeCatalogData(currentCatalog, rawProducts = [], rawDescriptionsByProductId = {}) {
  const apiProducts = sanitizeApiProducts(rawProducts);
  const apiDescriptionsByProductId = sanitizeApiDescriptions(rawDescriptionsByProductId);

  const baseMap = { ...(currentCatalog?.productMap || PRODUCT_MAP) };
  const baseIds = { ...(currentCatalog?.productIds || {}) };
  const baseDescs = { ...(currentCatalog?.descriptions || DESCRIPTIONS) };
  const history = { ...(currentCatalog?.codeHistory || {}) };

  if (!apiProducts.length) {
    return { ...(currentCatalog || {}), productMap: baseMap, productIds: baseIds, descriptions: baseDescs, codeHistory: history };
  }

  // Códigos conocidos: historial, catálogo actual y catálogo base de data.js.
  const codeByKey = new Map(Object.entries(history));
  for (const source of [baseMap, PRODUCT_MAP]) {
    for (const [code, name] of Object.entries(source)) {
      const key = productKey(name);
      if (key && !codeByKey.has(key)) codeByKey.set(key, code);
    }
  }
  const codeById = new Map(Object.entries(baseIds).map(([code, id]) => [String(id).toLowerCase(), code]));
  const usedCodes = new Set([...codeByKey.values(), ...Object.keys(baseMap), ...Object.keys(PRODUCT_MAP)]);

  const productMap = {};
  const productIds = {};
  const descriptions = {};
  const added = [];

  for (const prod of apiProducts) {
    const key = productKey(prod.name);
    let code = codeById.get(prod.id) || codeByKey.get(key);
    if (code && code in productMap) code = null; // ya usado por otro producto de esta sincronización
    if (!code) {
      code = generateProductCode(prod.name, usedCodes);
      added.push(prod.name);
    }
    usedCodes.add(code);
    codeByKey.set(key, code);
    history[key] = code;

    productMap[code] = prod.name;
    productIds[code] = prod.id;

    const apiDescs = apiDescriptionsByProductId[prod.id];
    if (Array.isArray(apiDescs) && apiDescs.length) descriptions[code] = apiDescs;
    else if (baseDescs[code]) descriptions[code] = baseDescs[code]; // error o sin descripciones: se conservan
  }
  if (baseDescs.default || DESCRIPTIONS.default) descriptions.default = baseDescs.default || DESCRIPTIONS.default;

  const removed = Object.entries(baseMap).filter(([code]) => !(code in productMap)).map(([, name]) => name);

  return {
    version: 2,
    lastSyncedAt: new Date().toISOString(),
    productMap,
    productIds,
    descriptions,
    codeHistory: history,
    lastSyncSummary: { added, removed },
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
            added: merged.lastSyncSummary?.added || [],
            removed: merged.lastSyncSummary?.removed || [],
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
