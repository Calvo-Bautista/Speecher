(() => {
  window.SpeecherModules = window.SpeecherModules || {};

  const STORAGE_KEY = "speecherPrestamosState";
  const MODULE_ID = "prestamos";
  const FIELD_IDS = [
    "p_monto",
    "p_cuotas",
    "p_valor_cuota",
    "p_vto_cuota",
    "p_tna",
    "p_cft",
    "p_tea",
    "p_cuenta_debito",
    "p_cuenta_acreditacion",
    "p_out"
  ];

  let rootEl = null;
  let apiRef = null;
  let saveTimer = null;

  const q = sel => rootEl?.querySelector(sel) || null;
  const value = id => (q(`#${id}`)?.value || "").trim();

  function setStatus(text, kind = "") {
    const el = q("#p_status");
    if (!el) return;
    el.textContent = text || "";
    el.className = `sp-loan-status${kind ? ` ${kind}` : ""}`;
  }

  function formatCurrencyValue(raw) {
    const text = String(raw || "").trim();
    if (!text) return "XXX";
    return text.replace(/^\$\s*/, "").trim() || "XXX";
  }

  function buildSpeech() {
    const capital = formatCurrencyValue(value("p_monto"));
    const cuotas = value("p_cuotas") || "XX";
    const valorCuota = value("p_valor_cuota") || "XX";
    const vtoCuota = value("p_vto_cuota") || "XX/XX/XXXX";
    const cuentaDebito = value("p_cuenta_debito") || "xxx";
    const cuentaAcreditacion = value("p_cuenta_acreditacion") || "XX";
    const tna = value("p_tna") || "XX";
    const cft = value("p_cft") || "XX";
    const tea = value("p_tea") || "XX";

    // Plantilla del módulo de Préstamos integrada en Speecher.
    return `A modo de resumen acordadamos las siguientes condiciones de tu préstamo:\nMonto total: $ ${capital}\nA pagar en ${cuotas} cuotas de ${valorCuota} a partir del ${vtoCuota}.\nLa cuota se debitará todos los meses de tu caja de ahorros n°${cuentaDebito}, la cual debe contar con saldo suficiente para realizar los pagos en las fechas de vencimiento. Cuenta donde se acredita tu préstamo: ${cuentaAcreditacion}.\n\nTasa fija Nominal Anual: ${tna}\nCosto Financiero Total Efectivo Anual: ${cft}\nTasa Efectiva Anual: ${tea}\n\nTe adjuntamos el resumen de contratación y los términos y condiciones del préstamo solicitado.                                              \nConfirmas la operación? Tené en cuenta que con tu respuesta procederemos con el desembolso del préstamo. \nPor favor contestar SI o NO.\n\nMuchas gracias! Podrás ver el importe de tu préstamo en tu cuenta dentro de los próximos minutos. Tené en cuenta que recibirás los términos y condiciones del producto solicitado adjuntos en el chat. Recordá por favor que, de no haber saldo en tu cuenta y de no abonar el préstamo por otro medio habilitado, se podrán generar intereses moratorios y el banco podrá exigirte el pago de todo lo adeudado.`;
  }

  function collectState() {
    const values = {};
    FIELD_IDS.forEach(id => {
      const el = q(`#${id}`);
      if (el) values[id] = el.value;
    });
    return { values };
  }

  async function saveState() {
    if (!apiRef?.storage) return;
    await apiRef.storage.set({ [STORAGE_KEY]: collectState() });
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveState().catch(() => {}), 180);
  }

  async function restoreState() {
    if (!apiRef?.storage) return;
    const data = await apiRef.storage.get(STORAGE_KEY);
    const saved = data?.[STORAGE_KEY]?.values || {};
    FIELD_IDS.forEach(id => {
      const el = q(`#${id}`);
      if (el && Object.prototype.hasOwnProperty.call(saved, id)) {
        el.value = saved[id] ?? "";
      }
    });
  }

  function simulatorExtractor() {
    const fullText = (document.body ? document.body.innerText || document.body.textContent || "" : "").trim();
    const lowerText = fullText.toLowerCase();

    // En el alta, Dynamics muestra la cuenta seleccionada en un Dropdown de Fluent UI.
    // El id field-rX__control es generado dinámicamente, por eso no se usa como selector principal.
    const accountButtons = Array.from(document.querySelectorAll('button[role="combobox"]'));
    let cajaAhorro = "";
    for (const button of accountButtons) {
      const raw = [
        button.value,
        button.getAttribute("value"),
        button.getAttribute("aria-label"),
        button.textContent
      ].filter(Boolean).join(" ");
      const match = raw.match(/\bCA\s*\$\s*([0-9][0-9-]{5,})/i);
      if (match) {
        cajaAhorro = match[1].trim();
        break;
      }
    }

    const pageLooksRelevant =
      lowerText.includes("cuotas") &&
      (lowerText.includes("tna") || lowerText.includes("tasa nominal")) &&
      (lowerText.includes("monto") || lowerText.includes("valor cuota") || lowerText.includes("vencimiento"));
    const isAccountStep = lowerText.includes("cuenta a acreditar");
    const accountStepLooksRelevant = isAccountStep && Boolean(cajaAhorro);

    if (!pageLooksRelevant && !isAccountStep && !/loansimulator/i.test(location.href || "")) return null;

    const lines = fullText
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const findNextValue = labelPattern => {
      for (let i = 0; i < lines.length; i++) {
        if (!labelPattern.test(lines[i])) continue;

        const sameLineMatch = lines[i].match(/(?:[:\s]+)(.+)$/);
        if (sameLineMatch && /\d/.test(sameLineMatch[1])) {
          return sameLineMatch[1].trim();
        }
        if (i + 1 < lines.length && /\d/.test(lines[i + 1])) {
          return lines[i + 1].trim();
        }
        if (i + 2 < lines.length && /\d/.test(lines[i + 2])) {
          return lines[i + 2].trim();
        }
      }
      return "";
    };

    const inputs = Array.from(document.querySelectorAll("input, select, textarea"));
    const inputVals = inputs
      .map(i => (i.value || i.getAttribute("value") || "").trim())
      .filter(Boolean);

    const getRegexVal = regex => {
      const match = fullText.match(regex);
      return match ? match[1].trim() : "";
    };

    let tna = "";
    let tea = "";
    let cft = "";
    if (!isAccountStep) {
      tna = getRegexVal(/tna[:\s]*([\d.,]+\s*%?)/i);
      tea = getRegexVal(/tea[:\s]*([\d.,]+\s*%?)/i);
      cft =
        getRegexVal(/cf\.?\s*tea[:\s]*([\d.,]+\s*%?)/i) ||
        getRegexVal(/cft[:\s]*([\d.,]+\s*%?)/i);
    }

    let cuotas = "";
    let monto = "";
    let vtoCuota = "";
    let valorCuota = "";

    // Mantiene el mapeo observado en el LoanSimulator de Dynamics CRM.
    // Solo se usa el orden posicional cuando seguimos en la pantalla de simulación;
    // en "Cuenta a Acreditar" hay inputs de contacto/dirección que no deben confundirse con cuotas/monto.
    if (pageLooksRelevant && !isAccountStep && inputVals.length >= 7) {
      cuotas = inputVals[0] || "";
      monto = inputVals[1] || "";
      if (!tna && inputVals[2]) tna = inputVals[2];
      vtoCuota = inputVals[3] || "";
      valorCuota = inputVals[4] || "";
    } else if (pageLooksRelevant && !isAccountStep) {
      cuotas = findNextValue(/^cuotas/i) || findNextValue(/plazo/i);
      monto = findNextValue(/^monto/i) || findNextValue(/neto/i);
      monto = monto ? monto.replace(/^mín\..*$/i, "").trim() : "";
      valorCuota =
        findNextValue(/valor (?:primera )?cuota/i) ||
        findNextValue(/cuota promedio/i);
      vtoCuota = findNextValue(/vto/i) || findNextValue(/vencimiento/i);
      if (!tna) tna = findNextValue(/^tna/i) || findNextValue(/tasa nominal/i);
      if (!tea) tea = findNextValue(/^tea/i) || findNextValue(/tasa efectiva/i);
      if (!cft) cft = findNextValue(/cf\.?\s*tea/i) || findNextValue(/^cft/i);
    }

    const data = {
      monto,
      cuotas,
      valorCuota,
      vtoCuota,
      tna,
      tea,
      cft,
      cajaAhorro,
      url: location.href || ""
    };

    const substantiveValues = [monto, cuotas, valorCuota, vtoCuota, tna, tea, cft, cajaAhorro]
      .filter(v => String(v || "").trim());
    if (!substantiveValues.length) return null;

    const score =
      [monto, cuotas, valorCuota, vtoCuota, tna, tea, cft]
        .filter(v => String(v || "").trim()).length +
      (cajaAhorro ? 5 : 0) +
      (accountStepLooksRelevant ? 2 : 0) +
      (/loansimulator/i.test(location.href || "") ? 3 : 0);

    return { ...data, score };
  }

  async function importFromLoanSimulator() {
    const button = q("#p_import");
    if (button) {
      button.disabled = true;
      button.textContent = "Buscando simulación…";
    }
    setStatus("Buscando el LoanSimulator abierto en Dynamics CRM…");

    try {
      const tabs = await chrome.tabs.query({});
      const candidates = tabs
        .filter(tab => {
          const url = String(tab.url || "").toLowerCase();
          return /^https?:/.test(url) && url.includes("supervielle.crm.dynamics.com");
        })
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

      if (!candidates.length) {
        throw new Error("No encontré una pestaña abierta de Dynamics CRM / LoanSimulator.");
      }

      let best = null;
      for (const tab of candidates) {
        try {
          const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            func: simulatorExtractor
          });

          for (const item of results || []) {
            const result = item?.result;
            if (!result) continue;
            const candidate = { ...result, tabId: tab.id, frameId: item.frameId };
            if (!best || candidate.score > best.score) best = candidate;
          }
          if (best?.score >= 7) break;
        } catch (error) {
          console.debug("Speecher Préstamos: no se pudo leer una pestaña CRM candidata", error);
        }
      }

      if (!best) {
        throw new Error("No pude detectar los datos de una simulación de préstamo. Dejá abierta la simulación luego de presionar Simular y volvé a importar.");
      }

      const mapping = {
        p_monto: best.monto,
        p_cuotas: best.cuotas,
        p_valor_cuota: best.valorCuota,
        p_vto_cuota: best.vtoCuota,
        p_tna: best.tna,
        p_cft: best.cft,
        p_tea: best.tea,
        p_cuenta_debito: best.cajaAhorro,
        p_cuenta_acreditacion: best.cajaAhorro
      };

      Object.entries(mapping).forEach(([id, imported]) => {
        const el = q(`#${id}`);
        if (el && String(imported || "").trim()) el.value = imported;
      });

      await saveState();
      const importedFinancial = [best.monto, best.cuotas, best.valorCuota, best.vtoCuota, best.tna, best.tea, best.cft]
        .some(item => String(item || "").trim());
      if (importedFinancial && best.cajaAhorro) {
        setStatus(`Simulación y Caja de ahorro ${best.cajaAhorro} importadas. Los campos siguen editables.`, "ok");
      } else if (best.cajaAhorro) {
        setStatus(`Caja de ahorro ${best.cajaAhorro} importada desde "Cuenta a Acreditar". Se conservaron los datos previos de la simulación.`, "ok");
      } else {
        setStatus('Simulación importada. Cuando avances a "Cuenta a Acreditar", volvé a importar para completar la Caja de ahorro automáticamente.', "ok");
      }
      const source = q("#p_source");
      if (source) {
        const accountInfo = best.cajaAhorro ? ` · CA ${best.cajaAhorro}` : "";
        source.textContent = `${best.frameId ? `LoanSimulator · frame ${best.frameId}` : "LoanSimulator"}${accountInfo}`;
        source.style.display = "inline-flex";
      }
    } catch (error) {
      console.error("Speecher Préstamos: error importando simulación", error);
      setStatus(error?.message || "No pude importar la simulación.", "error");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "↻ Importar desde simulador de préstamo";
      }
    }
  }

  async function copySpeech() {
    let text = value("p_out");
    if (!text) {
      text = buildSpeech();
      q("#p_out").value = text;
      scheduleSave();
    }
    await navigator.clipboard.writeText(text);
    const btn = q("#p_copy");
    const old = btn?.textContent;
    if (btn) btn.textContent = "Copiado ✓";
    setStatus("Copiado al portapapeles.", "ok");
    if (btn) setTimeout(() => { btn.textContent = old; }, 1200);
  }

  async function insertIntoConnect(text) {
    if (!text) return;

    try {
      const allTabs = await chrome.tabs.query({});
      const candidates = allTabs
        .filter(tab => {
          const url = String(tab.url || "").toLowerCase();
          const title = String(tab.title || "").toLowerCase();
          return (
            url.includes(".my.connect.aws") ||
            url.includes("amazonconnect") ||
            (url.includes("connect.aws") && !url.startsWith("chrome-extension://")) ||
            title.includes("amazon connect")
          );
        })
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

      const tab = candidates[0];
      if (!tab) throw new Error("No encontré una pestaña abierta de Amazon Connect.");

      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        args: [text],
        func: texto => {
          const visible = el => {
            if (!el?.getBoundingClientRect) return false;
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
          };

          const roots = [];
          const visit = node => {
            if (!node?.querySelectorAll) return;
            roots.push(node);
            node.querySelectorAll("*").forEach(el => {
              if (el.shadowRoot) visit(el.shadowRoot);
            });
          };
          visit(document);

          const selectors = [
            '[data-testid="chat-composer"] textarea[data-node-id="ccp-chat-composer-editor"]',
            'textarea[data-node-id="ccp-chat-composer-editor"]',
            '[data-testid="chat-composer"] textarea'
          ];

          let el = null;
          for (const selector of selectors) {
            for (const root of roots) {
              const found = [...root.querySelectorAll(selector)].find(visible);
              if (found) { el = found; break; }
            }
            if (el) break;
          }

          if (!el) return { inserted: false };
          el.focus();
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          const current = el.value || "";
          const start = typeof el.selectionStart === "number" ? el.selectionStart : current.length;
          const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
          const next = current.slice(0, start) + texto + current.slice(end);
          if (setter) setter.call(el, next); else el.value = next;
          try { el.setSelectionRange(start + texto.length, start + texto.length); } catch (_) {}
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: texto }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return { inserted: true };
        }
      });

      if (!results?.some(item => item.result?.inserted)) {
        throw new Error("No pude acceder al composer de Amazon Connect.");
      }

      setStatus("Insertado en el composer de Amazon Connect.", "ok");
    } catch (error) {
      await navigator.clipboard.writeText(text);
      setStatus("No pude insertar directamente. El speech quedó copiado.", "error");
      alert("No pude insertar directamente en Amazon Connect. El speech quedó copiado en el portapapeles.");
    }
  }

  function wordHtml(text) {
    return String(text || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\n", "<br>");
  }

  async function exportWord() {
    let text = value("p_out");
    if (!text) {
      text = buildSpeech();
      q("#p_out").value = text;
      scheduleSave();
    }
    if (!text) return;

    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;font-size:11pt;line-height:1.45}</style></head><body>${wordHtml(text)}</body></html>`;
    const blob = new Blob(["\ufeff", html], { type: "application/msword" });
    const url = URL.createObjectURL(blob);
    const day = new Date().toISOString().slice(0, 10);
    await chrome.downloads.download({ url, filename: `prestamo_${day}.doc`, saveAs: true });
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setStatus("Archivo Word generado.", "ok");
  }

  async function recordHistory() {
    if (!apiRef?.addHistory) return;

    let identity = null;
    try {
      identity = apiRef.getIdentity ? await apiRef.getIdentity() : null;
    } catch (_) {}

    await apiRef.addHistory({
      type: "Préstamo",
      module: MODULE_ID,
      phase: "Venta",
      cuotas: value("p_cuotas"),
      products: "Préstamo Personal",
      dni: identity?.documentNumber || "",
      documentType: identity?.documentType || ""
    });
  }

  async function generateSpeech({ record = true } = {}) {
    const text = buildSpeech();
    q("#p_out").value = text;
    await saveState();
    if (record) {
      try {
        await recordHistory();
      } catch (error) {
        console.error("Speecher Préstamos: no se pudo actualizar historial", error);
      }
    }
    setStatus("Speech de préstamo generado y guardado.", "ok");
    return text;
  }

  async function newOperation() {
    FIELD_IDS.forEach(id => {
      const el = q(`#${id}`);
      if (el) el.value = "";
    });
    const source = q("#p_source");
    if (source) source.style.display = "none";
    if (apiRef?.storage) await apiRef.storage.remove(STORAGE_KEY);
    if (apiRef?.rotateOperationSession) await apiRef.rotateOperationSession(MODULE_ID);
    setStatus("Nueva operación iniciada.", "ok");
  }

  function bindEvents() {
    q("#p_import")?.addEventListener("click", importFromLoanSimulator);
    q("#p_generate")?.addEventListener("click", () => generateSpeech({ record: true }));
    q("#p_copy")?.addEventListener("click", copySpeech);
    q("#p_insert")?.addEventListener("click", async () => {
      let text = value("p_out");
      if (!text) text = await generateSpeech({ record: false });
      await insertIntoConnect(text);
    });
    q("#p_word")?.addEventListener("click", exportWord);
    q("#p_new")?.addEventListener("click", newOperation);

    rootEl?.addEventListener("input", event => {
      if (event.target?.matches("input, textarea")) scheduleSave();
    });
  }

  window.SpeecherModules.prestamos = {
    id: MODULE_ID,
    version: "1.1.0",

    async mount(root, api) {
      if (!root) return;
      rootEl = root;
      apiRef = api || {};

      root.innerHTML = `
        <div class="sp-loan-shell">
          <div class="sp-loan-header">
            <div>
              <h2>Préstamos</h2>
              <p>Importá la simulación, revisá los datos y generá el speech del préstamo.</p>
            </div>
            <button id="p_new" class="sp-loan-new" type="button">Nueva operación</button>
          </div>

          <div class="sp-loan-card">
            <h3>Datos del préstamo</h3>
            <p class="sp-loan-help">Primero importá la simulación. Cuando avances a <strong>Cuenta a Acreditar</strong>, volvé a importar para completar automáticamente la caja de ahorro.</p>

            <button id="p_import" class="sp-loan-import" type="button">↻ Importar desde simulador de préstamo</button>
            <span id="p_source" class="sp-loan-source" style="display:none"></span>

            <div class="sp-loan-grid">
              <div><label for="p_monto">Monto total</label><input id="p_monto" type="text" autocomplete="off" placeholder="Ej. 2.473.399"></div>
              <div><label for="p_cuotas">Cantidad de cuotas</label><input id="p_cuotas" type="text" inputmode="numeric" autocomplete="off" placeholder="Ej. 36"></div>
              <div><label for="p_valor_cuota">Valor primera cuota / cuota</label><input id="p_valor_cuota" type="text" autocomplete="off" placeholder="Ej. $ 900.771,75"></div>
              <div><label for="p_vto_cuota">Vencimiento primera cuota</label><input id="p_vto_cuota" type="text" autocomplete="off" placeholder="DD/MM/AAAA"></div>
              <div><label for="p_tna">TNA</label><input id="p_tna" type="text" autocomplete="off" placeholder="Ej. 70,00 %"></div>
              <div><label for="p_cft">CFTEA / CFT</label><input id="p_cft" type="text" autocomplete="off" placeholder="Ej. 145,20 %"></div>
              <div><label for="p_tea">TEA</label><input id="p_tea" type="text" autocomplete="off" placeholder="Ej. 97,41 %"></div>
            </div>

            <div class="sp-loan-manual">
              <div class="sp-loan-manual-title">Cuenta del préstamo</div>
              <div class="sp-loan-grid">
                <div><label for="p_cuenta_debito">Caja de ahorro para débito · importada</label><input id="p_cuenta_debito" type="text" autocomplete="off" placeholder="Se captura desde Cuenta a Acreditar"></div>
                <div><label for="p_cuenta_acreditacion">Cuenta de acreditación · importada</label><input id="p_cuenta_acreditacion" type="text" autocomplete="off" placeholder="Se captura desde Cuenta a Acreditar"></div>
              </div>
            </div>
            <div id="p_status" class="sp-loan-status"></div>
          </div>

          <div class="sp-loan-card">
            <h3>Speech de préstamo</h3>
            <p class="sp-loan-help">Speecher no envía el mensaje automáticamente: Insertar solamente lo escribe en el composer de Amazon Connect.</p>
            <textarea id="p_out" class="sp-loan-output" placeholder="El speech aparecerá acá."></textarea>
            <div class="sp-loan-actions">
              <button id="p_generate" class="sp-loan-primary" type="button">Generar</button>
              <button id="p_copy" class="sp-loan-secondary" type="button">Copiar</button>
              <button id="p_insert" class="sp-loan-danger" type="button">Insertar</button>
              <button id="p_word" class="sp-loan-outline" type="button">Exportar Word</button>
            </div>
          </div>
        </div>
      `;

      bindEvents();
      await restoreState();
    },

    unmount() {
      rootEl = null;
      apiRef = null;
      clearTimeout(saveTimer);
    }
  };
})();
