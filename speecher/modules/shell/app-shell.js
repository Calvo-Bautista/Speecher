
(() => {
  const q = (sel) => document.querySelector(sel);
  const qa = (sel) => [...document.querySelectorAll(sel)];

  const titles = {
    refi: ["Refinanciación", "Importá desde Emerix, completá los datos manuales y generá el speech."],
    reestru: ["Reestructuración", "Importá la simulación de Emerix y completá los campos manuales de Reestru."],
    prestamos: ["Préstamos", "Importá la simulación desde Dynamics CRM y generá el speech de confirmación."],
    updates: ["Actualizaciones", "Descargá la última versión de Speecher y seguí el tutorial de instalación."]
  };

  let currentModule = "refi";
  let loanMounted = false;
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
        module: currentModule
      }
    });
  }

  function setModule(module, persist = true) {
    currentModule = module;

    qa(".nav-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.module === module);
    });

    q("#financeWorkspace").style.display =
      (module === "refi" || module === "reestru") ? "" : "none";

    q("#prestamosView").classList.toggle("active", module === "prestamos");
    q("#updatesView")?.classList.toggle("active", module === "updates");

    if (module === "refi" || module === "reestru") {
      const hiddenModeButton = q(`.mode-btn[data-mode="${module}"]`);
      if (hiddenModeButton) hiddenModeButton.click();
    }

    if (module === "prestamos" && !loanMounted) {
      const mod = window.SpeecherModules?.prestamos;
      if (mod?.mount) {
        mod.mount(q("#prestamos-root"), {
          storage: chrome.storage.session, // SEC-01: datos del préstamo sólo en memoria
          navigate: setModule,
          getOperationSession,
          rotateOperationSession
        });
      }
      loanMounted = true;
    }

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
    "Nueva operación" rota la sesión: habilita una nueva carga en CRM
    sin que el control de duplicados la confunda con la anterior.
  */
  // SEC-08: sólo rota si el agente confirmó el borrado (finance.js avisa con este evento).
  document.addEventListener("speecher:operation-cleared", (event) => {
    const mode = event.detail?.mode;
    if (mode === "refi" || mode === "reestru") rotateOperationSession(mode);
  });

  ensureOperationSessions();

  chrome.storage.local.get("speecherDashboard").then(({ speecherDashboard }) => {
    const saved = speecherDashboard?.module;
    if (["refi", "reestru", "prestamos", "updates"].includes(saved)) {
      setModule(saved, false);
    } else {
      setModule("refi", false);
    }
  });
})();
