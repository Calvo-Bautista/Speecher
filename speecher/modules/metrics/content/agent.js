// Content script para la pantalla de atención de chats (/agent)
// Proyecta el widget flotante con métricas en vivo, tema oscuro por defecto, Drag & Drop y actualización en segundo plano.

(() => {
  const STORAGE_KEY = 'spv_connect_metrics';
  const MINIMIZED_KEY = 'spv_metrics_minimized';
  const POSITION_KEY = 'spv_metrics_widget_pos';
  const DASHBOARD_URL = 'https://spv-ivr-prod-sso.my.connect.aws/analytics-dashboards?reportArn=arn:aws:connect:us-east-1:470831212045:instance/21ee8f32-627a-42a3-ba9f-6949f7efe105/report/f88c70d7-c433-4047-a64e-9ecad1715d8b';
  const REFRESH_INTERVAL_MS = 120000; // 2 minutos
  const STALE_THRESHOLD_MS = 300000;  // 5 minutos

  let widgetEl = null;
  let currentMetrics = null;
  let isMinimized = false;
  let isSyncing = false;
  let syncTimeoutId = null;

  // Estado del arrastre (Drag & Drop)
  let isDragging = false;
  let dragMoved = false;
  let startX = 0;
  let startY = 0;
  let initialLeft = 0;
  let initialTop = 0;
  let savedPosition = null;

  // ── Utilidades seguras para Chrome Storage y Runtime ───────────────
  function runtimeReady() {
    try {
      return Boolean(globalThis.chrome?.runtime?.id);
    } catch (_) {
      return false;
    }
  }

  function safeStorageSet(data, callback) {
    if (!runtimeReady()) {
      if (typeof callback === 'function') callback();
      return;
    }
    try {
      chrome.storage.local.set(data, () => {
        void chrome.runtime?.lastError;
        if (typeof callback === 'function') callback();
      });
    } catch (_) {
      if (typeof callback === 'function') callback();
    }
  }

  function safeStorageGet(keys, callback) {
    if (!runtimeReady()) {
      if (typeof callback === 'function') callback({});
      return;
    }
    try {
      chrome.storage.local.get(keys, (res) => {
        void chrome.runtime?.lastError;
        if (typeof callback === 'function') callback(res || {});
      });
    } catch (_) {
      if (typeof callback === 'function') callback({});
    }
  }

  // ── Formateo y Estados ─────────────────────────────────────────────
  function formatTime(isoString) {
    if (!isoString) return 'Sin datos';
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return 'Sin datos';
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    } catch (_) {
      return 'Sin datos';
    }
  }

  function isStale(isoString) {
    if (!isoString) return true;
    const ts = Date.parse(isoString);
    if (isNaN(ts)) return true;
    return Date.now() - ts > STALE_THRESHOLD_MS;
  }

  function getStatusClass(isoString) {
    if (!isoString) return 'offline';
    return isStale(isoString) ? 'stale' : 'live';
  }

  function clampPosition(top, left, width, height) {
    const maxLeft = Math.max(0, window.innerWidth - width - 8);
    const maxTop = Math.max(0, window.innerHeight - height - 8);
    return {
      top: Math.min(Math.max(8, top), maxTop),
      left: Math.min(Math.max(8, left), maxLeft)
    };
  }

  function applyWidgetPosition(top, left) {
    const el = createOrGetWidget();
    const rect = el.getBoundingClientRect();
    const width = rect.width || (isMinimized ? 180 : 254);
    const height = rect.height || (isMinimized ? 36 : 130);

    const clamped = clampPosition(top, left, width, height);
    el.style.top = `${clamped.top}px`;
    el.style.left = `${clamped.left}px`;
    el.style.right = 'auto';
  }

  function createOrGetWidget() {
    if (widgetEl && document.body.contains(widgetEl)) return widgetEl;

    const existing = document.getElementById('spv-metrics-widget');
    if (existing) {
      widgetEl = existing;
      return widgetEl;
    }

    widgetEl = document.createElement('div');
    widgetEl.id = 'spv-metrics-widget';
    widgetEl.style.top = '12px';
    widgetEl.style.right = '18px';

    document.body.appendChild(widgetEl);
    return widgetEl;
  }

  // ── Drag & Drop y Clic sin conflictos ──────────────────────────────
  function initDragHandlers() {
    const el = createOrGetWidget();
    const dragHandle = isMinimized
      ? el.querySelector('.spv-metrics-pill')
      : el.querySelector('.spv-metrics-header');

    if (!dragHandle) return;

    dragHandle.addEventListener('pointerdown', (e) => {
      // Ignorar si el usuario pulsó en un botón de acción
      if (e.target.closest('.spv-metrics-btn')) return;

      isDragging = true;
      dragMoved = false;
      startX = e.clientX;
      startY = e.clientY;

      const rect = el.getBoundingClientRect();
      initialLeft = rect.left;
      initialTop = rect.top;

      dragHandle.setPointerCapture?.(e.pointerId);

      const card = el.querySelector('.spv-metrics-card') || el.querySelector('.spv-metrics-pill');
      card?.classList.add('is-dragging');
    });

    dragHandle.addEventListener('pointermove', (e) => {
      if (!isDragging) return;

      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      // Umbral de 5px para no confundir un clic con un arrastre
      if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
        dragMoved = true;
      }

      if (dragMoved) {
        const rect = el.getBoundingClientRect();
        const nextLeft = initialLeft + deltaX;
        const nextTop = initialTop + deltaY;

        const clamped = clampPosition(nextTop, nextLeft, rect.width, rect.height);
        el.style.top = `${clamped.top}px`;
        el.style.left = `${clamped.left}px`;
        el.style.right = 'auto';
      }
    });

    const onPointerUp = (e) => {
      if (!isDragging) return;
      isDragging = false;

      dragHandle.releasePointerCapture?.(e.pointerId);

      const card = el.querySelector('.spv-metrics-card') || el.querySelector('.spv-metrics-pill');
      card?.classList.remove('is-dragging');

      if (dragMoved) {
        // Se arrastró el widget: guardar la nueva posición
        const rect = el.getBoundingClientRect();
        savedPosition = { top: rect.top, left: rect.left };
        safeStorageSet({ [POSITION_KEY]: savedPosition });
      } else if (isMinimized) {
        // Clic simple en la pastilla sin arrastre: maximizar inmediatamente
        isMinimized = false;
        renderWidget();
        safeStorageSet({ [MINIMIZED_KEY]: false });
      }
    };

    dragHandle.addEventListener('pointerup', onPointerUp);
    dragHandle.addEventListener('pointercancel', onPointerUp);
  }

  // ── Renderizado del Widget ─────────────────────────────────────────
  function renderWidget() {
    const el = createOrGetWidget();
    const metrics = currentMetrics || {
      atendidos: '—',
      tiempoPromedio: '—',
      enFila: '—',
      updatedAt: null
    };

    const enFilaNum = parseInt(metrics.enFila, 10);
    const hasWaiting = !isNaN(enFilaNum) && enFilaNum > 0;
    const statusClass = getStatusClass(metrics.updatedAt);
    const timeText = formatTime(metrics.updatedAt);

    if (isMinimized) {
      el.innerHTML = `
        <div class="spv-metrics-pill" title="Métricas Connect (arrastrar para mover, clic para expandir)">
          <div class="spv-pill-badge ${hasWaiting ? 'alert' : ''}">
            <span>${hasWaiting ? '🔴' : '🟢'}</span>
            <span>${metrics.enFila} fila</span>
          </div>
          <div class="spv-pill-divider"></div>
          <div class="spv-pill-badge">
            <span>${metrics.atendidos} atendidos</span>
          </div>
          <span class="spv-pill-expand" title="Expandir">⤢</span>
        </div>
      `;

      initDragHandlers();
      if (savedPosition) {
        applyWidgetPosition(savedPosition.top, savedPosition.left);
      }
      return;
    }

    // Modo tarjeta completa (Tema oscuro)
    el.innerHTML = `
      <div class="spv-metrics-card">
        <div class="spv-metrics-header" title="Arrastrar para mover">
          <div class="spv-metrics-title-group">
            <span class="spv-metrics-drag-icon">⋮⋮</span>
            <span class="spv-metrics-dot ${statusClass}" title="${statusClass === 'live' ? 'Datos en vivo' : statusClass === 'stale' ? 'Datos demorados' : 'Sin conexión'}"></span>
            <span class="spv-metrics-title">Métricas Connect</span>
          </div>
          <div class="spv-metrics-actions">
            <button id="spv-metrics-sync-btn" class="spv-metrics-btn spv-metrics-btn-sync ${isSyncing ? 'spinning' : ''}" title="Actualizar ahora" aria-label="Actualizar">↻</button>
            <button id="spv-metrics-min-btn" class="spv-metrics-btn" title="Minimizar" aria-label="Minimizar">—</button>
          </div>
        </div>

        <div class="spv-metrics-grid">
          <div class="spv-metric-item metric-fila ${hasWaiting ? 'has-waiting' : ''}">
            <span class="spv-metric-label">En Fila</span>
            <span class="spv-metric-val">${metrics.enFila}</span>
          </div>
          <div class="spv-metric-item metric-atendidos">
            <span class="spv-metric-label">Atendidos</span>
            <span class="spv-metric-val">${metrics.atendidos}</span>
          </div>
          <div class="spv-metric-item metric-tiempo">
            <span class="spv-metric-label">T. Promedio</span>
            <span class="spv-metric-val">${metrics.tiempoPromedio}</span>
          </div>
        </div>

        <div class="spv-metrics-footer">
          <span class="spv-metrics-time">Act: ${timeText}</span>
          <span style="font-size: 8.5px; opacity: 0.65;">Speecher</span>
        </div>
      </div>
    `;

    // Botón de sincronización manual
    const syncBtn = el.querySelector('#spv-metrics-sync-btn');
    syncBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    syncBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerBackgroundSync(true);
    });

    // Botón de minimizar: cambia estado de inmediato y luego persiste seguro
    const minBtn = el.querySelector('#spv-metrics-min-btn');
    minBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    minBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      isMinimized = true;
      renderWidget();
      safeStorageSet({ [MINIMIZED_KEY]: true });
    });

    initDragHandlers();
    if (savedPosition) {
      applyWidgetPosition(savedPosition.top, savedPosition.left);
    }
  }

  // ── Sincronización en Segundo Plano (Iframe Oculto) ─────────────────
  function triggerBackgroundSync(force = false) {
    if (isSyncing) return;

    if (!force && currentMetrics?.updatedAt && !isStale(currentMetrics.updatedAt)) {
      return;
    }

    isSyncing = true;
    renderWidget();

    const oldFrame = document.getElementById('spv-metrics-hidden-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'spv-metrics-hidden-frame';
    iframe.src = DASHBOARD_URL;
    iframe.style.position = 'fixed';
    iframe.style.top = '-9999px';
    iframe.style.left = '-9999px';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = 'none';

    document.body.appendChild(iframe);

    clearTimeout(syncTimeoutId);
    syncTimeoutId = setTimeout(() => {
      isSyncing = false;
      const f = document.getElementById('spv-metrics-hidden-frame');
      if (f) f.remove();
      renderWidget();
    }, 28000);
  }

  function onMetricsReceived(metrics) {
    if (!metrics) return;
    currentMetrics = metrics;
    isSyncing = false;
    clearTimeout(syncTimeoutId);

    const f = document.getElementById('spv-metrics-hidden-frame');
    if (f) f.remove();

    renderWidget();
  }

  // 1. Escuchar postMessage del iframe
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'SPV_METRICS_EXTRACTED' && event.data?.payload) {
      onMetricsReceived(event.data.payload);
    }
  });

  // 2. Escuchar cambios de chrome.storage.local
  try {
    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[STORAGE_KEY]?.newValue) {
          onMetricsReceived(changes[STORAGE_KEY].newValue);
        }
      });
    }
  } catch (_) {}

  // 3. Escuchar mensajes runtime
  try {
    if (chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === 'SPV_METRICS_UPDATED' && message?.payload) {
          onMetricsReceived(message.payload);
        }
      });
    }
  } catch (_) {}

  // Reubicar si se redimensiona la ventana
  window.addEventListener('resize', () => {
    if (savedPosition) {
      applyWidgetPosition(savedPosition.top, savedPosition.left);
    }
  });

  // ── Inicialización ─────────────────────────────────────────────────
  function init() {
    safeStorageGet([STORAGE_KEY, MINIMIZED_KEY, POSITION_KEY], (data) => {
      isMinimized = Boolean(data[MINIMIZED_KEY]);
      if (data[STORAGE_KEY]) {
        currentMetrics = data[STORAGE_KEY];
      }
      if (data[POSITION_KEY]) {
        savedPosition = data[POSITION_KEY];
      }
      renderWidget();

      if (!currentMetrics || isStale(currentMetrics?.updatedAt)) {
        triggerBackgroundSync(false);
      }
    });

    setInterval(() => {
      triggerBackgroundSync(false);
    }, REFRESH_INTERVAL_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
