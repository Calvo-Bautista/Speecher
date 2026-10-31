// Background service worker para el módulo de Métricas Connect
// Escucha y retransmite eventos de actualización de métricas de forma aislada.

const STORAGE_KEY = 'spv_connect_metrics';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'SPV_METRICS_UPDATED' && message?.payload) {
    chrome.storage.local.set({ [STORAGE_KEY]: message.payload }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === 'SPV_GET_METRICS') {
    chrome.storage.local.get([STORAGE_KEY], (data) => {
      sendResponse({ ok: true, metrics: data[STORAGE_KEY] || null });
    });
    return true;
  }
});

