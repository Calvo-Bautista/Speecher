(() => {
  window.SpeecherModules = window.SpeecherModules || {};

  const LOG_KEY = 'bap_daily_log';
  let mountedRoot = null;
  let selectedDay = '';

  function escapeHtml(text) {
    return String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function getDays(log) {
    return Object.keys(log || {}).sort((a, b) => b.localeCompare(a));
  }

  function loadLog() {
    return chrome.storage.local.get(LOG_KEY).then((data) => data[LOG_KEY] || {});
  }

  function saveLog(log) {
    return chrome.storage.local.set({ [LOG_KEY]: log });
  }

  function dayLabel(dayKey) {
    if (!dayKey) return '';
    const [y, m, d] = dayKey.split('-');
    return `${d}/${m}/${y}`;
  }

  async function render(preferredDay) {
    if (!mountedRoot) return;
    const log = await loadLog();
    const days = getDays(log);
    selectedDay = preferredDay && days.includes(preferredDay)
      ? preferredDay
      : (selectedDay && days.includes(selectedDay) ? selectedDay : (days[0] || ''));

    const select = mountedRoot.querySelector('#interactionDayFilter');
    const total = mountedRoot.querySelector('#interactionTotal');
    const list = mountedRoot.querySelector('#interactionHistoryList');
    const exportBtn = mountedRoot.querySelector('#interactionExport');
    const clearBtn = mountedRoot.querySelector('#interactionClearDay');

    select.innerHTML = '';
    if (!days.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Sin registros';
      select.appendChild(option);
      total.textContent = '0 clientes';
      list.innerHTML = '<div class="empty-state">No hay interacciones registradas todavía.</div>';
      exportBtn.disabled = true;
      clearBtn.disabled = true;
      return;
    }

    for (const day of days) {
      const option = document.createElement('option');
      option.value = day;
      option.textContent = dayLabel(day);
      option.selected = day === selectedDay;
      select.appendChild(option);
    }

    const entries = log[selectedDay] || [];
    total.textContent = `${entries.length} cliente${entries.length === 1 ? '' : 's'}`;
    exportBtn.disabled = entries.length === 0;
    clearBtn.disabled = entries.length === 0;

    if (!entries.length) {
      list.innerHTML = '<div class="empty-state">No hay interacciones para este día.</div>';
      return;
    }

    list.innerHTML = entries.map((entry, index) => {
      const full = entry.exposicion || '';
      const short = full.length > 90 ? `${full.slice(0, 90)}...` : full;
      const expandable = full.length > 90;
      return `
        <article class="interaction-card">
          <div class="interaction-card-head">
            <div class="interaction-index">#${index + 1} <span>${escapeHtml(entry.hora || '')}</span></div>
            <button class="interaction-delete" data-index="${index}" title="Borrar esta interacción">✕</button>
          </div>
          <div class="interaction-field"><strong>Cliente:</strong> ${escapeHtml(entry.cliente || '—')}</div>
          <div class="interaction-field"><strong>Segmento:</strong> ${escapeHtml(entry.segmento || '—')}</div>
          <div class="interaction-field"><strong>Producto:</strong> ${escapeHtml(entry.producto || '—')}</div>
          <div class="interaction-field"><strong>Descripción:</strong> ${escapeHtml(entry.descripcion || '—')}</div>
          ${full ? `<div class="interaction-field interaction-expo${expandable ? ' expandable' : ''}" data-full="${escapeHtml(full)}" data-short="${escapeHtml(short)}" data-expanded="false"><strong>Exposición:</strong> <span>${escapeHtml(short)}</span>${expandable ? ' <em>ver más</em>' : ''}</div>` : ''}
        </article>
      `;
    }).join('');
  }

  async function deleteEntry(index) {
    if (!selectedDay) return;
    const log = await loadLog();
    const entries = Array.isArray(log[selectedDay]) ? log[selectedDay] : [];
    entries.splice(index, 1);
    if (entries.length) log[selectedDay] = entries;
    else delete log[selectedDay];
    await saveLog(log);
    await render(selectedDay);
  }

  async function clearDay() {
    if (!selectedDay) return;
    const log = await loadLog();
    delete log[selectedDay];
    await saveLog(log);
    selectedDay = '';
    await render();
  }

  async function exportDay() {
    if (!selectedDay) return;
    const log = await loadLog();
    const entries = log[selectedDay] || [];
    if (!entries.length) return;

    const header = ['#', 'Hora', 'Fecha', 'Cliente', 'Segmento', 'Producto', 'Descripción', 'Exposición'];
    const rows = entries.map((entry, index) => [
      index + 1,
      entry.hora || '',
      dayLabel(selectedDay),
      entry.cliente || '',
      entry.segmento || '',
      entry.producto || '',
      entry.descripcion || '',
      (entry.exposicion || '').replace(/\n/g, ' ')
    ]);
    const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
    const csv = [header, ...rows].map((row) => row.map(quote).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }));
    const [y, m, d] = selectedDay.split('-');
    try {
      await chrome.downloads.download({
        url,
        filename: `interacciones/interacciones_${d}-${m}-${y}.csv`,
        saveAs: false,
        conflictAction: 'uniquify'
      });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  }

  function mount(root) {
    if (!root) return;
    mountedRoot = root;
    root.innerHTML = `
      <div class="interaction-history-toolbar">
        <div>
          <h3>Historial de interacciones</h3>
          <p>Registro local de las cargas realizadas desde el popup de Speecher.</p>
        </div>
        <div class="interaction-history-actions">
          <select id="interactionDayFilter" class="interaction-day-filter"></select>
          <span id="interactionTotal" class="interaction-total">0 clientes</span>
          <button id="interactionExport">Exportar CSV</button>
          <button id="interactionClearDay" class="danger-lite">Limpiar día</button>
        </div>
      </div>
      <div id="interactionHistoryList" class="interaction-history-list"></div>
    `;

    root.querySelector('#interactionDayFilter').addEventListener('change', (event) => {
      selectedDay = event.target.value;
      render(selectedDay);
    });
    root.querySelector('#interactionExport').addEventListener('click', exportDay);
    root.querySelector('#interactionClearDay').addEventListener('click', async () => {
      if (!selectedDay) return;
      if (!confirm(`¿Querés borrar las interacciones del ${dayLabel(selectedDay)}?`)) return;
      await clearDay();
    });
    root.querySelector('#interactionHistoryList').addEventListener('click', async (event) => {
      const deleteBtn = event.target.closest('.interaction-delete');
      if (deleteBtn) {
        await deleteEntry(Number(deleteBtn.dataset.index));
        return;
      }
      const expo = event.target.closest('.interaction-expo.expandable');
      if (!expo) return;
      const expanded = expo.dataset.expanded === 'true';
      const span = expo.querySelector('span');
      const em = expo.querySelector('em');
      span.textContent = expanded ? expo.dataset.short : expo.dataset.full;
      if (em) em.textContent = expanded ? 'ver más' : 'ver menos';
      expo.dataset.expanded = expanded ? 'false' : 'true';
    });

    render();
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[LOG_KEY] && mountedRoot) {
      render(selectedDay);
    }
  });

  window.SpeecherModules.interactionHistory = {
    id: 'interaction-history',
    version: '1.0.0',
    mount,
    refresh: () => render(selectedDay),
    unmount() { mountedRoot = null; }
  };
})();
