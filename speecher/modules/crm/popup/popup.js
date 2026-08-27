import { PRODUCT_MAP } from './data.js';
import { loadStats, recordUsage, sortedDescriptions, recordLogEntry } from './store.js';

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

  let currentStats = {};
  loadStats((stats) => { currentStats = stats; });

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (tab?.url && (tab.url.includes('.my.connect.aws') || tab.url.includes('.amazonaws.com/connect'))) {
      chrome.tabs.sendMessage(tab.id, { type: 'BAP_CLICK_EXTERNAL_CRM_LINK' }, () => {
        void chrome.runtime.lastError;
      });
    }
  });

  const helpList = helpPanel?.querySelector('.help-list');
  if (helpList) {
    Object.keys(PRODUCT_MAP).sort((a, b) => a.localeCompare(b)).forEach((code) => {
      const li = document.createElement('li');
      const codeEl = document.createElement('code');
      codeEl.textContent = code;
      li.append(codeEl, document.createTextNode(` — ${PRODUCT_MAP[code]}`));
      helpList.appendChild(li);
    });
  }

  helpBtn?.addEventListener('click', () => { helpPanel.hidden = !helpPanel.hidden; });
  helpClose?.addEventListener('click', () => { helpPanel.hidden = true; });

  function setStatus(message, color) {
    statusDiv.textContent = message;
    statusDiv.style.color = color || '#059669';
  }

  function updateDescriptions(code) {
    descriptionSelect.innerHTML = '';
    sortedDescriptions(code, currentStats).forEach((desc) => {
      const opt = document.createElement('option');
      opt.value = desc;
      opt.textContent = desc;
      descriptionSelect.appendChild(opt);
    });
    descriptionSelect.disabled = false;
  }

  productCodeInput.addEventListener('input', (event) => {
    const code = event.target.value.toLowerCase().trim();
    if (PRODUCT_MAP[code]) {
      productNameLabel.textContent = `→ ${PRODUCT_MAP[code]}`;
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
    const producto = PRODUCT_MAP[code];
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
