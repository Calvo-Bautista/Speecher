import { mergeCatalogData, CATALOG_KEY } from './popup/store.js';
import {
  PRODUCT_KEYWORDS,
  MOTIVO_KEYWORDS,
  DESCRIPCION_KEYWORDS,
  SECURITY_CONFIG
} from './config.js';

const STORAGE_KEYS = ['bap_latestInteraction', 'bap_latestUpdatedAt'];
const storageArea = chrome.storage.session || chrome.storage.local;

function isAllowedHost(urlString, allowedSuffixes) {
  try {
    const url = new URL(urlString || '');
    const host = url.hostname.toLowerCase();
    return allowedSuffixes.some((suffix) => host === suffix || host.endsWith(suffix));
  } catch {
    return false;
  }
}

function senderIsTrusted(sender, flow) {
  const allowed = flow === 'connect'
    ? SECURITY_CONFIG.allowedConnectHosts
    : SECURITY_CONFIG.allowedCrmHosts;
  return [sender?.url, sender?.origin, sender?.documentUrl, sender?.tab?.url]
    .filter(Boolean)
    .some((candidate) => isAllowedHost(candidate, allowed));
}

function clearInteraction() {
  storageArea.remove(STORAGE_KEYS);
}

function sanitizeTranscript(transcript) {
  const text = (transcript || '').slice(0, SECURITY_CONFIG.maxTranscriptChars);
  return text
    .replace(/\b\d{6,}\b/g, '[numero]')
    .replace(/([\w.%+-]+)@([\w.-]+\.[A-Za-z]{2,})/g, '[email]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[telefono]');
}

function isExpired(isoDate) {
  if (!isoDate) return true;
  const ts = Date.parse(isoDate);
  return Number.isNaN(ts) || Date.now() - ts > SECURITY_CONFIG.retentionMs;
}

function normalizeText(text) {
  return (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function inferByKeywords(normalizedText, dictionary, fallback) {
  let bestScore = 0;
  let bestValue = fallback;
  for (const item of dictionary) {
    const score = item.patterns.reduce((acc, pattern) => acc + (normalizedText.includes(pattern) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestValue = Object.values(item)[0];
    }
  }
  return bestValue;
}

function compactSummary(transcript) {
  const text = transcript.split('\n').map((line) => line.trim()).filter(Boolean).slice(-8).join(' ');
  return text.length > 260 ? `${text.slice(0, 257)}...` : text;
}

function buildInteractionFromTranscript(transcript) {
  const normalizedText = normalizeText(transcript);
  return {
    // SEC-09: lo inferido del chat no se escribe solo en el CRM; el agente lo
    // revisa y lo aplica con "Completar formulario".
    source: 'connect',
    origen: 'Chat',
    producto: inferByKeywords(normalizedText, PRODUCT_KEYWORDS, 'Tarjeta de Credito'),
    motivo: inferByKeywords(normalizedText, MOTIVO_KEYWORDS, 'Consulta-Asesoramiento'),
    plataforma: 'Comercial',
    descripcion: inferByKeywords(normalizedText, DESCRIPCION_KEYWORDS, 'Estado'),
    exposicionCliente: compactSummary(transcript)
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'BAP_CONNECT_TRANSCRIPT_UPDATED') {
    if (!senderIsTrusted(sender, 'connect')) {
      sendResponse({ ok: false, error: 'UNTRUSTED_SENDER' });
      return true;
    }
    const interaction = buildInteractionFromTranscript(sanitizeTranscript(message.payload?.transcript || ''));
    storageArea.set({
      bap_latestInteraction: interaction,
      bap_latestUpdatedAt: new Date().toISOString()
    }, () => sendResponse({ ok: true, interaction }));
    return true;
  }

  if (message?.type === 'BAP_GET_LATEST_INTERACTION') {
    if (!senderIsTrusted(sender, 'crm')) {
      sendResponse({ ok: false, error: 'UNTRUSTED_SENDER' });
      return true;
    }
    storageArea.get(STORAGE_KEYS, (data) => {
      if (isExpired(data.bap_latestUpdatedAt)) {
        clearInteraction();
        sendResponse({ ok: true, latestInteraction: null });
        return;
      }
      sendResponse({
        ok: true,
        latestInteraction: data.bap_latestInteraction || null,
        latestUpdatedAt: data.bap_latestUpdatedAt || null
      });
    });
    return true;
  }

  if (message?.type === 'BAP_CLEAR_LATEST_INTERACTION') {
    if (!senderIsTrusted(sender, 'crm')) {
      sendResponse({ ok: false, error: 'UNTRUSTED_SENDER' });
      return true;
    }
    clearInteraction();
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'BAP_SEED_MANUAL_INTERACTION') {
    const raw = message.payload;
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
    const payload = raw && {
      source: 'manual', // cargado a mano en el popup: se autocompleta como antes
      origen: text(raw.origen, 100),
      producto: text(raw.producto, 200),
      motivo: text(raw.motivo, 200),
      descripcion: text(raw.descripcion, 200),
      exposicionCliente: text(raw.exposicionCliente, SECURITY_CONFIG.maxTranscriptChars)
    };
    if (!payload?.producto) {
      sendResponse({ ok: false, error: 'NO_PAYLOAD' });
      return true;
    }
    storageArea.set({
      bap_latestInteraction: payload,
      bap_latestUpdatedAt: new Date().toISOString()
    }, () => sendResponse({ ok: true, interaction: payload }));
    return true;
  }

  if (message?.type === 'BAP_CATALOG_SYNC_RESULT') {
    if (!senderIsTrusted(sender, 'crm')) {
      sendResponse({ ok: false, error: 'UNTRUSTED_SENDER' });
      return true;
    }
    const payload = message.payload;
    if (payload?.products && payload?.descriptionsByProductId) {
      chrome.storage.local.get([CATALOG_KEY], (data) => {
        const current = data[CATALOG_KEY] || {};
        const merged = mergeCatalogData(current, payload.products, payload.descriptionsByProductId);
        chrome.storage.local.set({ [CATALOG_KEY]: merged }, () => {
          sendResponse({ ok: true, productsCount: Object.keys(merged.productMap).length });
        });
      });
      return true;
    }
    sendResponse({ ok: false, error: 'NO_PAYLOAD' });
    return true;
  }

  return false;
});
