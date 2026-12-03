// Speecher · Confirmación de plan de pagos en Dynamics CRM.
//
// Agrega en la fase "Venta" de Refinanciación y Reestructuración una tarjeta
// que, al confirmar el plan:
//   1. crea la oportunidad de Refi/Reestru en el cliente abierto en Dynamics;
//   2. crea la interacción con el speech completo como nota "speech".
// En Préstamos sólo se carga la interacción (la oportunidad se crea a mano
// al sacar el préstamo).
//
// Las llamadas a la Web API las hace modules/crm/content/crm-api.js dentro de
// la pestaña del CRM (usa la sesión del usuario). Este archivo sólo arma los
// datos del plan y muestra el resultado.
(() => {
  const LOADS_KEY = "speecherCrmPlanLoads";

  // ── Fecha de cierre: N días hábiles (sin sáb/dom ni feriados nacionales) ──
  // Feriados de https://api.argentinadatos.com/v1/feriados/{año}. Se cachean
  // por año en chrome.storage.local y se refrescan cada 7 días.
  const FERIADOS_KEY = "speecherFeriados";
  const FERIADOS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const DIAS_HABILES_CIERRE = 7;

  function isoLocal(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function normalizarFecha(value) {
    const text = String(value || "").trim();
    let m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return "";
  }

  const LOG = "[Speecher feriados]";

  async function feriadosDelAnio(year) {
    const { [FERIADOS_KEY]: cache = {} } = await chrome.storage.local.get(FERIADOS_KEY);
    const cached = cache[year];
    if (cached && Date.now() - cached.at < FERIADOS_TTL_MS) {
      console.info(`${LOG} ${year}: ${cached.fechas.length} feriados desde caché (consultados ${new Date(cached.at).toLocaleString()})`);
      return cached.fechas;
    }
    const url = `https://api.argentinadatos.com/v1/feriados/${year}`;
    try {
      console.info(`${LOG} GET ${url}`);
      const t0 = performance.now();
      const res = await fetch(url, { cache: "no-store" });
      console.info(`${LOG} respuesta HTTP ${res.status} en ${Math.round(performance.now() - t0)} ms`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("respuesta inesperada");
      const fechas = data.map((f) => normalizarFecha(f?.fecha)).filter(Boolean);
      console.info(`${LOG} ${year}: ${fechas.length} feriados recibidos`, data);
      cache[year] = { at: Date.now(), fechas };
      await chrome.storage.local.set({ [FERIADOS_KEY]: cache });
      return fechas;
    } catch (err) {
      console.warn(`${LOG} no se pudieron obtener los feriados ${year}${cached ? " (se usa la caché vencida)" : ""}`, err);
      return cached?.fechas || null; // si hay caché vieja, mejor que nada
    }
  }

  // Cuenta N días hábiles incluyendo hoy (si hoy es hábil, es el día 1).
  async function fechaCierreHabil(dias = DIAS_HABILES_CIERRE, desde = new Date()) {
    const date = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate());
    const feriados = new Set();
    const anios = new Set();
    const salteados = [];
    let sinFeriados = false;
    let contados = 0;
    for (;;) {
      const year = date.getFullYear();
      if (!anios.has(year)) {
        anios.add(year);
        const fechas = await feriadosDelAnio(year);
        if (fechas) fechas.forEach((f) => feriados.add(f));
        else sinFeriados = true;
      }
      const iso = isoLocal(date);
      const dow = date.getDay();
      if (feriados.has(iso)) salteados.push(`${iso} (feriado)`);
      else if (dow !== 0 && dow !== 6 && ++contados >= dias) break;
      date.setDate(date.getDate() + 1);
    }
    const fecha = isoLocal(date);
    console.info(`${LOG} cierre: ${dias} días hábiles contando desde ${isoLocal(desde)} → ${fecha}`,
      salteados.length ? `· feriados salteados: ${salteados.join(", ")}` : "· sin feriados en el período",
      sinFeriados ? "· ⚠ SIN DATOS DE FERIADOS" : "");
    return { fecha, sinFeriados };
  }

  const MODES = {
    refi: {
      prefix: "r",
      panel: "refi-venta",
      producto: "Refinanciación",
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
      totalId: "s_total",
      outId: "s_v_out",
      nombreId: "s_v_nombre",
      cuotasId: "s_v_cuotas",
      cuotaId: "s_v_cuota",
      generate: () => typeof genReestruSale === "function" && genReestruSale()
    },
    prestamos: {
      prefix: "p",
      producto: "Préstamos",
      interactionOnly: true,
      outId: "p_out",
      // Generar escribe el speech en #p_out antes de su primer await.
      generate: () => el("p_generate")?.click()
    }
  };

  // Valores fijos de la interacción al confirmar un plan.
  const INTERACCION = { descripcion: "Alta", motivo: "Consulta-Asesoramiento", origen: "Chat", plataforma: "Comercial" };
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

  function buildCard(mode, container = null) {
    const cfg = MODES[mode];
    const p = cfg.prefix;
    const panel = container || (cfg.panel && el(cfg.panel));
    if (!panel || el(`${p}_crm_card`)) return;

    const card = document.createElement("div");
    card.className = cfg.interactionOnly ? "sp-loan-card" : "card";
    card.id = `${p}_crm_card`;
    card.innerHTML = cfg.interactionOnly ? `
      <div class="section-title"><h2>Cargar interacción en CRM</h2><span class="badge">API</span></div>
      <div class="mini">Con la ficha del cliente abierta en Dynamics, crea la interacción de ${cfg.producto} (sin exposición) con el speech completo como nota en su escala de tiempo. La oportunidad se carga a mano.</div>
      <div class="mini">Interacción: ${cfg.producto} · Descripción ${INTERACCION.descripcion} · Motivo ${INTERACCION.motivo}</div>
      <div class="actions">
        <button id="${p}_crm_confirm" class="action danger">Cargar interacción en CRM</button>
      </div>
      <div id="${p}_crm_status" class="status"></div>` : `
      <div class="section-title"><h2>Confirmar plan en CRM</h2><span class="badge">API</span></div>
      <div class="mini">Con la ficha del cliente abierta en Dynamics, crea la oportunidad de ${cfg.producto} y la interacción (sin exposición) con el speech completo como nota en su escala de tiempo.</div>
      <div class="grid">
        <div class="full mini">Interacción: ${cfg.producto} · Descripción ${INTERACCION.descripcion} · Motivo ${INTERACCION.motivo}</div>
        <div class="full crm-checks">
          <label><input type="checkbox" id="${p}_crm_do_int" checked> Cargar interacción</label>
          <label><input type="checkbox" id="${p}_crm_do_opp" checked> Cargar oportunidad</label>
        </div>
      </div>
      <div class="actions">
        <button id="${p}_crm_confirm" class="action danger">Confirmar plan y cargar en CRM</button>
      </div>
      <div id="${p}_crm_status" class="status"></div>`;
    panel.appendChild(card);

    el(`${p}_crm_confirm`).addEventListener("click", () => confirmPlan(mode));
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

  /*
   * SEC-07: busca el cliente en TODAS las pestañas de Dynamics. Si aparecen
   * clientes distintos no adivina por "la más reciente": le pide al agente
   * que elija. Devuelve { tab, customer }.
   */
  async function findCrmTab() {
    const tabs = await chrome.tabs.query({ url: "https://supervielle.crm.dynamics.com/*" });
    if (!tabs.length) {
      throw new Error("No hay ninguna pestaña de Dynamics CRM abierta.");
    }
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

    let sawReceiver = false;
    const found = [];
    for (const tab of tabs) {
      const hints = await xrmHints(tab.id);
      const res = await sendToTab(tab.id, { type: "BAP_CRM_GET_CONTEXT", hints });
      if (res?.noReceiver) continue;
      sawReceiver = true;
      if (res?.ok && res.customer?.id) found.push({ tab, customer: res.customer });
    }
    if (!sawReceiver) {
      throw new Error("Recargá la pestaña de Dynamics (F5) para que Speecher pueda conectarse.");
    }
    if (!found.length) {
      throw new Error("No se detectó el cliente: dejá enfocada en Dynamics la pestaña del cliente (o de una interacción suya) y volvé a intentar.");
    }

    const distinct = [];
    for (const item of found) {
      if (!distinct.some((d) => d.customer.id === item.customer.id)) distinct.push(item);
    }
    if (distinct.length === 1) return distinct[0];

    const options = distinct
      .map((d, i) => `${i + 1}) ${d.customer.name || d.customer.id}${i === 0 ? "  (pestaña usada más recientemente)" : ""}`)
      .join("\n");
    const answer = prompt(
      `Hay ${distinct.length} clientes distintos abiertos en Dynamics:\n\n${options}\n\n` +
      "Escribí el número del cliente sobre el que querés cargar:",
      "1"
    );
    if (answer === null) throw new Error("Carga cancelada: no se eligió el cliente.");
    const index = Number.parseInt(answer, 10) - 1;
    if (!(index >= 0 && index < distinct.length)) {
      throw new Error("Número de cliente inválido. Volvé a intentar.");
    }
    return distinct[index];
  }

  // ── Datos del plan ────────────────────────────────────────────────

  function buildPlan(mode) {
    const cfg = MODES[mode];
    const p = cfg.prefix;

    if (!val(cfg.outId)) cfg.generate();
    const speech = val(cfg.outId);
    if (!speech) throw new Error("Generá el speech de venta antes de confirmar.");

    const nombre = cfg.nombreId ? val(cfg.nombreId) : "";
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
      descripcion: INTERACCION.descripcion,
      motivo: INTERACCION.motivo,
      origen: INTERACCION.origen,
      plataforma: INTERACCION.plataforma,
      exposicion,
      speech,
      clienteEmerix: nombre,
      oportunidad: {
        nombre: `${cfg.producto}${nombre ? ` - ${nombre}` : ""}`,
        montoTotal: Number.isFinite(total) ? total : null,
        detalle
      },
      createInteraction: cfg.interactionOnly || el(`${p}_crm_do_int`)?.checked !== false,
      createOpportunity: !cfg.interactionOnly && el(`${p}_crm_do_opp`)?.checked !== false
    };
  }

  /*
   * SEC-08: el control de duplicados se indexa por operación Y por cliente
   * CRM. Atender a otro cliente sin "Limpiar" no reutiliza la oportunidad del
   * anterior, y reintentar con el mismo cliente no la duplica. Se guarda en
   * chrome.storage.session (SEC-01): sólo GUIDs y sólo mientras dure la sesión.
   */
  async function sessionKey(mode, customerId) {
    const { speecherOperationSessions } = await chrome.storage.local.get("speecherOperationSessions");
    return `${mode}:${speecherOperationSessions?.[mode] || "sin-sesion"}:${customerId}`;
  }

  async function getLoad(key) {
    const data = await chrome.storage.session.get(LOADS_KEY);
    return data?.[LOADS_KEY]?.[key] || {};
  }

  async function saveLoad(key, patch) {
    const data = await chrome.storage.session.get(LOADS_KEY);
    const all = data?.[LOADS_KEY] || {};
    all[key] = { ...(all[key] || {}), ...patch, updatedAt: new Date().toISOString() };
    // Conservamos sólo las últimas 50 operaciones.
    const trimmed = Object.fromEntries(
      Object.entries(all).sort((a, b) => String(b[1].updatedAt).localeCompare(String(a[1].updatedAt))).slice(0, 50)
    );
    await chrome.storage.session.set({ [LOADS_KEY]: trimmed });
  }

  /*
   * SEC-07: compara el nombre de Emerix con el del CRM. Exige al menos dos
   * palabras en común (o todas, si alguno tiene una sola), para que no alcance
   * con compartir un apellido frecuente. null = no hay con qué comparar.
   */
  function namesLookAlike(a, b) {
    const tokens = (x) => new Set(normalize(x).split(/[^a-z]+/).filter((t) => t.length > 2));
    const ta = tokens(a), tb = tokens(b);
    if (!ta.size || !tb.size) return null;
    const common = [...ta].filter((t) => tb.has(t)).length;
    return common >= Math.min(2, ta.size, tb.size);
  }

  // ── Acciones ──────────────────────────────────────────────────────

  async function confirmPlan(mode) {
    const cfg = MODES[mode];
    const button = el(`${cfg.prefix}_crm_confirm`);
    button.disabled = true;

    try {
      const plan = buildPlan(mode);

      setStatus(mode, "Buscando la ficha del cliente en Dynamics…");
      const { tab, customer } = await findCrmTab();
      const key = await sessionKey(mode, customer.id);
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

      let avisoCierre = "";
      if (plan.createOpportunity) {
        setStatus(mode, "Calculando fecha de cierre (días hábiles)…");
        const cierre = await fechaCierreHabil();
        plan.oportunidad.fechaCierre = cierre.fecha;
        if (cierre.sinFeriados) {
          avisoCierre = `No se pudieron consultar los feriados nacionales: el cierre se calculó con ${DIAS_HABILES_CIERRE} días hábiles sin descontar feriados. Revisalo en la oportunidad.`;
        }
      }

      setStatus(mode, "Validando datos contra el CRM…");
      // Fijamos el cliente detectado para que validación y carga usen el mismo.
      plan.customerHints = [{ entity: customer.entity, id: customer.id }];
      const preview = await sendToTab(tab.id, { type: "BAP_CRM_CONFIRM_PLAN", payload: { ...plan, dryRun: true } });
      if (!preview?.ok) throw new Error(preview?.error || "No se pudo validar el plan.");
      if (preview.customer?.id !== customer.id) {
        throw new Error("El cliente cambió mientras se validaba el plan. Volvé a intentar.");
      }

      const lines = [
        `Cliente CRM: ${customer.name || customer.id}`,
        plan.clienteEmerix ? `Cliente Emerix: ${plan.clienteEmerix}` : "",
        "",
        ...preview.summary.slice(1),
        plan.existingOpportunityId ? "Oportunidad: ya creada en un intento anterior (se reutiliza)." : ""
      ];
      const coincide = namesLookAlike(plan.clienteEmerix, customer.name);
      if (coincide === false) {
        lines.unshift("⚠ EL CLIENTE ABIERTO EN CRM NO COINCIDE CON EL DE EMERIX ⚠", "");
      } else if (coincide === null && cfg.nombreId) {
        lines.unshift("⚠ No hay nombre de cliente de Emerix para comparar: verificá que el cliente CRM sea el correcto.", "");
      }
      const avisos = [...(preview.warnings || []), ...(avisoCierre ? [avisoCierre] : [])];
      if (avisos.length) lines.push("", "Avisos:", ...avisos.map((w) => `• ${w}`));
      lines.push("", "¿Confirmás la carga en Dynamics?");

      if (!confirm(lines.filter((l, i, arr) => l || arr[i - 1]).join("\n"))) {
        setStatus(mode, "Carga cancelada.", "#d97706");
        return;
      }
      if (coincide === false && !confirm(
        `Último control: el cliente de Emerix (${plan.clienteEmerix}) no coincide con el de Dynamics (${customer.name}).\n\n¿Cargar igual sobre ${customer.name}?`
      )) {
        setStatus(mode, "Carga cancelada: el cliente no coincide.", "#d97706");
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

      const clienteDistinto = Boolean(res.customer?.id && res.customer.id !== customer.id);
      if (clienteDistinto) {
        // No debería pasar (la carga usa el cliente fijado en modo estricto), pero si pasa hay que revisarlo a mano.
        console.error("Speecher CRM: cliente distinto al confirmado", { confirmado: customer, cargado: res.customer });
        setStatus(mode, `⚠ Revisá en Dynamics: la carga quedó en ${res.customer.name || res.customer.id} y no en ${customer.name || customer.id}.`, "#e11d48");
      }

      await saveLoad(key, {
        ...(res.opportunityId ? { opportunityId: res.opportunityId } : {}),
        ...(res.interactionId ? { interactionId: res.interactionId, interactionEntity: res.interactionEntity } : {})
      });

      const done = [
        res.opportunityId ? "oportunidad" : "",
        res.interactionId ? "interacción" : ""
      ].filter(Boolean).join(" e ");
      if (clienteDistinto) {
        // Se deja el aviso de cliente distinto a la vista.
      } else if (res.warnings?.length) {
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

  // ── Inicio ────────────────────────────────────────────────────────

  const style = document.createElement("style");
  style.textContent = `
    .crm-select{width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;font-size:12px;background:#fff}
    .crm-checks{display:flex;gap:16px;flex-wrap:wrap}
    .crm-checks label{display:flex;align-items:center;gap:6px;font-size:11px;color:#333;margin:0}
    .crm-checks input{width:auto}`;
  document.head.appendChild(style);

  // Refi y Reestru tienen su panel en app.html; Préstamos se monta al abrir el módulo.
  Object.keys(MODES).filter((m) => MODES[m].panel).forEach((m) => buildCard(m));
  window.SpeecherCrmPlan = { mountCard: (mode, container) => buildCard(mode, container), fechaCierreHabil };
})();
