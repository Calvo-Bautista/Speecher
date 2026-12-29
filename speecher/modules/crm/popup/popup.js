import {
  loadCatalog,
  syncCatalogWithCRM,
  exportCatalogAsDataJs,
  loadStats,
  sortedDescriptions,
  normalizeForMatch
} from './store.js';
import { PRODUCT_MAP as BASE_PRODUCT_MAP } from './data.js';
import {
  LAST_CLIENT_DOC_KEY,
  SECURITY_CONFIG,
  MANUAL_LOAD_PREFIX,
  MANUAL_LOAD_TIMEOUT_MS,
  MANUAL_LOAD_KEEP_MS
} from '../config.js';

const MAX_SUGGESTIONS = 8;
const CONNECT_URLS = ['https://*.my.connect.aws/*', 'https://*.amazonaws.com/connect/*'];
const CRM_URL = 'https://supervielle.crm.dynamics.com/*';
const DNI_RE = /^\d{6,8}$/;
const DOC_TYPE_RE = /^(DNI|LC|LE|CI|DU)$/;

/*
 * Se inyecta en cada frame de Amazon Connect: devuelve los documentos que se
 * ven en el título del perfil del cliente, p.ej. "DNI 12345678 | NOMBRE |
 * APELLIDO" o "LC 5109620 | …" (h2.attribute-section-title). Ignora frames
 * ocultos y el chat, donde el cliente podría escribir otro número. Tiene que
 * ser autocontenida (corre en la página).
 */
export function readDniInFrame() {
  if (!document.body || window.innerWidth === 0 || window.innerHeight === 0) return [];
  const DOC = /^\s*(DNI|LC|LE|CI|DU)\s*:?\s*(\d{1,2}\.?\d{3}\.?\d{3}|\d{6})\s*(\||$)/i;
  const CHAT = '[role="log"], [data-testid="chat-transcript"], .chat-transcript, .transcript, textarea, [contenteditable="true"], input';
  const found = new Map();
  const visible = (el) => el && !el.closest(CHAT) && el.getClientRects().length > 0;
  const add = (text, el) => {
    const m = String(text || '').match(DOC);
    if (!m || !visible(el)) return;
    const numero = m[2].replace(/\./g, '');
    found.set(numero, { tipo: m[1].toUpperCase(), numero });
  };
  // 1) Título del perfil de Customer Profiles.
  document.querySelectorAll('h2.attribute-section-title').forEach((h) => add(h.textContent, h));
  // 2) Si cambia la clase, cualquier texto que empiece con "DNI/LC/LE 123…".
  if (!found.size) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) add(node.nodeValue, node.parentElement);
  }
  return [...found.values()];
}

/*
 * Documento del cliente que el agente tiene en pantalla en Connect. Si no hay
 * ninguno o hay más de uno distinto (chats en paralelo, varias pestañas), no
 * se elige: la carga queda bloqueada.
 */
async function readConnectDni() {
  const tabs = await chrome.tabs.query({ url: CONNECT_URLS });
  if (!tabs.length) return { error: 'No hay una pestaña de Amazon Connect abierta.' };
  const found = new Map();
  for (const tab of tabs) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: readDniInFrame
      });
      for (const r of results || []) {
        for (const doc of Array.isArray(r?.result) ? r.result : []) {
          if (DNI_RE.test(doc?.numero) && DOC_TYPE_RE.test(doc?.tipo)) found.set(doc.numero, doc);
        }
      }
    } catch (_e) { /* pestaña sin acceso: seguimos */ }
  }
  if (found.size === 0) return { error: 'No se ve el documento del cliente en Amazon Connect (abrí su perfil).' };
  if (found.size > 1) {
    const list = [...found.values()].map((d) => `${d.tipo} ${d.numero}`).join(', ');
    return { ambiguous: true, error: `Hay más de un cliente a la vista en Connect (${list}): dejá abierto sólo su chat o ingresá el documento.` };
  }
  const [doc] = found.values();
  return { dni: doc.numero, tipo: doc.tipo };
}

function sendToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, noReceiver: true });
        return;
      }
      resolve(response || { ok: false, error: 'Sin respuesta del CRM.' });
    });
  });
}

