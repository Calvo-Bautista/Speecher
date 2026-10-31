import {
  loadCatalog,
  syncCatalogWithCRM,
  exportCatalogAsDataJs,
  loadStats,
  recordUsage,
  sortedDescriptions,
  recordLogEntry
} from './store.js';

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
      setStatus(`¡Catálogo actualizado! ${res.productsCount} productos sincronizados.`, '#059669');

      const code = productCodeInput.value.toLowerCase().trim();
      if (code && currentCatalog.productMap[code]) {
        updateDescriptions(code);
      }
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

  productCodeInput.addEventListener('input', (event) => {
    const code = event.target.value.toLowerCase().trim();
    const map = currentCatalog.productMap || {};
    if (map[code]) {
      productNameLabel.textContent = `→ ${map[code]}`;
      productNameLabel.style.color = '#059669';
      updateDescriptions(code);
    } else {
      productNameLabel.textContent = code ? 'Código no reconocido' : '';
      productNameLabel.style.color = '#e11d48';
      descriptionSelect.innerHTML = '<option value="">Seleccioná un producto primero</option>';
      descriptionSelect.disabled = true;
    }
  });

  async function getClientDataFromCRM() {
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const crmTabs = await chrome.tabs.query({ url: 'https://supervielle.crm.dynamics.com/*' });
      const tab = activeTab?.url?.includes('supervielle.crm.dynamics.com')
        ? activeTab
        : crmTabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
      if (!tab?.id) return { name: '', segment: '' };

      return await new Promise((resolve) => {
        chrome.tabs.sendMessage(tab.id, { type: 'BAP_GET_CLIENT_NAME' }, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ name: '', segment: '' });
            return;
          }
          resolve({ name: response?.name || '', segment: response?.segment || '' });
        });
      });
    } catch {
      return { name: '', segment: '' };
    }
  }

  submitBtn.addEventListener('click', async () => {
    const code = productCodeInput.value.toLowerCase().trim();
    const map = currentCatalog.productMap || {};
    const producto = map[code];
    const descripcion = descriptionSelect.value;
    const exposicion = expositionInput.value.trim();

    if (!producto) {
      setStatus('Error: código de producto inválido.', '#e11d48');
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

    const { name: cliente, segment: segmento } = await getClientDataFromCRM();

    chrome.runtime.sendMessage({ type: 'BAP_SEED_MANUAL_INTERACTION', payload }, (response) => {
      submitBtn.disabled = false;
      if (chrome.runtime.lastError || !response?.ok) {
        setStatus('Error al preparar la carga en CRM.', '#e11d48');
        return;
      }

      recordUsage(code, descripcion, () => {
        loadStats((stats) => { currentStats = stats; });
        recordLogEntry({ cliente, segmento, producto, descripcion, exposicion }, (result) => {
          if (result?.saved === false && result.reason === 'duplicate') {
            setStatus('Cargado. Duplicado omitido del historial.', '#d97706');
          } else {
            setStatus('¡Cargado con éxito!', '#059669');
          }
          setTimeout(() => window.close(), 1200);
        });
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
