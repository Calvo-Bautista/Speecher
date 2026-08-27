import { DESCRIPTIONS } from './data.js';

const STATS_KEY = 'bap_daily_stats';
const LOG_KEY = 'bap_daily_log';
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

export function sortedDescriptions(code, stats) {
  const rawBase = DESCRIPTIONS[code] || DESCRIPTIONS.default || [];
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
