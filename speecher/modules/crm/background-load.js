// Speecher · carga de la interacción del popup en segundo plano.
//
// El popup entrega los datos y se cierra; el service worker le pide a la
// pestaña de Dynamics que cree la interacción y avisa con un toast verde o
// rojo. Mientras no se confirme, la carga queda en chrome.storage.session
// (memoria) para poder recuperar lo escrito si falla; al salir bien se borra.
import { recordUsage } from './popup/store.js';
import { MANUAL_LOAD_PREFIX, MANUAL_LOAD_TIMEOUT_MS } from './config.js';

const CRM_URL = 'https://supervielle.crm.dynamics.com/*';
const CHECK_CRM = 'Revisá en Dynamics si quedó cargada antes de reintentar.';
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class LoadError extends Error {
  // created: la interacción existe en el CRM; no hay que ofrecer reintentar.
  constructor(message, { created = false } = {}) {
    super(message);
    this.created = created;
  }
}

function sendToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const error = chrome.runtime.lastError?.message || '';
      if (/receiving end does not exist|could not establish connection/i.test(error)) {
        resolve({ noReceiver: true }); // no llegó a recibirlo: se puede probar otra pestaña
      } else if (error || !response) {
        resolve({ uncertain: true }); // lo recibió y se cortó: pudo haberse creado
      } else {
        resolve(response);
      }
    });
  });
}

async function createInteraction(payload) {
  const tabs = await chrome.tabs.query({ url: CRM_URL });
  if (!tabs.length) throw new LoadError('No hay ninguna pestaña de Dynamics CRM abierta.');
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const tab of tabs) {
    const res = await sendToTab(tab.id, { type: 'BAP_CRM_CREATE_INTERACTION', payload });
    if (res.noReceiver) continue;
    // Nunca se reintenta en otra pestaña algo que pudo haberse creado.
    if (res.uncertain) throw new LoadError(`Se cortó la conexión con Dynamics. ${CHECK_CRM}`);
    if (!res.ok || !res.interactionId) {
      const detail = res.error || 'No se pudo crear la interacción.';
      throw new LoadError(/failed to fetch|networkerror/i.test(detail) ? `Falló la conexión con Dynamics. ${CHECK_CRM}` : detail);
    }
    if (res.customer?.id && res.customer.id !== payload.customerId) {
      throw new LoadError(`Revisá en Dynamics: la interacción quedó en ${res.customer.name || res.customer.id}.`, { created: true });
    }
    if (res.warnings?.length) console.warn('Speecher CRM:', res.warnings);
    return res;
  }
  throw new LoadError('Recargá la pestaña de Dynamics (F5) para que Speecher pueda conectarse.');
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new LoadError(`Dynamics no respondió a tiempo. ${CHECK_CRM}`)), MANUAL_LOAD_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ── Avisos ──────────────────────────────────────────────────────────

// Se inyecta en la página: tiene que ser autocontenida.
export function showLoadToast({ ok, title, detail }) {
  const HOST_ID = 'speecher-load-toasts';
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;top:20px;right:20px;z-index:2147483647;display:flex;flex-direction:column;gap:10px;max-width:min(380px,calc(100vw - 40px));';
    document.body.appendChild(host);
  }
  const toast = document.createElement('div');
  toast.setAttribute('role', ok ? 'status' : 'alert');
  toast.style.cssText = `display:flex;gap:10px;align-items:flex-start;padding:14px 16px;border-radius:8px;color:#fff;background:${ok ? '#047857' : '#be123c'};box-shadow:0 8px 24px rgba(0,0,0,.35);font:14px/1.4 "Segoe UI",system-ui,sans-serif;`;
  const text = document.createElement('div');
  text.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere;';
  const strong = document.createElement('strong');
  strong.textContent = `${ok ? '✔' : '✖'} ${title}`;
  const body = document.createElement('div');
  body.textContent = detail;
  text.append(strong, body);
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Cerrar aviso');
  close.style.cssText = 'border:0;background:none;color:#fff;font-size:14px;cursor:pointer;padding:2px 4px;';
  const remove = () => {
    toast.remove();
    if (!host.childElementCount) host.remove();
  };
  close.addEventListener('click', remove);
  toast.append(text, close);
  host.appendChild(toast);
  if (ok) setTimeout(remove, 6000); // el error queda hasta que se cierre
  return true;
}

function isWorkTab(url) {
  try {
    const { protocol, hostname, pathname } = new URL(url || '');
    if (protocol !== 'https:') return false;
    return hostname === 'supervielle.crm.dynamics.com'
      || hostname.endsWith('.my.connect.aws')
      || (hostname.endsWith('.amazonaws.com') && pathname.startsWith('/connect/'));
  } catch {
    return false;
  }
}

