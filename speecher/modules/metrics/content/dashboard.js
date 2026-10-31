// Content script para el Dashboard de Analytics de Amazon Connect
// Extrae métricas en vivo (Atendidos, Tiempo Promedio, En Fila)

const STORAGE_KEY = 'spv_connect_metrics';
let lastBroadcastFingerprint = '';

function normalizeText(text) {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isTimeFormat(val) {
  return /^\d{1,2}:\d{2}(?::\d{2})?$/.test(String(val || '').trim());
}

function isIntegerFormat(val) {
  return /^\d+$/.test(String(val || '').trim());
}

function extractMetricsFromDOM() {
  let atendidos = null;
  let tiempoPromedio = null;
  let enFila = null;

  // 1. Estrategia Principal Exacta: contenedores de layoutSummaryRow__content
  const contents = Array.from(document.querySelectorAll('[class*="layoutSummaryRow__content"]'));

  if (contents.length > 0) {
    for (const c of contents) {
      const nameEl = c.querySelector('[class*="layoutSummaryRow__name"]');
      const valEl = c.querySelector('[class*="layoutSummaryRow__value"]');
      if (!valEl) continue;

      const name = normalizeText(nameEl?.textContent || nameEl?.innerText || '');
      const val = (valEl.textContent || valEl.innerText || '').trim();
      if (!val) continue;

      // Contactos en la cola / En fila
      if (name.includes('cola') || name.includes('fila') || name.includes('espera') || name.includes('queue')) {
        enFila = val;
      }
      // Contactos administrados / Atendidos
      else if (name.includes('administrado') || name.includes('atendido') || name.includes('atencion') || name.includes('handled')) {
        atendidos = val;
      }
      // Tiempo promedio de gestión / TMO
      else if (name.includes('tiempo promedio') || name.includes('gestion') || name.includes('duracion') || name.includes('tmo')) {
        tiempoPromedio = val;
      }
    }
  }

  // 2. Estrategia Secundaria: si no se resolvió por content, buscar valueNodes
  if (atendidos === null || tiempoPromedio === null || enFila === null) {
    const valueNodes = Array.from(
      document.querySelectorAll('[class*="layoutSummaryRow__value"], [class*="layoutSummaryRow"] [class*="value"]')
    ).filter((node) => {
      const text = (node.innerText || node.textContent || '').trim();
      return isTimeFormat(text) || isIntegerFormat(text);
    });

    for (const node of valueNodes) {
      const val = (node.innerText || node.textContent || '').trim();
      const parent = node.closest('[class*="layoutSummaryRow"], div');
      const textBlock = normalizeText(parent?.innerText || parent?.textContent || '');

      if (isTimeFormat(val) && tiempoPromedio === null) {
        tiempoPromedio = val;
      } else if (isIntegerFormat(val)) {
        if (/cola|fila|espera/.test(textBlock) && enFila === null) {
          enFila = val;
        } else if (/administrado|atendido|success/i.test(node.className + ' ' + textBlock) && atendidos === null) {
          atendidos = val;
        }
      }
    }
  }

  // Si encontramos al menos una métrica válida
  if (atendidos !== null || tiempoPromedio !== null || enFila !== null) {
    return {
      atendidos: atendidos !== null ? atendidos : '—',
      tiempoPromedio: tiempoPromedio !== null ? tiempoPromedio : '—',
      enFila: enFila !== null ? enFila : '—',
      updatedAt: new Date().toISOString()
    };
  }

  return null;
}

function broadcastMetrics(metrics) {
  if (!metrics) return;

  const fp = `${metrics.atendidos}|${metrics.tiempoPromedio}|${metrics.enFila}`;
  lastBroadcastFingerprint = fp;

  // 1. Guardar en chrome.storage.local
  try {
    if (chrome?.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEY]: metrics }, () => {
        void chrome.runtime?.lastError;
      });
    }
  } catch (_) {}

  // 2. Notificar por runtime si está disponible
  try {
    chrome.runtime?.sendMessage?.({
      type: 'SPV_METRICS_UPDATED',
      payload: metrics
    }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {}

  // 3. Si se está ejecutando dentro de un iframe (en /agent), enviar por postMessage
  if (window !== window.top) {
    try {
      window.parent.postMessage({
        type: 'SPV_METRICS_EXTRACTED',
        payload: metrics
      }, '*');
    } catch (_) {}
  }
}

function tryExtractAndBroadcast() {
  const metrics = extractMetricsFromDOM();
  if (metrics) {
    broadcastMetrics(metrics);
    return true;
  }
  return false;
}

// Inicialización y observación del DOM
let pollCount = 0;
const pollInterval = setInterval(() => {
  pollCount++;
  const success = tryExtractAndBroadcast();
  if (success && pollCount > 10) {
    clearInterval(pollInterval);
  }
  if (pollCount > 30) {
    clearInterval(pollInterval);
  }
}, 1500);

const observer = new MutationObserver(() => {
  tryExtractAndBroadcast();
});

if (document.body) {
  observer.observe(document.body, { childList: true, subtree: true });
} else {
  document.addEventListener('DOMContentLoaded', () => {
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

// Intervalo regular de resincronización cada 20 segundos
setInterval(() => {
  tryExtractAndBroadcast();
}, 20000);

// Ejecución inmediata
tryExtractAndBroadcast();
