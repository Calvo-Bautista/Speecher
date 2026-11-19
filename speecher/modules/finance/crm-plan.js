// Speecher · Confirmación de plan de pagos en Dynamics CRM.
//
// Agrega en la fase "Venta" de Refinanciación y Reestructuración una tarjeta
// que, al confirmar el plan:
//   1. crea la oportunidad de Refi/Reestru en el cliente abierto en Dynamics;
//   2. crea la interacción con el speech completo en "Notas internas".
//
// Las llamadas a la Web API las hace modules/crm/content/crm-api.js dentro de
// la pestaña del CRM (usa la sesión del usuario). Este archivo sólo arma los
// datos del plan y muestra el resultado.
(() => {
  const LOADS_KEY = "speecherCrmPlanLoads";

  const MODES = {
    refi: {
      prefix: "r",
      panel: "refi-venta",
      producto: "Refinanciación",
      descripcionDefault: "Gestión deudora",
      totalId: "r_total",
      outId: "r_v_out",
      nombreId: "r_v_nombre",
      cuotasId: "r_v_cuotas",
      cuotaId: "r_v_cuota",
      generate: () => typeof genRefiSale === "function" && genRefiSale()
    },
    reestru: {
      prefix: "s",
      panel: "reestru-venta",
      producto: "Reestructuración",
      descripcionDefault: "Alta",
      totalId: "s_total",
      outId: "s_v_out",
      nombreId: "s_v_nombre",
      cuotasId: "s_v_cuotas",
      cuotaId: "s_v_cuota",
      generate: () => typeof genReestruSale === "function" && genReestruSale()
    }
  };

  const MOTIVOS = ["Consulta-Asesoramiento", "Gestión", "Reclamo"];
  const el = (id) => document.getElementById(id);
  const val = (id) => (el(id)?.value || "").trim();

  function normalize(text) {
    return String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  }

  function toNumber(text) {
    if (!text) return NaN;
    if (typeof parseAnyNumber === "function") {
      const n = parseAnyNumber(text);
      return n === null ? NaN : n;
    }
    return Number(String(text).replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
  }

  function setStatus(mode, text, color = "#607d8b") {
    const node = el(`${MODES[mode].prefix}_crm_status`);
    if (!node) return;
    node.textContent = text;
    node.style.color = color;
  }

  // ── UI ─────────────────────────────────────────────────────────────

  function buildCard(mode) {
    const cfg = MODES[mode];
    const p = cfg.prefix;
    const panel = el(cfg.panel);
    if (!panel || el(`${p}_crm_card`)) return;

    const card = document.createElement("div");
    card.className = "card";
    card.id = `${p}_crm_card`;
    card.innerHTML = `
      <div class="section-title"><h2>Confirmar plan en CRM</h2><span class="badge">API</span></div>
      <div class="mini">Con la ficha del cliente abierta en Dynamics, crea la oportunidad de ${cfg.producto} y la interacción (sin exposición) con el speech completo como nota en su escala de tiempo.</div>
      <div class="grid">
        <div><label>Descripción de la interacción</label><select id="${p}_crm_desc" class="crm-select"></select></div>
        <div><label>Motivo</label><select id="${p}_crm_motivo" class="crm-select">${MOTIVOS.map((m) => `<option>${m}</option>`).join("")}</select></div>
        <div class="full crm-checks">
          <label><input type="checkbox" id="${p}_crm_do_int" checked> Cargar interacción</label>
          <label><input type="checkbox" id="${p}_crm_do_opp" checked> Cargar oportunidad</label>
        </div>
      </div>
      <div class="actions">
        <button id="${p}_crm_confirm" class="action danger">Confirmar plan y cargar en CRM</button>
        <button id="${p}_crm_diag" class="action outline">Diagnóstico CRM</button>
      </div>
      <div id="${p}_crm_status" class="status"></div>`;
    panel.appendChild(card);

    el(`${p}_crm_confirm`).addEventListener("click", () => confirmPlan(mode));
    el(`${p}_crm_diag`).addEventListener("click", () => runDiagnostics(mode));
    fillDescriptions(mode);
  }

  async function fillDescriptions(mode) {
    const cfg = MODES[mode];
    const select = el(`${cfg.prefix}_crm_desc`);
    let options = [];
    try {
      const { bap_catalog: catalog } = await chrome.storage.local.get("bap_catalog");
      const code = Object.entries(catalog?.productMap || {})
        .find(([, name]) => normalize(name) === normalize(cfg.producto))?.[0];
      options = (code && catalog?.descriptions?.[code]) || [];
    } catch (_e) { /* sin catálogo sincronizado */ }
    if (!options.length) options = [cfg.descripcionDefault];

    select.innerHTML = "";
    for (const desc of options) {
      const opt = document.createElement("option");
      opt.value = desc;
      opt.textContent = desc;
      select.appendChild(opt);
    }
    const preferred = options.find((d) => normalize(d) === normalize(cfg.descripcionDefault));
    if (preferred) select.value = preferred;
  }

  // ── Pestaña de Dynamics ───────────────────────────────────────────

  function sendToTab(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message, noReceiver: true });
          return;
        }
        resolve(response || { ok: false, error: "Sin respuesta del CRM." });
      });
    });
  }

  /*
   * Lee el contexto desde Xrm (mundo MAIN de la página). Funciona también con
   * la app multisesión, donde la URL no siempre apunta a la ficha del cliente.
   */
  async function xrmHints(tabId) {
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: () => {
          const out = [];
          const add = (entity, id) => { if (entity && id) out.push({ entity, id }); };
          const fromInput = (input) => {
            if (input && (input.pageType === "entityrecord" || input.entityName)) add(input.entityName, input.entityId);
          };
          const X = window.Xrm;
          try { fromInput(X?.Utility?.getPageContext?.()?.input); } catch (_e) {}
          try {
            const ent = X?.Page?.data?.entity;
            if (ent) add(ent.getEntityName(), ent.getId());
          } catch (_e) {}
          // Sesiones (app multisesión): primero la pestaña enfocada, después el resto (incluida la ficha ancla).
          const sessionApis = [window.Microsoft?.Apm, X?.App?.sessions].filter(Boolean);
          for (const apiObj of sessionApis) {
            try {
              const session = apiObj.getFocusedSession?.();
              if (!session) continue;
              try { fromInput(session.getFocusedTab?.()?.pageInput); } catch (_e) {}
              let tabs = [];
              try {
                const coll = session.tabs || session.getAllTabs?.();
                if (Array.isArray(coll)) tabs = coll;
                else if (coll?.getAll) { const all = coll.getAll(); tabs = Array.isArray(all) ? all : (all?.get?.() || []); }
                else if (coll?.forEach) coll.forEach((t) => tabs.push(t));
                else if (coll) tabs = Object.values(coll);
              } catch (_e) {}
              tabs.forEach((t) => { try { fromInput(t?.pageInput || t?.getPageInput?.()); } catch (_e) {} });
            } catch (_e) {}
          }
          return out;
        }
      });
      return Array.isArray(res?.result) ? res.result : [];
    } catch (_e) {
      return [];
    }
  }

  async function findCrmTab() {
    const tabs = await chrome.tabs.query({ url: "https://supervielle.crm.dynamics.com/*" });
    if (!tabs.length) {
      throw new Error("No hay ninguna pestaña de Dynamics CRM abierta.");
    }
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

    let sawReceiver = false;
    for (const tab of tabs) {
      const hints = await xrmHints(tab.id);
      const res = await sendToTab(tab.id, { type: "BAP_CRM_GET_CONTEXT", hints });
      if (res?.noReceiver) continue;
      sawReceiver = true;
      if (res?.ok && res.customer) return { tab, customer: res.customer };
    }
    if (!sawReceiver) {
      throw new Error("Recargá la pestaña de Dynamics (F5) para que Speecher pueda conectarse.");
    }
    throw new Error("No se detectó el cliente: dejá enfocada en Dynamics la pestaña del cliente (o de una interacción suya) y volvé a intentar.");
  }

  // ── Datos del plan ────────────────────────────────────────────────

  function buildPlan(mode) {
    const cfg = MODES[mode];
    const p = cfg.prefix;

    if (!val(cfg.outId)) cfg.generate();
    const speech = val(cfg.outId);
    if (!speech) throw new Error("Generá el speech de venta antes de confirmar.");

    const nombre = val(cfg.nombreId);
    const cuotas = val(cfg.cuotasId);
    const cuota = val(cfg.cuotaId);
    const totalText = val(cfg.totalId);
    const total = toNumber(totalText);
    const money = (x) => (typeof window.money === "function" ? window.money(x) : x);

    const detalle = [
      `${cfg.producto} confirmada por el cliente.`,
      cuotas ? `Cuotas: ${cuotas}` : "",
      cuota ? `Valor cuota: ${money(cuota)}` : "",
      totalText ? `Monto total: ${money(totalText)}` : ""
    ].filter(Boolean).join(" · ");

    // La exposición queda vacía: el speech completo va como nota en la línea de tiempo.
    const exposicion = "";

    return {
      tipo: mode,
      productoNombre: cfg.producto,
      descripcion: val(`${p}_crm_desc`) || cfg.descripcionDefault,
      motivo: val(`${p}_crm_motivo`) || MOTIVOS[0],
      origen: "Chat",
      plataforma: "Comercial",
      exposicion,
      speech,
      clienteEmerix: nombre,
      oportunidad: {
        nombre: `${cfg.producto}${nombre ? ` - ${nombre}` : ""}`,
        montoTotal: Number.isFinite(total) ? total : null,
        detalle
      },
      createInteraction: el(`${p}_crm_do_int`)?.checked !== false,
      createOpportunity: el(`${p}_crm_do_opp`)?.checked !== false
    };
  }

  async function sessionKey(mode) {
    const { speecherOperationSessions } = await chrome.storage.local.get("speecherOperationSessions");
    return `${mode}:${speecherOperationSessions?.[mode] || "sin-sesion"}`;
  }

  async function getLoad(key) {
    const data = await chrome.storage.local.get(LOADS_KEY);
    return data?.[LOADS_KEY]?.[key] || {};
  }

  async function saveLoad(key, patch) {
    const data = await chrome.storage.local.get(LOADS_KEY);
    const all = data?.[LOADS_KEY] || {};
    all[key] = { ...(all[key] || {}), ...patch, updatedAt: new Date().toISOString() };
    // Conservamos sólo las últimas 50 operaciones.
    const trimmed = Object.fromEntries(
      Object.entries(all).sort((a, b) => String(b[1].updatedAt).localeCompare(String(a[1].updatedAt))).slice(0, 50)
    );
    await chrome.storage.local.set({ [LOADS_KEY]: trimmed });
  }

  function namesLookAlike(a, b) {
    const tokens = (x) => new Set(normalize(x).split(/[^a-z]+/).filter((t) => t.length > 2));
    const ta = tokens(a), tb = tokens(b);
    if (!ta.size || !tb.size) return true; // no hay con qué comparar
    return [...ta].some((t) => tb.has(t));
  }

  // ── Acciones ──────────────────────────────────────────────────────

  async function confirmPlan(mode) {
    const cfg = MODES[mode];
    const button = el(`${cfg.prefix}_crm_confirm`);
    button.disabled = true;

    try {
      const plan = buildPlan(mode);
      const key = await sessionKey(mode);
      const previous = await getLoad(key);

      if (previous.interactionId && plan.createInteraction) {
        if (!confirm("Esta operación ya tiene una interacción cargada en CRM. ¿Cargar otra igualmente?")) {
          plan.createInteraction = false;
        }
      }
      if (previous.opportunityId && plan.createOpportunity) {
        plan.createOpportunity = false;
        plan.existingOpportunityId = previous.opportunityId;
      }
      if (!plan.createInteraction && !plan.createOpportunity) {
        setStatus(mode, "No hay nada nuevo para cargar en esta operación.", "#d97706");
        return;
      }

      setStatus(mode, "Buscando la ficha del cliente en Dynamics…");
      const { tab, customer } = await findCrmTab();

      setStatus(mode, "Validando datos contra el CRM…");
      // Fijamos el cliente detectado para que validación y carga usen el mismo.
      plan.customerHints = [{ entity: customer.entity, id: customer.id }];
      const preview = await sendToTab(tab.id, { type: "BAP_CRM_CONFIRM_PLAN", payload: { ...plan, dryRun: true } });
      if (!preview?.ok) throw new Error(preview?.error || "No se pudo validar el plan.");

      const lines = [
        `Cliente CRM: ${customer.name || customer.id}`,
        plan.clienteEmerix ? `Cliente Emerix: ${plan.clienteEmerix}` : "",
        "",
        ...preview.summary.slice(1),
        plan.existingOpportunityId ? "Oportunidad: ya creada en un intento anterior (se reutiliza)." : ""
      ];
      if (plan.clienteEmerix && customer.name && !namesLookAlike(plan.clienteEmerix, customer.name)) {
        lines.unshift("⚠ EL CLIENTE ABIERTO EN CRM NO COINCIDE CON EL DE EMERIX ⚠", "");
      }
      if (preview.warnings?.length) lines.push("", "Avisos:", ...preview.warnings.map((w) => `• ${w}`));
      lines.push("", "¿Confirmás la carga en Dynamics?");

      if (!confirm(lines.filter((l, i, arr) => l || arr[i - 1]).join("\n"))) {
        setStatus(mode, "Carga cancelada.", "#d97706");
        return;
      }

      setStatus(mode, "Cargando en Dynamics…");
      const res = await sendToTab(tab.id, { type: "BAP_CRM_CONFIRM_PLAN", payload: plan });

      if (!res?.ok) {
        if (res?.partial?.opportunityId) {
          await saveLoad(key, { opportunityId: res.partial.opportunityId });
          throw new Error(`Se creó la oportunidad pero falló la interacción: ${res.error}. Reintentá: la oportunidad no se duplica.`);
        }
        throw new Error(res?.error || "Error desconocido al cargar en CRM.");
      }

      await saveLoad(key, {
        ...(res.opportunityId ? { opportunityId: res.opportunityId } : {}),
        ...(res.interactionId ? { interactionId: res.interactionId, interactionEntity: res.interactionEntity } : {}),
        customerId: customer.id
      });

      const done = [
        res.opportunityId ? "oportunidad" : "",
        res.interactionId ? "interacción" : ""
      ].filter(Boolean).join(" e ");
      if (res.warnings?.length) {
        console.warn("Speecher CRM:", res.warnings);
        setStatus(mode, `✔ Se cargó ${done} en Dynamics. Avisos: ${res.warnings.join(" | ")}`, "#d97706");
      } else {
        setStatus(mode, `✔ Se cargó ${done} en Dynamics.`, "#059669");
      }
    } catch (error) {
      console.error("Speecher CRM:", error);
      setStatus(mode, `Error: ${error.message || error}`, "#e11d48");
    } finally {
      button.disabled = false;
    }
  }

  async function runDiagnostics(mode) {
    try {
      setStatus(mode, "Leyendo metadatos del CRM…");
      const tabs = await chrome.tabs.query({ url: "https://supervielle.crm.dynamics.com/*" });
      if (!tabs.length) throw new Error("No hay ninguna pestaña de Dynamics CRM abierta.");
      tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

      let res = null;
      for (const tab of tabs) {
        res = await sendToTab(tab.id, { type: "BAP_CRM_DIAGNOSE", hints: await xrmHints(tab.id) });
        if (!res?.noReceiver) break;
      }
      if (!res?.ok) throw new Error(res?.error || "Recargá la pestaña de Dynamics (F5).");

      const d = res.data;
      // El archivo no incluye datos del cliente, sólo metadatos.
      const exportable = { ...d, customer: d.customer ? { entity: d.customer.entity } : null };
      const blob = new Blob([JSON.stringify(exportable, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "speecher-diagnostico-crm.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2500);

      const parts = [
        `Interacción: ${d.interaction?.logicalName || "NO encontrada"}`,
        `Notas internas: ${d.interaction?.internalNotesAttribute || "NO detectado"}`,
        `Requeridos oportunidad: ${d.opportunity?.required?.length ?? "?"}`,
        `Cliente abierto: ${d.customer ? "sí" : "no"}`
      ];
      if (d.errors?.length) parts.push(`Errores: ${d.errors.join(" | ")}`);
      setStatus(mode, parts.join(" · "), d.errors?.length ? "#d97706" : "#059669");
    } catch (error) {
      setStatus(mode, `Error: ${error.message || error}`, "#e11d48");
    }
  }

  // ── Inicio ────────────────────────────────────────────────────────

  const style = document.createElement("style");
  style.textContent = `
    .crm-select{width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;font-size:12px;background:#fff}
    .crm-checks{display:flex;gap:16px;flex-wrap:wrap}
    .crm-checks label{display:flex;align-items:center;gap:6px;font-size:11px;color:#333;margin:0}
    .crm-checks input{width:auto}`;
  document.head.appendChild(style);

  Object.keys(MODES).forEach(buildCard);
})();
