// Content script para la pantalla de atención de chats (/agent)
// Proyecta el widget flotante con métricas en vivo, selector rápido de estados (Preparado, Back Office, Personal, Cerrar Sesión),
// tema oscuro por defecto, Drag & Drop y actualización en segundo plano.

(() => {
  const STORAGE_KEY = 'spv_connect_metrics';
  const MINIMIZED_KEY = 'spv_metrics_minimized';
  const POSITION_KEY = 'spv_metrics_widget_pos';
  const DASHBOARD_URL = 'https://spv-ivr-prod-sso.my.connect.aws/analytics-dashboards?reportArn=arn:aws:connect:us-east-1:470831212045:instance/21ee8f32-627a-42a3-ba9f-6949f7efe105/report/f88c70d7-c433-4047-a64e-9ecad1715d8b';
  const REFRESH_INTERVAL_MS = 120000; // 2 minutos
  const STALE_THRESHOLD_MS = 300000;  // 5 minutos

  // Estados principales de Amazon Connect
  const AGENT_STATES = [
    { id: 'preparado', label: 'Preparado', testIdSnippet: '7bae11fd', color: '#10b981' },
    { id: 'backoffice', label: 'Back Office', testIdSnippet: '809b5640', color: '#3b82f6' },
    { id: 'personal', label: 'Personal', testIdSnippet: 'bf9389d7', color: '#f59e0b' },
    { id: 'cerrarsesion', label: 'Cerrar Sesión', testIdSnippet: '347f9b23', color: '#ef4444' }
  ];

  // Palabras clave de estados conocidos de Amazon Connect para identificar el botón correcto
  const KNOWN_AGENT_STATES = [
    'preparado', 'cerrar sesion', 'cerrar', 'personal', 'back office', 'backoffice',
    'break', 'capacitacion', 'cgi', 'reunion equipo', 'reunion', 'llamado saliente', 'llamado',
    'hibrido', 'offline', 'disponible', 'en llamada'
  ];

  // Palabras clave para descartar botones que no son de estado (ej: botón del menú de Workspace)
  const NEGATIVE_TRIGGER_KEYWORDS = [
    'workspace', 'navegacion', 'menu', 'modulo', 'aplicacion', 'perfil', 'ayuda', 'help', 'search', 'buscar'
  ];

  let widgetEl = null;
  let currentMetrics = null;
  let isMinimized = false;
  let isSyncing = false;
  let syncTimeoutId = null;

  // Estado del agente detectado en Connect
  let currentAgentStateId = '';
  let currentAgentStateRaw = '';
  let isStateSwitching = false;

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

  function normalizeText(text) {
    return (text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function waitForElement(getter, timeoutMs = 1500, intervalMs = 60) {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        const el = getter();
        if (el) return resolve(el);
        if (Date.now() - start > timeoutMs) return resolve(null);
        setTimeout(check, intervalMs);
      };
      check();
    });
  }

  function dispatchMouseEvents(el) {
    if (!el) return;
    const events = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
    events.forEach((eventType) => {
      el.dispatchEvent(
        new MouseEvent(eventType, {
          bubbles: true,
          cancelable: true,
          view: window,
          buttons: 1
        })
      );
    });
  }

  // ── Búsqueda profunda en Documento, Frames y Shadow DOM ────────────
  function getAllRoots() {
    const roots = [document];
    const visited = new Set(roots);

    function scan(node) {
      if (!node) return;
      try {
        const all = node.querySelectorAll ? node.querySelectorAll('*') : [];
        for (const el of all) {
          if (el.shadowRoot && !visited.has(el.shadowRoot)) {
            visited.add(el.shadowRoot);
            roots.push(el.shadowRoot);
            scan(el.shadowRoot);
          }
          if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
            try {
              const doc = el.contentDocument || el.contentWindow?.document;
              if (doc && !visited.has(doc)) {
                visited.add(doc);
                roots.push(doc);
                scan(doc);
              }
            } catch (_) {}
          }
        }
      } catch (_) {}
    }

    scan(document);
    return roots;
  }

  // ── Detección y Cambio de Estado en Amazon Connect ──────────────────
  function getConnectTriggerButton() {
    const roots = getAllRoots();
    const candidates = [];

    for (const root of roots) {
      try {
        const btns = Array.from(
          root.querySelectorAll(
            'button[id*="awsui-button-dropdown__trigger"], button[class*="awsui_trigger-button"], button[class*="awsui_test-utils-button-trigger"], button[aria-haspopup="true"]'
          )
        );
        candidates.push(...btns);
      } catch (_) {}
    }

    if (candidates.length === 0) return null;

    let bestBtn = null;
    let bestScore = -999;

    for (const btn of candidates) {
      const contentSpan = btn.querySelector('[class*="awsui_content"]') || btn;
      const text = (contentSpan.textContent || btn.getAttribute('aria-label') || btn.getAttribute('title') || '').trim();
      const norm = normalizeText(text);

      let score = 0;

      // Descartar botones de navegación de Workspace
      if (NEGATIVE_TRIGGER_KEYWORDS.some((neg) => norm.includes(neg))) {
        score -= 100;
      }

      // Priorizar botones cuyo texto coincida con un estado de agente conocido
      if (KNOWN_AGENT_STATES.some((state) => norm.includes(state))) {
        score += 100;
      }

      // Atributos de dropdown nativo de AWS Connect
      if (btn.getAttribute('aria-haspopup') === 'true') {
        score += 10;
      }
      if (btn.id && btn.id.includes('awsui-button-dropdown__trigger')) {
        score += 5;
      }
      if (btn.getAttribute('data-analytics-funnel-value')) {
        score += 5;
      }

      if (score > bestScore) {
        bestScore = score;
        bestBtn = btn;
      }
    }

    if (bestScore > 0) return bestBtn;

    // Fallback: primer botón candidato que no sea Workspace
    return (
      candidates.find((b) => {
        const t = normalizeText(b.textContent || b.getAttribute('aria-label') || '');
        return !t.includes('workspace');
      }) || null
    );
  }

  function detectCurrentAgentState() {
    const trigger = getConnectTriggerButton();
    if (!trigger) return;

    const contentSpan = trigger.querySelector('[class*="awsui_content"]') || trigger;
    const rawText = (contentSpan.textContent || trigger.getAttribute('aria-label') || trigger.getAttribute('title') || '').trim();
    if (!rawText) return;

    const norm = normalizeText(rawText);
    // Si por alguna razón leyó un botón de navegación, no asignarlo
    if (norm.includes('workspace')) return;

    currentAgentStateRaw = rawText;

    if (norm.includes('preparado')) {
      currentAgentStateId = 'preparado';
    } else if (norm.includes('back office') || norm.includes('backoffice')) {
      currentAgentStateId = 'backoffice';
    } else if (norm.includes('personal')) {
      currentAgentStateId = 'personal';
    } else if (norm.includes('cerrar sesion') || norm.includes('cerrar')) {
      currentAgentStateId = 'cerrarsesion';
    } else {
      currentAgentStateId = '';
    }
  }

  function findDropdownStateOption(target) {
    const roots = getAllRoots();
    for (const root of roots) {
      try {
        const items = Array.from(
          root.querySelectorAll(
            'ul[role="menu"] li, [class*="awsui_options-list"] li, li[data-testid*="agent-state"]'
          )
        );
        const match = items.find((li) => {
          const testId = (li.getAttribute('data-testid') || '').toLowerCase();
          const text = normalizeText(li.textContent || '');
          if (target.testIdSnippet && testId.includes(target.testIdSnippet.toLowerCase())) return true;
          return text.includes(normalizeText(target.label));
        });
        if (match) return match;
      } catch (_) {}
    }
    return null;
  }

  async function setConnectAgentState(targetStateId) {
    const target = AGENT_STATES.find((s) => s.id === targetStateId);
    if (!target || isStateSwitching) return;

    detectCurrentAgentState();
    if (currentAgentStateId === targetStateId) {
      return; // Ya está en este estado
    }

    isStateSwitching = true;
    renderWidget();

    try {
      const trigger = getConnectTriggerButton();
      if (!trigger) {
        console.warn('Speecher: No se encontró el botón de estado de Amazon Connect');
        return;
      }

      // Si el desplegable no está abierto, hacer clic en el disparador para abrirlo
      const isExpanded = trigger.getAttribute('aria-expanded') === 'true';
      if (!isExpanded) {
        dispatchMouseEvents(trigger);
      }

      // Esperar a que la lista de opciones aparezca en el DOM (en el documento o en un iframe)
      const targetOption = await waitForElement(() => findDropdownStateOption(target), 1800, 50);

      if (targetOption) {
        const clickable = targetOption.querySelector('[role="menuitem"]') || targetOption.querySelector('span') || targetOption;
        dispatchMouseEvents(clickable);

        // Esperar brevemente a que impacte
        await new Promise((r) => setTimeout(r, 300));
      } else {
        // Si no se encontró la opción y nosotros abrimos el menú, cerrarlo
        if (!isExpanded && trigger.getAttribute('aria-expanded') === 'true') {
          dispatchMouseEvents(trigger);
        }
      }
    } catch (err) {
      console.warn('Speecher: Error cambiando estado de agente en Connect', err);
    } finally {
      isStateSwitching = false;
      detectCurrentAgentState();
      renderWidget();
    }
  }

  // ── Formateo y Estados de Métricas ─────────────────────────────────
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
    const width = rect.width || (isMinimized ? 240 : 256);
    const height = rect.height || (isMinimized ? 36 : 220);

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
      if (e.target.closest('.spv-metrics-btn') || e.target.closest('.spv-status-btn')) return;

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
        const rect = el.getBoundingClientRect();
        savedPosition = { top: rect.top, left: rect.left };
        safeStorageSet({ [POSITION_KEY]: savedPosition });
      } else if (isMinimized) {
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
    detectCurrentAgentState();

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
    const displayState = currentAgentStateRaw || 'Desconocido';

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
          ${currentAgentStateRaw ? `
            <div class="spv-pill-divider"></div>
            <div class="spv-pill-badge state-badge">
              <span class="spv-pill-state-dot state-${currentAgentStateId || 'custom'}"></span>
              <span>${currentAgentStateRaw}</span>
            </div>
          ` : ''}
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

        <!-- Selector Rápido de Estados de Amazon Connect -->
        <div class="spv-status-section">
          <div class="spv-status-header">
            <span class="spv-status-title">Estado del Agente</span>
            <span class="spv-status-current-badge state-${currentAgentStateId || 'custom'}">${displayState}</span>
          </div>
          <div class="spv-status-grid">
            ${AGENT_STATES.map((s) => `
              <button
                type="button"
                class="spv-status-btn status-${s.id} ${currentAgentStateId === s.id ? 'active' : ''} ${isStateSwitching ? 'loading' : ''}"
                data-state="${s.id}"
                title="Cambiar estado a ${s.label}"
              >
                <span class="spv-status-dot"></span>
                <span>${s.label}</span>
              </button>
            `).join('')}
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

    // Botón de minimizar
    const minBtn = el.querySelector('#spv-metrics-min-btn');
    minBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    minBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      isMinimized = true;
      renderWidget();
      safeStorageSet({ [MINIMIZED_KEY]: true });
    });

    // Botones de cambio de estado
    el.querySelectorAll('.spv-status-btn').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const stateId = btn.dataset.state;
        if (stateId) {
          setConnectAgentState(stateId);
        }
      });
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

  // ── Observador del Estado del Agente en Connect ─────────────────────
  // Detecta automáticamente si el agente cambia de estado desde Connect
  function initAgentStateObserver() {
    const checkState = () => {
      const oldState = currentAgentStateId;
      const oldRaw = currentAgentStateRaw;
      detectCurrentAgentState();
      if (oldState !== currentAgentStateId || oldRaw !== currentAgentStateRaw) {
        renderWidget();
      }
    };

    // Revisar periódicamente
    setInterval(checkState, 2000);

    // Observar mutaciones en el DOM para reacción instantánea
    try {
      const observer = new MutationObserver(() => {
        checkState();
      });
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      }
    } catch (_) {}
  }

  // ── Inicialización ─────────────────────────────────────────────────
  function init() {
    detectCurrentAgentState();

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

    initAgentStateObserver();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