// Manda el mensaje a la primera pestaña de Dynamics que responda (todas comparten la sesión).
async function sendToCrm(message) {
  const tabs = await chrome.tabs.query({ url: CRM_URL });
  if (!tabs.length) throw new Error('No hay ninguna pestaña de Dynamics CRM abierta.');
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const tab of tabs) {
    const res = await sendToTab(tab.id, message);
    if (!res?.noReceiver) return res;
  }
  throw new Error('Recargá la pestaña de Dynamics (F5) para que Speecher pueda conectarse.');
}

// Último documento que se vio en Connect (lo guarda connect-doc.js vía el service worker).
async function readLastDoc() {
  try {
    const data = await chrome.storage.session.get(LAST_CLIENT_DOC_KEY);
    const doc = data?.[LAST_CLIENT_DOC_KEY];
    if (!doc || !DNI_RE.test(doc.numero) || !DOC_TYPE_RE.test(doc.tipo)) return null;
    if (!(Date.now() - doc.seenAt < SECURITY_CONFIG.lastClientDocMs)) return null;
    return doc;
  } catch (_e) {
    return null;
  }
}

export function minutesAgo(ts) {
  const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return `hace ${h} h ${min % 60} min`;
}

/*
 * Qué cliente se va a cargar, en este orden:
 *  - manual: el documento que escribió el agente;
 *  - connect: el que está a la vista en Connect;
 *  - ultimo: si no hay ninguno a la vista (chat cerrado), el último que se vio.
 * Con dos clientes a la vista no se elige: hay que ingresar el documento.
 * Devuelve { dni, tipo, source, seenAt?, customer } o { ..., error }.
 */
export async function resolveTarget({ manual = null, manualTipo = '' } = {}) {
  let doc;
  if (manual) {
    doc = { dni: manual, tipo: DOC_TYPE_RE.test(manualTipo) ? manualTipo : 'Doc.', source: 'manual' };
  } else {
    const live = await readConnectDni();
    if (live.dni) {
      doc = { ...live, source: 'connect' };
    } else if (live.ambiguous) {
      return live;
    } else {
      const last = await readLastDoc();
      if (!last) return { error: 'No hay ningún cliente en Connect ni uno reciente: ingresá el documento.' };
      doc = { dni: last.numero, tipo: last.tipo, source: 'ultimo', seenAt: last.seenAt };
    }
  }
  try {
    // El tipo desempata clientes con el mismo número (LE 123456 y LC 123456).
    const tipo = DOC_TYPE_RE.test(doc.tipo) ? doc.tipo : '';
    const res = await sendToCrm({ type: 'BAP_CRM_FIND_CUSTOMER', dni: doc.dni, tipo });
    if (!res?.ok || !res.customer?.id) return { ...doc, error: res?.error || 'No se encontró el cliente en el CRM.' };
    return { ...doc, customer: { id: res.customer.id, name: res.customer.name || '' } };
  } catch (e) {
    return { ...doc, error: e.message || String(e) };
  }
}

/*
 * Busca productos por código o por nombre. Cada palabra escrita tiene que
 * aparecer en el nombre (sin tildes ni mayúsculas). Orden: código exacto,
 * código que empieza igual, nombre que empieza igual y luego alfabético.
 */
export function searchProducts(query, productMap) {
  const q = normalizeForMatch(query);
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const rank = ([code, name]) => {
    const n = normalizeForMatch(name);
    if (code === q) return 0;
    if (code.startsWith(q)) return 1;
    if (n.startsWith(q)) return 2;
    return 3;
  };
  return Object.entries(productMap || {})
    .filter(([code, name]) => {
      const n = normalizeForMatch(name);
      return code.startsWith(q) || tokens.every((t) => n.includes(t));
    })
    .sort((a, b) => rank(a) - rank(b) || a[1].localeCompare(b[1]))
    .slice(0, MAX_SUGGESTIONS)
    .map(([code, name]) => ({ code, name }));
}

