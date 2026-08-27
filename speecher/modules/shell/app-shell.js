
(() => {
  const q = (sel) => document.querySelector(sel);
  const qa = (sel) => [...document.querySelectorAll(sel)];

  const titles = {
    refi: ["Refinanciación", "Importá desde Emerix, completá los datos manuales y generá el speech."],
    reestru: ["Reestructuración", "Importá la simulación de Emerix y completá los campos manuales de Reestru."],
    prestamos: ["Préstamos", "Importá la simulación desde Dynamics CRM y generá el speech de confirmación."],
    historial: ["Historial", "Revisá las interacciones CRM y las operaciones de Refi, Reestru y Préstamos."],
    updates: ["Actualizaciones", "Descargá la última versión de Speecher y seguí el tutorial de instalación."]
  };

  let currentModule = "refi";
  let loanMounted = false;
  let historyWriteQueue = Promise.resolve();
  let currentHistoryTab = "interacciones";
  let interactionHistoryMounted = false;
  let updatesMounted = false;

  function makeId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function setTopbar(module) {
    const [title, subtitle] = titles[module] || titles.refi;
    q("#workspaceTitle").textContent = title;
    q("#workspaceSubtitle").textContent = subtitle;
  }

  function persistDashboard() {
    chrome.storage.local.set({
      speecherDashboard: {
        module: currentModule,
        historyTab: currentHistoryTab
      }
    });
  }

  function setHistoryTab(tab, persist = true) {
    currentHistoryTab = tab === "operaciones" ? "operaciones" : "interacciones";

    qa(".history-subtab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.historyTab === currentHistoryTab);
    });

    q("#historyInteractionsPanel")?.classList.toggle("active", currentHistoryTab === "interacciones");
    q("#historyOperationsPanel")?.classList.toggle("active", currentHistoryTab === "operaciones");

    if (currentHistoryTab === "interacciones") {
      const mod = window.SpeecherModules?.interactionHistory;
      const root = q("#interaction-history-root");
      if (mod?.mount && root && !interactionHistoryMounted) {
        mod.mount(root, { storage: chrome.storage.local });
        interactionHistoryMounted = true;
      } else if (mod?.refresh && interactionHistoryMounted) {
        mod.refresh();
      }
    } else {
      renderHistory();
    }

    if (persist) persistDashboard();
  }

  qa(".history-subtab").forEach(btn => {
    btn.addEventListener("click", () => setHistoryTab(btn.dataset.historyTab));
  });

  function setModule(module, persist = true) {
    currentModule = module;

    qa(".nav-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.module === module);
    });

    q("#financeWorkspace").style.display =
      (module === "refi" || module === "reestru") ? "" : "none";

    q("#prestamosView").classList.toggle("active", module === "prestamos");
    q("#historialView").classList.toggle("active", module === "historial");
    q("#updatesView")?.classList.toggle("active", module === "updates");

    if (module === "refi" || module === "reestru") {
      const hiddenModeButton = q(`.mode-btn[data-mode="${module}"]`);
      if (hiddenModeButton) hiddenModeButton.click();
    }

    if (module === "prestamos" && !loanMounted) {
      const mod = window.SpeecherModules?.prestamos;
      if (mod?.mount) {
        mod.mount(q("#prestamos-root"), {
          storage: chrome.storage.local,
          addHistory,
          navigate: setModule,
          getIdentity: getEmerixIdentity,
          getOperationSession,
          rotateOperationSession
        });
      }
      loanMounted = true;
    }

    if (module === "historial") setHistoryTab(currentHistoryTab, false);

    if (module === "updates" && !updatesMounted) {
      const mod = window.SpeecherModules?.updates;
      const root = q("#updates-root");
      if (mod?.mount && root) {
        mod.mount(root);
        updatesMounted = true;
      }
    }

    setTopbar(module);

    if (persist) persistDashboard();
  }

  qa(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => setModule(btn.dataset.module));
  });

  function productSummary(type) {
    if (type === "refi") {
      const parts = [];
      const loans = q("#rLoans")?.querySelectorAll(".loan-row").length || 0;

      if (loans) parts.push(`${loans} préstamo${loans === 1 ? "" : "s"}`);
      if ((q("#r_visa_deuda")?.value || "").trim()) parts.push("Visa");
      if ((q("#r_master_deuda")?.value || "").trim()) parts.push("Mastercard");

      if (
        (q("#r_cc_num")?.value || "").trim() ||
        (q("#r_cc_deuda")?.value || "").trim()
      ) {
        parts.push("Cuenta Corriente");
      }

      return parts.join(" · ");
    }

    const parts = [];
    const loans = q("#sLoans")?.querySelectorAll(".loan-row").length || 0;

    if (loans) parts.push(`${loans} préstamo${loans === 1 ? "" : "s"}`);
    if ((q("#s_visa_deuda")?.value || "").trim()) parts.push("Visa");
    if ((q("#s_master_deuda")?.value || "").trim()) parts.push("Mastercard");

    return parts.join(" · ");
  }

  async function ensureOperationSessions() {
    const { speecherOperationSessions } =
      await chrome.storage.local.get("speecherOperationSessions");

    const sessions = {
      refi: speecherOperationSessions?.refi || makeId(),
      reestru: speecherOperationSessions?.reestru || makeId(),
      prestamos: speecherOperationSessions?.prestamos || makeId()
    };

    await chrome.storage.local.set({
      speecherOperationSessions: sessions
    });

    return sessions;
  }

  async function getOperationSession(module) {
    const sessions = await ensureOperationSessions();
    return sessions[module] || "";
  }

  async function rotateOperationSession(module) {
    const sessions = await ensureOperationSessions();
    sessions[module] = makeId();

    await chrome.storage.local.set({
      speecherOperationSessions: sessions
    });
  }

  /*
    Busca la ficha principal de Emerix.

    No depende de un ID único del dato Documento:
    1. encuentra LabelFicha_1 cuyo texto sea "Documento:"
    2. toma DatoFicha_1 dentro del mismo <td>
    3. separa tipo de documento y número.
  */
  async function getEmerixIdentity() {
    const tabs = await chrome.tabs.query({});

    const candidates = tabs
      .filter(tab => {
        const url = (tab.url || "").toLowerCase();
        const title = (tab.title || "").toLowerCase();

        return /^https?:/.test(url) && (
          url.includes("/tandem/") ||
          title.includes("emerix") ||
          title.includes("tandem")
        );
      })
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

    if (!candidates.length) return null;

    const allowedOrigins = new Set();

    for (const tab of candidates) {
      try {
        const url = new URL(tab.url);
        const origin = `${url.protocol}//${url.host}/*`;

        let allowed = allowedOrigins.has(origin) ||
          await chrome.permissions.contains({ origins: [origin] });

        if (!allowed) {
          try {
            allowed = await chrome.permissions.request({ origins: [origin] });
          } catch {
            allowed = false;
          }
        }

        if (!allowed) continue;
        allowedOrigins.add(origin);

        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const normalize = value =>
              String(value || "")
                .replace(/\u00a0/g, " ")
                .replace(/\s+/g, " ")
                .trim();

            const labels = [
              ...document.querySelectorAll("span.LabelFicha_1")
            ];

            const documentLabel = labels.find(el => {
              const text = normalize(el.textContent).toUpperCase();
              return text === "DOCUMENTO:" || text.startsWith("DOCUMENTO:");
            });

            if (!documentLabel) return null;

            const td = documentLabel.closest("td");
            if (!td) return null;

            const values = [
              ...td.querySelectorAll("span.DatoFicha_1")
            ]
              .map(el => normalize(el.textContent))
              .filter(Boolean);

            if (!values.length) return null;

            /*
              Ejemplos:
              LIBRETA CIVICA 5160434
              DNI 12345678
              LIBRETA ENROLAMIENTO 1234567
            */
            const fullText = values[0];
            const match = fullText.match(/^(.*?)(\d[\d.\s-]*)$/);

            if (!match) {
              return {
                fullText,
                documentType: "",
                documentNumber: ""
              };
            }

            const documentType = normalize(match[1]).replace(/[:\-]+$/, "").trim();
            const documentNumber = String(match[2] || "").replace(/\D/g, "");

            return {
              fullText,
              documentType,
              documentNumber
            };
          }
        });

        const identity = result?.[0]?.result;

        if (identity?.documentNumber) {
          return {
            ...identity,
            tabId: tab.id
          };
        }
      } catch (error) {
        console.debug("Speecher: no se pudo leer una pestaña candidata de Emerix", error);
      }
    }

    return null;
  }

  function snapshot(type, phase) {
    const isRefi = type === "refi";
    const prefix = isRefi ? "r" : "s";

    const cuotas =
      (q(`#${prefix}_${phase === "oferta" ? "o" : "v"}_cuotas`)?.value || "")
        .trim();

    return {
      type: isRefi ? "Refinanciación" : "Reestructuración",
      module: type,
      phase: phase === "oferta" ? "Ofrecimiento" : "Venta",
      cuotas,
      products: phase === "venta" ? productSummary(type) : ""
    };
  }

  /*
    El historial se comporta como un UPSERT.

    Una operación se considera la misma si coinciden:
    - módulo (Refi/Reestru)
    - DNI/documento
    - sesión actual de operación

    "Nueva operación" rota la sesión. Por eso:
    - cambiar cuotas y volver a generar ACTUALIZA el registro;
    - iniciar una nueva operación puede crear un registro nuevo incluso para el mismo DNI.
  */
  async function addHistory(entry) {
    historyWriteQueue = historyWriteQueue.then(async () => {
      const operationSessionId =
        entry.operationSessionId ||
        await getOperationSession(entry.module);

      const now = new Date().toISOString();

      const data = await chrome.storage.local.get("speecherHistory");
      const history = Array.isArray(data.speecherHistory)
        ? data.speecherHistory
        : [];

      const dni = String(entry.dni || "").replace(/\D/g, "");

      const existingIndex = history.findIndex(item => {
        const sameModule = item.module === entry.module;
        const sameSession = item.operationSessionId === operationSessionId;

        if (!sameModule || !sameSession) return false;

        /*
          Con DNI disponible exigimos también coincidencia del documento.
          Sin DNI, la sesión actúa como fallback para no duplicar cada click.
        */
        if (dni) {
          return String(item.dni || "").replace(/\D/g, "") === dni;
        }

        return !item.dni;
      });

      if (existingIndex >= 0) {
        const previous = history[existingIndex];

        const updated = {
          ...previous,
          ...entry,
          dni,
          operationSessionId,
          id: previous.id,
          createdAt: previous.createdAt,
          updatedAt: now
        };

        history.splice(existingIndex, 1);
        history.unshift(updated);
      } else {
        history.unshift({
          id: makeId(),
          createdAt: now,
          updatedAt: now,
          operationSessionId,
          ...entry,
          dni
        });
      }

      await chrome.storage.local.set({
        speecherHistory: history.slice(0, 100)
      });

      if (currentModule === "historial" && currentHistoryTab === "operaciones") {
        await renderHistory();
      }
    });

    return historyWriteQueue;
  }

  async function recordGeneratedSpeech(type, phase) {
    const base = snapshot(type, phase);
    const identity = await getEmerixIdentity();
    const operationSessionId = await getOperationSession(type);

    await addHistory({
      ...base,
      operationSessionId,
      dni: identity?.documentNumber || "",
      documentType: identity?.documentType || ""
    });
  }

  [
    ["#r_o_gen", "refi", "oferta"],
    ["#r_v_gen", "refi", "venta"],
    ["#s_o_gen", "reestru", "oferta"],
    ["#s_v_gen", "reestru", "venta"]
  ].forEach(([selector, type, phase]) => {
    q(selector)?.addEventListener("click", () => {
      /*
        finance.js ya generó el speech porque se carga antes que app-shell.js.
        Ahora registramos/actualizamos el historial.
      */
      recordGeneratedSpeech(type, phase).catch(error => {
        console.error("Speecher: error al actualizar historial", error);
      });
    });
  });

  /*
    Una nueva operación debe permitir un nuevo registro histórico,
    incluso si más adelante se atiende nuevamente al mismo DNI.
  */
  q("#r_clear")?.addEventListener("click", () => {
    rotateOperationSession("refi");
  });

  q("#s_clear")?.addEventListener("click", () => {
    rotateOperationSession("reestru");
  });

  function formatDate(iso) {
    try {
      return new Intl.DateTimeFormat("es-AR", {
        dateStyle: "short",
        timeStyle: "short"
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  function escapeText(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  async function renderHistory() {
    const list = q("#historyList");
    if (!list) return;

    const { speecherHistory } =
      await chrome.storage.local.get("speecherHistory");

    const history = Array.isArray(speecherHistory)
      ? speecherHistory
      : [];

    const rawSearch = (q("#historySearch")?.value || "").trim();
    const searchDigits = rawSearch.replace(/\D/g, "");

    const filtered = history.filter(item => {
      if (!rawSearch) return true;

      if (searchDigits) {
        const dni = String(item.dni || "").replace(/\D/g, "");
        return dni.includes(searchDigits);
      }

      return String(item.documentType || "")
        .toLowerCase()
        .includes(rawSearch.toLowerCase());
    });

    if (!history.length) {
      list.innerHTML = `
        <div class="empty-state">
          Todavía no hay speeches generados en el historial.
          <br><br>
          Cuando Speecher encuentre la ficha principal de Emerix,
          asociará el número de documento al plan para poder buscarlo después.
        </div>
      `;
      return;
    }

    if (!filtered.length) {
      list.innerHTML = `
        <div class="empty-state">
          No encontré operaciones para <strong>${escapeText(rawSearch)}</strong>.
        </div>
      `;
      return;
    }

    list.innerHTML = filtered.map(item => {
      const details = [
        item.cuotas ? `${item.cuotas} cuotas` : "",
        item.products || ""
      ].filter(Boolean).join(" · ");

      const doc = item.dni
        ? `${item.documentType ? `${item.documentType} ` : "Documento "}${item.dni}`
        : "Documento no detectado";

      const changed =
        item.updatedAt &&
        item.createdAt &&
        item.updatedAt !== item.createdAt;

      return `
        <div class="history-item">
          <div class="history-main">
            <div class="history-type">
              ${escapeText(item.type)}
              <span class="history-phase">${escapeText(item.phase)}</span>
            </div>

            <div class="history-meta">
              ${escapeText(doc)}
              <br>
              ${escapeText(formatDate(item.updatedAt || item.createdAt))}
              ${changed ? " · actualizado" : ""}
              ${details ? `<br>${escapeText(details)}` : ""}
            </div>
          </div>

          <button
            class="history-open"
            data-module="${escapeText(item.module)}"
          >
            Ir al módulo
          </button>
        </div>
      `;
    }).join("");

    qa(".history-open").forEach(btn => {
      btn.addEventListener("click", () => {
        setModule(btn.dataset.module);
      });
    });
  }

  q("#historySearch")?.addEventListener("input", () => {
    renderHistory();
  });

  q("#clearHistory")?.addEventListener("click", async () => {
    if (!confirm("¿Querés borrar el historial local de Speecher?")) return;

    await chrome.storage.local.remove("speecherHistory");
    await renderHistory();
  });

  ensureOperationSessions();

  chrome.storage.local.get("speecherDashboard").then(({ speecherDashboard }) => {
    const saved = speecherDashboard?.module;
    currentHistoryTab = speecherDashboard?.historyTab === "operaciones"
      ? "operaciones"
      : "interacciones";

    if (["refi", "reestru", "prestamos", "historial", "updates"].includes(saved)) {
      setModule(saved, false);
    } else {
      setModule("refi", false);
    }
  });
})();