/*
 * Toast en la pestaña que el agente está mirando, si es Connect o Dynamics. En
 * cualquier otro caso (otra web, Chrome sin foco) va una notificación del
 * sistema, sin nombre ni documento: Windows las guarda en su centro.
 */
async function notify({ ok, title, detail, publicDetail }) {
  let seen = false;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id && isWorkTab(tab.url)) {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: showLoadToast,
        args: [{ ok, title, detail }]
      });
      const win = await chrome.windows.get(tab.windowId);
      seen = Boolean(res?.result) && win.focused;
    }
  } catch (e) {
    console.warn('Speecher: no se pudo mostrar el toast en la pestaña', e);
  }
  if (seen) return;
  try {
    await chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icon128.png'),
      title: `${ok ? '✔' : '✖'} ${title}`,
      message: publicDetail,
      requireInteraction: !ok
    });
  } catch (e) {
    console.warn('Speecher: no se pudo mostrar la notificación', e);
  }
}

// ── Carga ───────────────────────────────────────────────────────────

async function run(key, load) {
  // El service worker se duerme a los 30 s sin actividad.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError), 20000);
  const { payload } = load;
  const what = `${payload.productoNombre} · ${payload.descripcion}`;
  const who = `${load.tipo} ${payload.dni}${load.customerName ? ` (${load.customerName})` : ''}`;
  try {
    const res = await withTimeout(createInteraction(payload));
    console.info('[Speecher CRM] interacción creada por API', { interactionId: res.interactionId });
    await chrome.storage.session.remove(key);
    recordUsage(load.code, payload.descripcion, () => {});
    await notify({ ok: true, title: 'Interacción cargada en CRM', detail: `${who}: ${what}`, publicDetail: what });
  } catch (error) {
    const message = `${error?.message || error}`.replace(/([^.!?…])$/, '$1.');
    if (error?.created) await chrome.storage.session.remove(key);
    else await chrome.storage.session.set({ [key]: { ...load, state: 'error', error: message } });
    await notify({
      ok: false,
      title: error?.created ? 'La interacción quedó en otro cliente' : 'No se confirmó la carga en CRM',
      detail: `${who}: ${message}${error?.created ? '' : ' Lo que escribiste se puede recuperar desde Speecher.'}`,
      publicDetail: error?.created
        ? 'Abrí Dynamics y revisá la última interacción.'
        : `${message.replace(/\d[\d.]{4,}\d/g, '…')} Abrí Speecher para recuperarla.`
    });
  } finally {
    clearInterval(keepAlive);
  }
}

function cleanLoad(raw) {
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const p = raw?.payload || {};
  const load = {
    state: 'pending',
    startedAt: Date.now(),
    code: text(raw?.code, 40),
    tipo: text(raw?.tipo, 10) || 'Doc.',
    customerName: text(raw?.customerName, 200),
    payload: {
      dni: text(p.dni, 8),
      tipo: /^(DNI|LC|LE|CI|DU)$/.test(p.tipo) ? p.tipo : '',
      customerId: text(p.customerId, 36).toLowerCase(),
      productoNombre: text(p.productoNombre, 200),
      productId: GUID_RE.test(p.productId || '') ? p.productId : null,
      descripcion: text(p.descripcion, 200),
      motivo: 'Consulta-Asesoramiento',
      origen: 'Chat',
      plataforma: 'Comercial',
      exposicion: text(p.exposicion, 4000)
    }
  };
  const ok = /^\d{6,8}$/.test(load.payload.dni) && GUID_RE.test(load.payload.customerId)
    && load.code && load.payload.productoNombre && load.payload.descripcion;
  return ok ? load : null;
}

// Guarda la carga, responde al popup (que se cierra) y sigue sola.
async function start(raw) {
  const load = cleanLoad(raw);
  if (!load) return { ok: false, error: 'Faltan datos para cargar la interacción.' };
  const key = `${MANUAL_LOAD_PREFIX}${crypto.randomUUID()}`;
  await chrome.storage.session.set({ [key]: load });
  const replaces = String(raw.replaces || '');
  if (replaces.startsWith(MANUAL_LOAD_PREFIX)) await chrome.storage.session.remove(replaces);
  run(key, load);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'BAP_LOAD_INTERACTION') return false;
  // Sólo desde páginas de la extensión, nunca desde un content script.
  if (sender?.id !== chrome.runtime.id || !String(sender?.url || '').startsWith(chrome.runtime.getURL(''))) {
    sendResponse({ ok: false, error: 'UNTRUSTED_SENDER' });
    return false;
  }
  start(message.load).then(sendResponse, (e) => sendResponse({ ok: false, error: e?.message || String(e) }));
  return true;
});