document.addEventListener('DOMContentLoaded', () => {
  const productCodeInput = document.getElementById('productCode');
  const productNameLabel = document.getElementById('productName');
  const descriptionSelect = document.getElementById('description');
  const expositionInput = document.getElementById('exposition');
  const submitBtn = document.getElementById('submitBtn');
  const openSpeecherBtn = document.getElementById('openSpeecherBtn');
  const statusDiv = document.getElementById('status');
  const helpBtn = document.getElementById('helpBtn');
  const helpPanel = document.getElementById('helpPanel');
  const helpClose = document.getElementById('helpClose');
  const syncCatalogBtn = document.getElementById('syncCatalogBtn');
  const catalogMeta = document.getElementById('catalogMeta');
  const exportDataJsBtn = document.getElementById('exportDataJsBtn');
  const helpList = helpPanel?.querySelector('.help-list');
  const suggestionsList = document.getElementById('productSuggestions');
  const customerBox = document.getElementById('customerTarget');
  const customerDni = document.getElementById('customerDni');
  const customerName = document.getElementById('customerName');
  const customerSource = document.getElementById('customerSource');
  const manualDocToggle = document.getElementById('manualDocToggle');
  const manualDocRow = document.getElementById('manualDocRow');
  const manualDocInput = document.getElementById('manualDocInput');
  const manualDocType = document.getElementById('manualDocType');
  const manualDocBtn = document.getElementById('manualDocBtn');
  const pendingLoads = document.getElementById('pendingLoads');
  let target = null; // { dni, customer } que se le mostró al agente
  let targetRequest = 0;
  let recoveredKey = null; // carga fallida que se está reintentando
  let recoveredDni = null;
  let suggestions = [];
  let activeSuggestion = -1;

  let currentStats = {};
  let currentCatalog = { productMap: {}, descriptions: {} };

  loadStats((stats) => { currentStats = stats; });

  function setStatus(message, color) {
    statusDiv.textContent = message;
    statusDiv.style.color = color || '#059669';
  }

  const SOURCE_LABEL = {
    connect: () => 'Cliente en Connect',
    ultimo: (t) => `Último cliente abierto (${minutesAgo(t.seenAt)})`,
    manual: () => 'Documento ingresado a mano'
  };

  function showTarget(t) {
    customerBox.classList.toggle('ok', Boolean(t?.customer) && t.source !== 'ultimo');
    customerBox.classList.toggle('stale', Boolean(t?.customer) && t.source === 'ultimo');
    customerBox.classList.toggle('error', Boolean(t?.error));
    customerSource.textContent = SOURCE_LABEL[t?.source]?.(t) || 'Cliente';
    customerDni.textContent = t?.dni ? `${t.tipo || 'Doc.'} ${t.dni}` : 'Sin documento';
    customerName.textContent = t?.customer ? (t.customer.name || 'Cliente del CRM') : (t?.error || '');
    manualDocToggle.textContent = t?.source === 'manual' ? 'Usar Connect' : 'Ingresar documento';
  }

  async function refreshTarget(options) {
    customerDni.textContent = 'Buscando cliente…';
    customerName.textContent = '';
    target = null;
    const request = ++targetRequest;
    const found = await resolveTarget(options);
    // Si mientras tanto se pidió otro cliente, vale el último pedido.
    if (request !== targetRequest) return;
    target = found;
    showTarget(target);
  }

  manualDocToggle.addEventListener('click', () => {
    if (target?.source === 'manual') {
      manualDocRow.hidden = true;
      manualDocInput.value = '';
      manualDocType.value = '';
      refreshTarget();
      return;
    }
    manualDocRow.hidden = !manualDocRow.hidden;
    if (!manualDocRow.hidden) manualDocInput.focus();
  });

  async function searchManualDoc() {
    const dni = manualDocInput.value.replace(/[.\s-]/g, '');
    if (!DNI_RE.test(dni)) {
      setStatus('Error: el documento tiene que tener entre 6 y 8 números.', '#e11d48');
      return;
    }
    setStatus('', '');
    manualDocBtn.disabled = true;
    try {
      await refreshTarget({ manual: dni, manualTipo: manualDocType.value });
    } finally {
      manualDocBtn.disabled = false;
    }
  }

  manualDocBtn.addEventListener('click', searchManualDoc);
  manualDocInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchManualDoc();
    }
  });

  function updateCatalogMeta() {
    if (!catalogMeta) return;
    const count = Object.keys(currentCatalog.productMap || {}).length;
    if (currentCatalog.lastSyncedAt) {
      const d = new Date(currentCatalog.lastSyncedAt);
      const dateStr = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      catalogMeta.textContent = `Sincronizado: ${dateStr} (${count} productos)`;
    } else {
      catalogMeta.textContent = `Base local inicial (${count} productos)`;
    }
  }

  function renderHelpList() {
    if (!helpList) return;
    helpList.innerHTML = '';
    const map = currentCatalog.productMap || {};
    Object.keys(map).sort((a, b) => a.localeCompare(b)).forEach((code) => {
      const li = document.createElement('li');
      const codeEl = document.createElement('code');
      codeEl.textContent = code;
      li.append(codeEl, document.createTextNode(` — ${map[code]}`));
      if (!(code in BASE_PRODUCT_MAP)) {
        // Producto agregado por la sincronización: el código lo generó Speecher.
        const tag = document.createElement('span');
        tag.className = 'auto-code';
        tag.textContent = ' (código automático)';
        li.appendChild(tag);
      }
      helpList.appendChild(li);
    });
    updateCatalogMeta();
  }

  function updateDescriptions(code) {
    descriptionSelect.innerHTML = '';
    sortedDescriptions(code, currentStats, currentCatalog.descriptions).forEach((desc) => {
      const opt = document.createElement('option');
      opt.value = desc;
      opt.textContent = desc;
      descriptionSelect.appendChild(opt);
    });
    descriptionSelect.disabled = false;
  }

  // Cargas en segundo plano: en curso, o fallidas con lo que se había escrito.
  async function renderPendingLoads() {
    const all = await chrome.storage.session.get(null);
    const now = Date.now();
    const loads = Object.entries(all)
      .filter(([key]) => key.startsWith(MANUAL_LOAD_PREFIX))
      .sort((a, b) => b[1].startedAt - a[1].startedAt);
    const expired = loads.filter(([, l]) => now - l.startedAt > MANUAL_LOAD_KEEP_MS).map(([key]) => key);
    if (expired.length) chrome.storage.session.remove(expired);

    pendingLoads.replaceChildren(...loads.filter(([key]) => !expired.includes(key)).map(([key, load]) => {
      // Una carga "en curso" más vieja que el límite quedó cortada.
      const running = load.state === 'pending' && now - load.startedAt < MANUAL_LOAD_TIMEOUT_MS + 5000;
      const box = document.createElement('div');
      box.className = `pending-load${running ? '' : ' failed'}`;
      const title = document.createElement('strong');
      title.textContent = `${running ? 'Cargando en segundo plano' : 'Carga sin confirmar'}: ${load.tipo} ${load.payload.dni}`;
      const detail = document.createElement('span');
      detail.textContent = running
        ? `${load.payload.productoNombre} · ${load.payload.descripcion}`
        : (load.error || 'Se interrumpió. Revisá en Dynamics si quedó cargada antes de reintentar.');
      box.append(title, detail);
      if (!running) {
        const actions = document.createElement('div');
        actions.className = 'pending-actions';
        const button = (text, onClick) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'link-btn';
          b.textContent = text;
          b.addEventListener('click', onClick);
          actions.appendChild(b);
        };
        button('Recuperar', () => recoverLoad(key, load));
        button('Descartar', async () => {
          if (recoveredKey === key) recoveredKey = null;
          await chrome.storage.session.remove(key);
          renderPendingLoads();
        });
        box.appendChild(actions);
      }
      return box;
    }));
  }

  // Vuelve a completar el formulario, siempre con el cliente de esa carga.
  function recoverLoad(key, load) {
    recoveredKey = key;
    recoveredDni = load.payload.dni;
    selectProduct(load.code);
    descriptionSelect.value = load.payload.descripcion;
    expositionInput.value = load.payload.exposicion;
    manualDocRow.hidden = false;
    manualDocInput.value = load.payload.dni;
    manualDocType.value = DOC_TYPE_RE.test(load.tipo) ? load.tipo : '';
    setStatus('Datos recuperados: revisalos y volvé a cargar.', '#6b7280');
    refreshTarget({ manual: load.payload.dni, manualTipo: manualDocType.value });
  }

  renderPendingLoads();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && Object.keys(changes).some((k) => k.startsWith(MANUAL_LOAD_PREFIX))) renderPendingLoads();
  });

  // Carga inicial offline-first del catálogo
  loadCatalog((catalog) => {
    currentCatalog = catalog;
    renderHelpList();
  });

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (tab?.url && (tab.url.includes('.my.connect.aws') || tab.url.includes('.amazonaws.com/connect'))) {
      chrome.tabs.sendMessage(tab.id, { type: 'BAP_CLICK_EXTERNAL_CRM_LINK' }, () => {
        void chrome.runtime.lastError;
      });
    }
  });

  // Le damos un momento a Connect por si el clic en "Link CRM" abre la ficha.
  setTimeout(() => { if (!targetRequest) refreshTarget(); }, 300);

  helpBtn?.addEventListener('click', () => { helpPanel.hidden = !helpPanel.hidden; });
  helpClose?.addEventListener('click', () => { helpPanel.hidden = true; });

  syncCatalogBtn?.addEventListener('click', () => {
    syncCatalogBtn.disabled = true;
    syncCatalogBtn.classList.add('syncing');
    setStatus('Sincronizando catálogo con Dynamics CRM…', '#6b7280');

    syncCatalogWithCRM((res) => {
      syncCatalogBtn.disabled = false;
      syncCatalogBtn.classList.remove('syncing');

      if (!res.ok) {
        setStatus(res.message || 'No se pudo sincronizar el catálogo.', '#e11d48');
        return;
      }

      currentCatalog = res.catalog;
      renderHelpList();
      const cambios = [
        res.added?.length ? `${res.added.length} nuevo${res.added.length === 1 ? '' : 's'}` : '',
        res.removed?.length ? `${res.removed.length} quitado${res.removed.length === 1 ? '' : 's'}` : ''
      ].filter(Boolean).join(', ');
      setStatus(`¡Catálogo actualizado! ${res.productsCount} productos${cambios ? ` (${cambios})` : ''}.`, '#059669');
      if (res.added?.length || res.removed?.length) {
        console.info('Speecher catálogo · nuevos:', res.added, '· quitados:', res.removed);
      }

      const code = resolveProductCode();
      if (code) selectProduct(code);
    });
  });

  exportDataJsBtn?.addEventListener('click', () => {
    const text = exportCatalogAsDataJs(currentCatalog);
    const blob = new Blob([text], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'data.js';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
    setStatus('Descargando data.js actualizado…', '#059669');
  });

  function hideSuggestions() {
    suggestions = [];
    activeSuggestion = -1;
    suggestionsList.hidden = true;
    suggestionsList.replaceChildren();
    productCodeInput.setAttribute('aria-expanded', 'false');
  }

  function renderSuggestions() {
    suggestionsList.replaceChildren();
    suggestions.forEach((item, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `productSuggestion${i}`;
      li.className = i === activeSuggestion ? 'active' : '';
      li.setAttribute('aria-selected', String(i === activeSuggestion));
      const codeEl = document.createElement('code');
      codeEl.textContent = item.code;
      const nameEl = document.createElement('span');
      nameEl.textContent = item.name;
      li.append(codeEl, nameEl);
      // mousedown para elegir antes de que el input pierda el foco.
      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        selectProduct(item.code);
      });
      suggestionsList.appendChild(li);
    });
    suggestionsList.hidden = suggestions.length === 0;
    productCodeInput.setAttribute('aria-expanded', String(!suggestionsList.hidden));
    if (activeSuggestion >= 0) productCodeInput.setAttribute('aria-activedescendant', `productSuggestion${activeSuggestion}`);
    else productCodeInput.removeAttribute('aria-activedescendant');
  }

  function clearProduct(message) {
    productNameLabel.textContent = message;
    productNameLabel.style.color = '#e11d48';
    descriptionSelect.innerHTML = '<option value="">Seleccioná un producto primero</option>';
    descriptionSelect.disabled = true;
  }

  function selectProduct(code) {
    const map = currentCatalog.productMap || {};
    if (!map[code]) return;
    productCodeInput.value = code;
    productNameLabel.textContent = `→ ${map[code]}`;
    productNameLabel.style.color = '#059669';
    updateDescriptions(code);
    hideSuggestions();
  }

  // Código escrito, o el único producto que coincide con lo escrito.
  function resolveProductCode() {
    const map = currentCatalog.productMap || {};
    const typed = productCodeInput.value.toLowerCase().trim();
    if (map[typed]) return typed;
    const matches = searchProducts(productCodeInput.value, map);
    return matches.length === 1 ? matches[0].code : '';
  }

  productCodeInput.addEventListener('input', () => {
    const typed = productCodeInput.value.toLowerCase().trim();
    const map = currentCatalog.productMap || {};
    if (!typed) {
      hideSuggestions();
      clearProduct('');
      return;
    }
    suggestions = searchProducts(productCodeInput.value, map);
    activeSuggestion = -1;
    renderSuggestions();
    const resolved = map[typed] ? typed : (suggestions.length === 1 ? suggestions[0].code : '');
    if (resolved) {
      productNameLabel.textContent = `→ ${map[resolved]}`;
      productNameLabel.style.color = '#059669';
      updateDescriptions(resolved);
    } else {
      clearProduct(suggestions.length ? 'Elegí un producto de la lista' : 'Sin productos que coincidan');
    }
  });

  productCodeInput.addEventListener('keydown', (event) => {
    if (suggestionsList.hidden || !suggestions.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activeSuggestion = (activeSuggestion + step + suggestions.length) % suggestions.length;
      renderSuggestions();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selectProduct(suggestions[Math.max(activeSuggestion, 0)].code);
    } else if (event.key === 'Escape') {
      hideSuggestions();
    }
  });

  productCodeInput.addEventListener('blur', () => setTimeout(hideSuggestions, 120));

  submitBtn.addEventListener('click', async () => {
    const code = resolveProductCode();
    const map = currentCatalog.productMap || {};
    const producto = map[code];
    const descripcion = descriptionSelect.value;
    const exposicion = expositionInput.value.trim();
    if (submitBtn.disabled) return;

    if (!producto) {
      setStatus('Error: elegí un producto (código o nombre).', '#e11d48');
      return;
    }
    if (!descripcion) {
      setStatus('Error: seleccioná una descripción.', '#e11d48');
      return;
    }

    submitBtn.disabled = true;
    try {
      const now = target;
      if (!now?.customer) throw new Error(now?.error || 'Elegí el cliente: ingresá su documento.');
      if (now.source === 'connect') {
        // Si en Connect ahora se ve OTRO cliente, se cancela. Si el chat se
        // cerró, se sigue con el que se le mostró al agente.
        setStatus('Verificando el cliente…', '#6b7280');
        const live = await readConnectDni();
        if (live.dni && (live.dni !== now.dni || live.tipo !== now.tipo)) {
          throw new Error('El cliente en pantalla cambió: revisá el documento y volvé a cargar.');
        }
      }
      // crm-api vuelve a buscar el documento y exige que dé el mismo cliente.

      // Sigue en segundo plano (background-load.js), que avisa con un toast.
      setStatus('Enviando a segundo plano…', '#6b7280');
      const res = await chrome.runtime.sendMessage({
        type: 'BAP_LOAD_INTERACTION',
        load: {
          code,
          tipo: now.tipo || 'Doc.',
          customerName: now.customer.name || '',
          // Sólo reemplaza a la fallida si es para el mismo cliente.
          replaces: recoveredDni === now.dni ? recoveredKey : null,
          payload: {
            dni: now.dni,
            tipo: DOC_TYPE_RE.test(now.tipo) ? now.tipo : '',
            customerId: now.customer.id,
            productoNombre: producto,
            productId: currentCatalog.productIds?.[code] || null,
            descripcion,
            exposicion
          }
        }
      });
      if (!res?.ok) throw new Error(res?.error || 'No se pudo iniciar la carga.');
      window.close();
    } catch (error) {
      console.error('Speecher CRM:', error);
      setStatus(`Error: ${error.message || error}`, '#e11d48');
      submitBtn.disabled = false;
    }
  });

  openSpeecherBtn.addEventListener('click', async () => {
    const url = chrome.runtime.getURL('app.html');
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find((tab) => tab.url === url);
    if (existing?.id) {
      await chrome.tabs.update(existing.id, { active: true });
    } else {
      await chrome.tabs.create({ url });
    }
    window.close();
  });
});
