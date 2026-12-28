// Speecher · Plantillas de speech con marcadores y catálogo de campos.
//
// Los textos de los speeches pueden editarse desde Power Apps (tabla "Speech"
// de Dataverse, ver docs/powerapps/README.md). Cada texto usa marcadores como
// {cuota} o {nombre}; Speecher los completa con los datos del formulario, que
// a su vez se importan del plan de pagos de Emerix.
//
// El CATÁLOGO de marcadores vive acá, en el código (opción 1): un supervisor
// sólo puede usar los marcadores de la lista. Agregar un campo nuevo de Emerix
// es agregar una entrada en CAMPOS (y su lectura en finance.js).
//
// Sintaxis de las plantillas:
//   {marcador}                  → valor del campo (con su texto por defecto si está vacío)
//   {#condicion} … {/condicion} → el bloque se incluye sólo si la condición se cumple
//   Un marcador que no existe en el catálogo sale como [FALTA: marcador] y se avisa.
//
// Si no se puede leer la tabla (sin pestaña de Dynamics, sin permisos o la
// tabla todavía no existe) se usan los textos por defecto de este archivo, que
// son los mismos que generaba Speecher antes.
(() => {
  const CACHE_KEY = "speecherSpeechTemplates";
  const REFRESH_MS = 10 * 60 * 1000;
  const MAX_TEXT = 20000;
  const LOG = "[Speecher speeches]";

  // Helpers de finance.js (se resuelven al generar, no al cargar).
  const val = (id) => (document.getElementById(id)?.value || "").trim();
  const fmtMoney = (x) => (typeof money === "function" ? money(x) : x);
  const loans = (type) => (type === "refi" ? (typeof refiLoans !== "undefined" ? refiLoans : []) : (typeof reestruLoans !== "undefined" ? reestruLoans : []));

  // ── Catálogo de campos ───────────────────────────────────────────
  // Por cada speech: marcador → { etiqueta, emerix (de dónde sale), get() }.
  // "emerix" documenta el id del casillero del simulador del que se importa
  // el dato (versión actual / legacy); "manual" o "calculado" si no viene de ahí.

  const texto = (id, fallback) => () => val(id) || fallback;
  const montoSiHay = (id, fallback) => () => (val(id) ? fmtMoney(val(id)) : fallback);
  const monto = (id) => () => fmtMoney(val(id));

  function productosRefi() {
    const productos = [];
    loans("refi").forEach((l) => {
      if ((l.numero || "").trim() || (l.deuda || "").trim()) productos.push(`* Préstamo Personal Nro ${(l.numero || "").trim() || "XX"} con una deuda total comprensiva de capital e intereses de ${fmtMoney((l.deuda || "").trim())}.`);
    });
    if (val("r_visa_num") || val("r_visa_deuda")) productos.push(`* Tarjeta de Crédito Visa${val("r_visa_num") ? ` cuenta número ${val("r_visa_num")}` : ""} con una deuda total incluyendo los consumos registrados y las cuotas a vencer, los gastos, comisiones e intereses de ${fmtMoney(val("r_visa_deuda"))}.`);
    if (val("r_master_num") || val("r_master_deuda")) productos.push(`* Tarjeta de Crédito Mastercard${val("r_master_num") ? ` cuenta número ${val("r_master_num")}` : ""} con una deuda total incluyendo los consumos registrados y las cuotas a vencer, los gastos, comisiones e intereses de ${fmtMoney(val("r_master_deuda"))}.`);
    if (val("r_cc_num") || val("r_cc_sub") || val("r_cc_deuda")) productos.push(`* Cuenta Corriente Nro ${val("r_cc_num") || "XX"} Subcuenta ${val("r_cc_sub") || "XX"} con una deuda comprensiva de capital e intereses de ${fmtMoney(val("r_cc_deuda"))}.`);
    return productos.length ? productos.join("\n") : "[COMPLETAR PRODUCTOS]";
  }

  function productosReestru() {
    const productos = [];
    loans("reestru").forEach((l) => {
      const num = (l.numero || "").trim(), fecha = (l.fecha || "").trim(), deuda = (l.deuda || "").trim();
      if (num || fecha || deuda) productos.push(`* Préstamo Personal Nro°${num || "XX"}, tomado el día ${fecha || "XX/XX/XXXX"} con una deuda total comprensiva de capital e intereses de ${fmtMoney(deuda)}.`);
    });
    if (tieneVisaReestru()) productos.push(`* Tarjeta de Crédito Visa cuenta número ${val("s_visa_num") || "XX"} con una deuda total, incluyendo los consumos registrados del mes y las cuotas a vencer, los gastos, comisiones e intereses de ${fmtMoney(val("s_visa_deuda"))}.`);
    if (tieneMasterReestru()) productos.push(`* Tarjeta de Credito Mastercard cuenta número ${val("s_master_num") || "XX"} con una deuda total, incluyendo los consumos registrados y las cuotas a vencer, los gastos, comisiones e intereses de ${fmtMoney(val("s_master_deuda"))}.`);
    return productos.length ? productos.join("\n") : "[COMPLETAR PRODUCTOS]";
  }
  const tieneVisaReestru = () => !!(val("s_visa_num") || val("s_visa_deuda"));
  const tieneMasterReestru = () => !!(val("s_master_num") || val("s_master_deuda"));

  const CAMPOS = {
    REFI_OFERTA: {
      cuotas: { etiqueta: "Cantidad de cuotas", emerix: "Simulador_TXT_CANT_CUOTAS_text / cntPautas_TXT_CANT_CUOTAS_text", get: texto("r_o_cuotas", "(CANT CUOTAS)") },
      cuota: { etiqueta: "Valor de la cuota", emerix: "Simulador_TXT_CUOTA_text / cntPautas_TXT_CUOTA_text", get: montoSiHay("r_o_cuota", "(VALOR CUOTA)") },
      cftea: { etiqueta: "CFTEA (%)", emerix: "Simulador_txtCFT_text / cntPautas_txtCFT_text", get: texto("r_o_cftea", "(VALOR CFTEA)") },
      dia_vencimiento: { etiqueta: "Día de vencimiento", emerix: "Simulador_cbo_dia_venci / cntPautas_cbo_dia_venci", get: texto("r_o_dia", "(DIA VENC)") },
      tna: { etiqueta: "TNA (%)", emerix: "Simulador_TXT_TASA_text / cntPautas_TXT_TASA_text", get: texto("r_emerix_tna", "__") },
      ingresos: { etiqueta: "Ingresos del cliente", emerix: "Simulador_txtIngresos_text / cntPautas_txtIngresos_text", get: montoSiHay("r_emerix_ingresos", "$$") }
    },
    REFI_VENTA: {
      nombre: { etiqueta: "Nombre del cliente", emerix: "Título de la página (Simulador_tituloPagina_lblTitulo)", get: texto("r_v_nombre", "(NOMBRE CLIENTE)") },
      cuotas: { etiqueta: "Cantidad de cuotas", emerix: "Simulador_TXT_CANT_CUOTAS_text / cntPautas_TXT_CANT_CUOTAS_text", get: texto("r_v_cuotas", "(CANT CUOTAS)") },
      cuota: { etiqueta: "Valor de la cuota", emerix: "Simulador_TXT_CUOTA_text / cntPautas_TXT_CUOTA_text", get: montoSiHay("r_v_cuota", "(VALOR CUOTA)") },
      cftea: { etiqueta: "CFTEA (%)", emerix: "Simulador_txtCFT_text / cntPautas_txtCFT_text", get: texto("r_v_cftea", "(VALOR CFTEA)") },
      tna: { etiqueta: "TNA (%)", emerix: "Simulador_TXT_TASA_text / cntPautas_TXT_TASA_text", get: texto("r_emerix_tna", "__") },
      ingresos: { etiqueta: "Ingresos del cliente", emerix: "Simulador_txtIngresos_text / cntPautas_txtIngresos_text", get: montoSiHay("r_emerix_ingresos", "$$") },
      dia_vencimiento: { etiqueta: "Día de vencimiento", emerix: "Simulador_cbo_dia_venci / cntPautas_cbo_dia_venci", get: texto("r_v_dia", "(DIA VENC)") },
      caja_ahorro: { etiqueta: "Caja de ahorro de débito", emerix: "Simulador_CBO_CAJA_AHORRO", get: texto("r_v_caja", "XX") },
      monto_total: { etiqueta: "Monto total (neto a refinanciar)", emerix: "Simulador_TXT_NETO_REFINANCIAR_text / cntPautas_TXT_NETO_REFINANCIAR_text", get: monto("r_total") },
      primera_cuota: { etiqueta: "Primera cuota", emerix: "Simulador_TXT_CUOTA_text (editable)", get: monto("r_primera") },
      primer_vencimiento: { etiqueta: "Fecha del primer vencimiento", emerix: "Simulador_TXT_FECHA_1_VENCIMIENTO / cntPautas_TXT_FECHA_1_VENCIMIENTO_dateInput_text", get: () => val("r_primer_venc") || val("r_v_dia") || "(DIA VENC)" },
      ultima_cuota_mes: { etiqueta: "Mes de la última cuota", emerix: "calculado (primer vencimiento + cuotas)", get: texto("r_ult_mes", "XX") },
      ultima_cuota_anio: { etiqueta: "Año de la última cuota", emerix: "calculado (primer vencimiento + cuotas)", get: texto("r_ult_anio", "XX") },
      productos: { etiqueta: "Lista de productos a refinanciar", emerix: "grilla de productos marcados + datos manuales", get: productosRefi }
    },
    REESTRU_OFERTA: {
      cuotas: { etiqueta: "Cantidad de cuotas", emerix: "Simulador_TXT_CANT_CUOTAS_text", get: texto("s_o_cuotas", "XX") },
      cuota: { etiqueta: "Valor de la cuota", emerix: "Simulador_TXT_CUOTA_text", get: montoSiHay("s_o_cuota", "$$$") },
      tna: { etiqueta: "TNA (%)", emerix: "Simulador_TXT_TASA_text", get: texto("s_o_tna", "__") },
      cftea: { etiqueta: "CFTEA (%)", emerix: "Simulador_txtCFT_text", get: texto("s_o_cftea", "__") }
    },
    REESTRU_VENTA: {
      nombre: { etiqueta: "Nombre del cliente", emerix: "Título de la página (Simulador_tituloPagina_lblTitulo)", get: texto("s_v_nombre", "XX") },
      cuotas: { etiqueta: "Cantidad de cuotas", emerix: "Simulador_TXT_CANT_CUOTAS_text", get: texto("s_v_cuotas", "XX") },
      cuota: { etiqueta: "Valor de la cuota", emerix: "Simulador_TXT_CUOTA_text", get: montoSiHay("s_v_cuota", "$XX") },
      tna: { etiqueta: "TNA (%)", emerix: "Simulador_TXT_TASA_text", get: texto("s_v_tna", "__") },
      cftea: { etiqueta: "CFTEA (%)", emerix: "Simulador_txtCFT_text", get: texto("s_v_cftea", "__") },
      dia_vencimiento: { etiqueta: "Día de vencimiento", emerix: "calculado (día del primer vencimiento)", get: texto("s_v_dia", "XX") },
      monto_total: { etiqueta: "Monto total de la financiación", emerix: "Simulador_TXT_NETO_REFINANCIAR_text", get: monto("s_total") },
      primera_cuota: { etiqueta: "Primera cuota", emerix: "Simulador_TXT_CUOTA_text (editable)", get: monto("s_primera") },
      primer_vencimiento: { etiqueta: "Fecha del primer vencimiento", emerix: "Simulador_TXT_FECHA_1_VENCIMIENTO", get: texto("s_primer_venc", "XX") },
      caja_ahorro: { etiqueta: "Caja de ahorro de débito", emerix: "manual", get: texto("s_caja", "XX") },
      subcuenta: { etiqueta: "Subcuenta", emerix: "manual", get: texto("s_subcuenta", "XX") },
      productos: { etiqueta: "Lista de productos a reestructurar", emerix: "grilla de cuentas (deuda actualizada) + datos manuales", get: productosReestru },
      tarjetas: { etiqueta: "Condición: incluye tarjetas de crédito", emerix: "Visa o Mastercard cargadas", condicion: true, get: () => (tieneVisaReestru() || tieneMasterReestru() ? "1" : "") }
    }
  };

  // ── Textos por defecto (los mismos que generaba Speecher) ────────

  const DEFAULTS = {
    REFI_OFERTA: "Dada tu situación te puedo ofrecer un plan que puede variar entre 12 y 60 cuotas máximo. Por ejemplo, te puedo ofrecer un plan en el que abonarás una cuota de {cuota} por mes, en un plazo de {cuotas} cuotas, con un costo financiero total de {cftea}%. Si estás de acuerdo con el mismo, lo envío para que se valide internamente.\n\nAcordamos entonces el otorgamiento de un plan de refinanciación en {cuotas} meses con una cuota de {cuota} que vencerá los días {dia_vencimiento} de cada mes. ¿Estás interesado?",
    REFI_VENTA: "Para avanzar sobre la refinanciación se procederán a cerrar todos tus productos y la cuota se debitará todos los meses de tu Caja de Ahorros Nro {caja_ahorro}, la cual debe contar con saldo suficiente.\n\nBien {nombre}, entonces reconoces adeudar los siguientes productos:\n{productos}\n\nTe informo que el monto total del reconocimiento de deuda y compromiso de pago es de {monto_total}. La primera cuota es de {primera_cuota} y el plazo es de {cuotas} meses, es decir, la última cuota será pagadera en el mes de {ultima_cuota_mes} del año {ultima_cuota_anio}. El Costo Financiero total anual es de {cftea}%. Esto se empieza a abonar el próximo mes el día {primer_vencimiento}. Podes abonar mediante transferencia a tu cuenta en Banco Supervielle por Online Banking o aplicaciones digitales y por depósito en cajeros automáticos.\n\n{nombre}, ¿confirmas este compromiso de pago?\n\nPara terminar de confirmar este reconocimiento de deuda y compromiso de pago, te adjuntare en el chat los terminos y condiciones que acordamos. Adjuntar TyC\n\nTene en cuenta que esta propuesta se encuentra sujeta a aprobación del Banco. En caso de que no sea aprobada internamente, nos contactaremos con vos por telefono o mail. Te pido por favor que me confirmes tu numero de telefono y correo electronico de contacto.\n\n¿Estas de acuerdo {nombre}?\n\n¿Tenes alguna duda o consulta más en relación a esta solicitud?\n\nMuchas Gracias por tu atención {nombre}",
    REESTRU_OFERTA: "Te informo que la reestructuración implica el otorgamiento de una nueva financiación con destino a cancelar los saldos de las vigentes. Dada tu situación, te puedo ofrecer un plan que puede variar entre 12 y 60 cuotas máximo.\n\nPor ejemplo, te puedo ofrecer un plan en el que abonarás una cuota de {cuota} por mes, en un plazo de {cuotas} cuotas, con una tasa fija del {tna}% nominal anual y {cftea}% costo financiero total efectivo anual.",
    REESTRU_VENTA: "Acordamos entonces el otorgamiento de una financiación en pesos, con destino a cancelar las financiaciones mencionadas previamente en {cuotas} meses por una cuota de {cuota} que vencerá los días {dia_vencimiento} de cada mes,{#tarjetas}\n\nEn relación a los saldos de Tarjetas de Crédito es importante aclarar que el monto de la deuda a reestructurar podría no contemplar aquellos consumos que se encuentren pendientes de confirmación por parte de las procesadoras al momento de la aceptación de esta “Solicitud de Reestructuración de Deuda” y/o hayan sido realizados con posterioridad a la aceptación de dicha solicitud¨{/tarjetas}\n\n¿Estás interesado?\n\nBien {nombre}, entonces incluimos en la financiacion los siguientes productos:\n{productos}{#tarjetas}\n\nTene presente que al acceder a la reestructuración se reducirá en un 50% el límite de tus tarjetas de crédito.{/tarjetas}\n\nA modo de resumen, te informamos que el monto de la financiación a otorgarte con destino a cancelar las vigentes es de {monto_total}. Las cuotas son fijas. La primera cuota es de {primera_cuota} y el plazo es de {cuotas} meses. La Tasa de Interés Nominal Anual es del {tna}% y CFTEA %{cftea}. Esto se empieza a abonar el día {primer_vencimiento}. Recorda por favor que la cuota se debitará todos los meses de tu caja de ahorros n° {caja_ahorro} subcuenta {subcuenta}, la cual debe contar con saldo suficiente.\n\nPodes depositar fondos mediante transferencia a tu cuenta en Banco Supervielle por Online Banking o aplicaciones digitales, y por depósito en cajeros automáticos. Recorda que en caso de no haber saldo en tu cuenta y no abonar el Préstamo por otro medio habilitado, se podrán generar intereses moratorios y el Banco podrá exigirte el pago de todo lo adeudado.\n\n{nombre}, ¿confirmas este compromiso de pago?\n\nMuchas Gracias por tu atención {nombre}. En un momeno te adjunto los términos y condiciones\n\nTene en cuenta que esta propuesta se encuentra sujeta a aprobación del Banco. En caso de que no sea aprobada internamente, nos contactaremos con vos por teléfono o mail. Te pido por favor que me confirmes tu número de teléfono y correo electrónico de contacto.\n\n¿Estas de acuerdo {nombre}?{#tarjetas}\n\nEs importante que no utilices tu/s tarjeta/s de credito en los proximos 6 dias hábiles, ya que es probable que los consumos en cuotas que realices, ingresen en una sola cuota.{/tarjetas}"
  };

  const NOMBRES = {
    REFI_OFERTA: "Refinanciación · Ofrecimiento",
    REFI_VENTA: "Refinanciación · Venta",
    REESTRU_OFERTA: "Reestructuración · Ofrecimiento",
    REESTRU_VENTA: "Reestructuración · Venta"
  };

  // ── Render ───────────────────────────────────────────────────────

  const SECTION_RE = /\{#([a-z0-9_]+)\}([\s\S]*?)\{\/\1\}/gi;
  const MARK_RE = /\{([a-z0-9_]+)\}/gi;

  // Marcadores usados por un texto que no existen en el catálogo de ese speech.
  function unknownMarkers(codigo, text) {
    const campos = CAMPOS[codigo] || {};
    const found = new Set();
    for (const m of String(text).matchAll(/\{[#/]?([a-z0-9_]+)\}/gi)) {
      const name = m[1].toLowerCase();
      if (!campos[name]) found.add(name);
    }
    return [...found];
  }

  function render(codigo, text) {
    const campos = CAMPOS[codigo] || {};
    const faltan = new Set();
    const get = (name) => {
      const campo = campos[name.toLowerCase()];
      if (!campo) { faltan.add(name); return null; }
      return String(campo.get() ?? "");
    };
    let out = String(text).replace(SECTION_RE, (_all, name, inner) => {
      const value = get(name);
      return value ? inner : "";
    });
    out = out.replace(MARK_RE, (_all, name) => {
      const value = get(name);
      return value === null ? `[FALTA: ${name}]` : value;
    });
    return { text: out, faltan: [...faltan] };
  }

  // ── Textos de Power Apps (caché local) ───────────────────────────

  let remote = { at: 0, items: {} };

  function sanitizeItems(items) {
    const clean = {};
    for (const [codigo, text] of Object.entries(items || {})) {
      const key = String(codigo || "").trim().toUpperCase();
      if (!DEFAULTS[key] || typeof text !== "string") continue;
      const t = text.replace(/\r\n/g, "\n").trim();
      if (t && t.length <= MAX_TEXT) clean[key] = t;
    }
    return clean;
  }

  async function loadCache() {
    try {
      const { [CACHE_KEY]: cached } = await chrome.storage.local.get(CACHE_KEY);
      if (cached?.items) remote = { at: cached.at || 0, items: sanitizeItems(cached.items) };
    } catch (_e) { /* sin caché */ }
  }

  function sendToTab(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message, noReceiver: true });
        resolve(response || { ok: false, error: "Sin respuesta del CRM." });
      });
    });
  }

  // Pide los textos a una pestaña de Dynamics (usa la sesión del asesor).
  async function refresh() {
    try {
      const tabs = await chrome.tabs.query({ url: "https://supervielle.crm.dynamics.com/*" });
      tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
      for (const tab of tabs) {
        const res = await sendToTab(tab.id, { type: "BAP_CRM_GET_SPEECHES" });
        if (res?.noReceiver) continue;
        if (!res?.ok) {
          console.info(`${LOG} no se pudieron leer los textos de Power Apps: ${res?.error || "error"}. Se usan los guardados o los por defecto.`);
          return false;
        }
        const items = sanitizeItems(Object.fromEntries((res.items || []).map((i) => [i.codigo, i.texto])));
        for (const [codigo, text] of Object.entries(items)) {
          const unknown = unknownMarkers(codigo, text);
          if (unknown.length) console.warn(`${LOG} ${codigo} usa marcadores que no están en el catálogo: ${unknown.join(", ")}`);
        }
        remote = { at: Date.now(), items };
        await chrome.storage.local.set({ [CACHE_KEY]: remote });
        console.info(`${LOG} ${Object.keys(items).length} textos de Power Apps actualizados.`);
        return true;
      }
    } catch (err) {
      console.info(`${LOG} no se pudieron actualizar los textos`, err);
    }
    return false;
  }

  // Genera el speech: texto de Power Apps si hay, si no el por defecto.
  function generate(codigo) {
    const fromRemote = Boolean(remote.items[codigo]);
    const plantilla = remote.items[codigo] || DEFAULTS[codigo];
    const { text, faltan } = render(codigo, plantilla);
    if (faltan.length) console.warn(`${LOG} ${codigo}: marcadores sin dato en el catálogo: ${faltan.join(", ")}`);
    return { text, faltan, origen: fromRemote ? "powerapps" : "defecto" };
  }

  // Sufijo para el mensaje de estado del botón Generar.
  function statusNote(result) {
    const parts = [];
    if (result.origen === "powerapps") parts.push("texto de Power Apps");
    if (result.faltan.length) parts.push(`revisá: ${result.faltan.map((f) => `[FALTA: ${f}]`).join(", ")}`);
    return parts.length ? ` (${parts.join(" · ")})` : "";
  }

  // Lista de marcadores, para documentar o mostrar a los supervisores.
  function catalog() {
    return Object.fromEntries(Object.entries(CAMPOS).map(([codigo, campos]) => [codigo, {
      nombre: NOMBRES[codigo],
      campos: Object.entries(campos).map(([marcador, c]) => ({ marcador, etiqueta: c.etiqueta, origen: c.emerix, condicion: Boolean(c.condicion) }))
    }]));
  }

  window.SpeecherSpeeches = { generate, render, statusNote, refresh, catalog, unknownMarkers, DEFAULTS, NOMBRES };

  if (typeof chrome !== "undefined" && chrome.storage) {
    loadCache().then(refresh);
    setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", () => { if (Date.now() - remote.at > 60 * 1000) refresh(); });
  }
})();
