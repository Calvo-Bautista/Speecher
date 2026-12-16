import {
  loadCatalog,
  syncCatalogWithCRM,
  exportCatalogAsDataJs,
  loadStats,
  recordUsage,
  sortedDescriptions,
  normalizeForMatch
} from './store.js';
import { PRODUCT_MAP as BASE_PRODUCT_MAP } from './data.js';

const MAX_SUGGESTIONS = 8;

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
  let suggestions = [];
  let activeSuggestion = -1;

  let currentStats = {};
  let currentCatalog = { productMap: {}, descriptions: {} };

  loadStats((stats) => { currentStats = stats; });

  function setStatus(message, color) {
    statusDiv.textContent = message;
    statusDiv.style.color = color || '#059669';
  }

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

    if (!producto) {
      setStatus('Error: elegí un producto (código o nombre).', '#e11d48');
      return;
    }
    if (!descripcion) {
      setStatus('Error: seleccioná una descripción.', '#e11d48');
      return;
    }

    submitBtn.disabled = true;
    setStatus('Preparando carga…', '#6b7280');

    const payload = {
      origen: 'Chat',
      producto,
      motivo: 'Consulta-Asesoramiento',
      descripcion,
      exposicionCliente: exposicion
    };

    chrome.runtime.sendMessage({ type: 'BAP_SEED_MANUAL_INTERACTION', payload }, (response) => {
      submitBtn.disabled = false;
      if (chrome.runtime.lastError || !response?.ok) {
        setStatus('Error al preparar la carga en CRM.', '#e11d48');
        return;
      }

      recordUsage(code, descripcion, () => {
        loadStats((stats) => { currentStats = stats; });
        setStatus('¡Cargado con éxito!', '#059669');
        setTimeout(() => window.close(), 1200);
      });
    });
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
