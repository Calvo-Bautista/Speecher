import { mergeCatalogData, CATALOG_KEY } from './popup/store.js';
import {
  PRODUCT_KEYWORDS,
  MOTIVO_KEYWORDS,
  DESCRIPCION_KEYWORDS,
  SECURITY_CONFIG,
  LAST_CLIENT_DOC_KEY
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

  if (message?.type === 'BAP_CONNECT_DOC_SEEN') {
    // Sólo el último documento visto, en chrome.storage.session (memoria; se
    // borra al cerrar el navegador). Nunca se guarda en disco ni como historial.
    if (!senderIsTrusted(sender, 'connect') || !chrome.storage.session) {
      sendResponse({ ok: false, error: 'UNTRUSTED_SENDER' });
      return true;
    }
    const tipo = String(message.payload?.tipo || '').toUpperCase();
    const numero = String(message.payload?.numero || '');
    if (!/^(DNI|LC|LE|CI|DU)$/.test(tipo) || !/^\d{6,8}$/.test(numero)) {
      sendResponse({ ok: false, error: 'INVALID_DOC' });
      return true;
    }
    chrome.storage.session.set({
      [LAST_CLIENT_DOC_KEY]: { tipo, numero, seenAt: Date.now() }
    }, () => sendResponse({ ok: true }));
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
