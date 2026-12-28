/*
 * Speecher · Crea la tabla "Speech" en Dataverse y carga los 4 textos actuales.
 *
 * Para quien tenga permisos de personalización (System Customizer o System Administrator):
 *   1. Abrir https://supervielle.crm.dynamics.com en Chrome o Edge (cualquier pantalla del CRM).
 *   2. F12 → pestaña "Console". Si el navegador lo pide, escribir "allow pasting" y Enter.
 *   3. Cambiar SOLUCION abajo por el nombre único de la solución donde va la tabla
 *      (Soluciones → columna "Nombre"), pegar todo el script y apretar Enter.
 *
 * Usa la Web API con la sesión de quien lo ejecuta. Se puede correr más de una vez:
 * lo que ya existe no se vuelve a crear. Al final queda publicado.
 */
(async () => {
  const SOLUCION = "Speecher"; // ← nombre único de la solución
  const API = "/api/data/v9.2/";

  const TEXTOS = [
    {
      "codigo": "REFI_OFERTA",
      "nombre": "Refinanciación · Ofrecimiento",
      "categoria": "Refinanciación",
      "texto": "Dada tu situación te puedo ofrecer un plan que puede variar entre 12 y 60 cuotas máximo. Por ejemplo, te puedo ofrecer un plan en el que abonarás una cuota de {cuota} por mes, en un plazo de {cuotas} cuotas, con un costo financiero total de {cftea}%. Si estás de acuerdo con el mismo, lo envío para que se valide internamente.\n\nAcordamos entonces el otorgamiento de un plan de refinanciación en {cuotas} meses con una cuota de {cuota} que vencerá los días {dia_vencimiento} de cada mes. ¿Estás interesado?"
    },
    {
      "codigo": "REFI_VENTA",
      "nombre": "Refinanciación · Venta",
      "categoria": "Refinanciación",
      "texto": "Para avanzar sobre la refinanciación se procederán a cerrar todos tus productos y la cuota se debitará todos los meses de tu Caja de Ahorros Nro {caja_ahorro}, la cual debe contar con saldo suficiente.\n\nBien {nombre}, entonces reconoces adeudar los siguientes productos:\n{productos}\n\nTe informo que el monto total del reconocimiento de deuda y compromiso de pago es de {monto_total}. La primera cuota es de {primera_cuota} y el plazo es de {cuotas} meses, es decir, la última cuota será pagadera en el mes de {ultima_cuota_mes} del año {ultima_cuota_anio}. El Costo Financiero total anual es de {cftea}%. Esto se empieza a abonar el próximo mes el día {primer_vencimiento}. Podes abonar mediante transferencia a tu cuenta en Banco Supervielle por Online Banking o aplicaciones digitales y por depósito en cajeros automáticos.\n\n{nombre}, ¿confirmas este compromiso de pago?\n\nPara terminar de confirmar este reconocimiento de deuda y compromiso de pago, te adjuntare en el chat los terminos y condiciones que acordamos. Adjuntar TyC\n\nTene en cuenta que esta propuesta se encuentra sujeta a aprobación del Banco. En caso de que no sea aprobada internamente, nos contactaremos con vos por telefono o mail. Te pido por favor que me confirmes tu numero de telefono y correo electronico de contacto.\n\n¿Estas de acuerdo {nombre}?\n\n¿Tenes alguna duda o consulta más en relación a esta solicitud?\n\nMuchas Gracias por tu atención {nombre}"
    },
    {
      "codigo": "REESTRU_OFERTA",
      "nombre": "Reestructuración · Ofrecimiento",
      "categoria": "Reestructuración",
      "texto": "Te informo que la reestructuración implica el otorgamiento de una nueva financiación con destino a cancelar los saldos de las vigentes. Dada tu situación, te puedo ofrecer un plan que puede variar entre 12 y 60 cuotas máximo.\n\nPor ejemplo, te puedo ofrecer un plan en el que abonarás una cuota de {cuota} por mes, en un plazo de {cuotas} cuotas, con una tasa fija del {tna}% nominal anual y {cftea}% costo financiero total efectivo anual."
    },
    {
      "codigo": "REESTRU_VENTA",
      "nombre": "Reestructuración · Venta",
      "categoria": "Reestructuración",
      "texto": "Acordamos entonces el otorgamiento de una financiación en pesos, con destino a cancelar las financiaciones mencionadas previamente en {cuotas} meses por una cuota de {cuota} que vencerá los días {dia_vencimiento} de cada mes,{#tarjetas}\n\nEn relación a los saldos de Tarjetas de Crédito es importante aclarar que el monto de la deuda a reestructurar podría no contemplar aquellos consumos que se encuentren pendientes de confirmación por parte de las procesadoras al momento de la aceptación de esta “Solicitud de Reestructuración de Deuda” y/o hayan sido realizados con posterioridad a la aceptación de dicha solicitud¨{/tarjetas}\n\n¿Estás interesado?\n\nBien {nombre}, entonces incluimos en la financiacion los siguientes productos:\n{productos}{#tarjetas}\n\nTene presente que al acceder a la reestructuración se reducirá en un 50% el límite de tus tarjetas de crédito.{/tarjetas}\n\nA modo de resumen, te informamos que el monto de la financiación a otorgarte con destino a cancelar las vigentes es de {monto_total}. Las cuotas son fijas. La primera cuota es de {primera_cuota} y el plazo es de {cuotas} meses. La Tasa de Interés Nominal Anual es del {tna}% y CFTEA %{cftea}. Esto se empieza a abonar el día {primer_vencimiento}. Recorda por favor que la cuota se debitará todos los meses de tu caja de ahorros n° {caja_ahorro} subcuenta {subcuenta}, la cual debe contar con saldo suficiente.\n\nPodes depositar fondos mediante transferencia a tu cuenta en Banco Supervielle por Online Banking o aplicaciones digitales, y por depósito en cajeros automáticos. Recorda que en caso de no haber saldo en tu cuenta y no abonar el Préstamo por otro medio habilitado, se podrán generar intereses moratorios y el Banco podrá exigirte el pago de todo lo adeudado.\n\n{nombre}, ¿confirmas este compromiso de pago?\n\nMuchas Gracias por tu atención {nombre}. En un momeno te adjunto los términos y condiciones\n\nTene en cuenta que esta propuesta se encuentra sujeta a aprobación del Banco. En caso de que no sea aprobada internamente, nos contactaremos con vos por teléfono o mail. Te pido por favor que me confirmes tu número de teléfono y correo electrónico de contacto.\n\n¿Estas de acuerdo {nombre}?{#tarjetas}\n\nEs importante que no utilices tu/s tarjeta/s de credito en los proximos 6 dias hábiles, ya que es probable que los consumos en cuotas que realices, ingresen en una sola cuota.{/tarjetas}"
    }
  ];

  const log = (...a) => console.log("%c[Speecher]", "color:#8b1e2d;font-weight:bold", ...a);
  async function api(path, { method = "GET", body, solution = false } = {}) {
    const headers = { Accept: "application/json", "Content-Type": "application/json; charset=utf-8", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };
    if (solution) headers["MSCRM.SolutionUniqueName"] = SOLUCION;
    const res = await fetch(API + path, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 404 && method === "GET") return null;
    if (!res.ok) {
      let msg = res.statusText;
      try { msg = (await res.json())?.error?.message || msg; } catch (_e) {}
      throw new Error(`${method} ${path.split("?")[0]} → HTTP ${res.status}: ${msg}`);
    }
    return res.status === 204 ? null : res.json();
  }

  // Solución y prefijo de su editor.
  const sol = (await api(`solutions?$select=uniquename&$filter=uniquename eq '${SOLUCION}'&$expand=publisherid($select=customizationprefix)`))?.value?.[0];
  if (!sol) throw new Error(`No existe la solución "${SOLUCION}". Creala en make.powerapps.com o cambiá SOLUCION.`);
  const px = sol.publisherid.customizationprefix;
  const lang = (await api("organizations?$select=languagecode")).value[0].languagecode;
  log(`Solución ${SOLUCION} · prefijo ${px}_ · idioma ${lang}`);

  const label = (text) => ({ "@odata.type": "Microsoft.Dynamics.CRM.Label", LocalizedLabels: [{ "@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", Label: text, LanguageCode: lang }] });
  const req = (level) => ({ Value: level, CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" });
  const entity = `${px}_speech`;

  // 1. Tabla (con su columna principal "Nombre").
  if (await api(`EntityDefinitions(LogicalName='${entity}')?$select=LogicalName`)) {
    log(`La tabla ${entity} ya existe.`);
  } else {
    log(`Creando la tabla ${entity}…`);
    await api("EntityDefinitions", {
      method: "POST", solution: true, body: {
        "@odata.type": "Microsoft.Dynamics.CRM.EntityMetadata",
        SchemaName: `${px}_Speech`,
        DisplayName: label("Speech"),
        DisplayCollectionName: label("Speeches"),
        Description: label("Textos de los speeches de Speecher, con marcadores como {cuota}."),
        OwnershipType: "OrganizationOwned",
        HasActivities: false,
        HasNotes: false,
        IsActivity: false,
        Attributes: [{
          "@odata.type": "Microsoft.Dynamics.CRM.StringAttributeMetadata",
          AttributeType: "String", AttributeTypeName: { Value: "StringType" },
          SchemaName: `${px}_Name`, IsPrimaryName: true, MaxLength: 200, FormatName: { Value: "Text" },
          DisplayName: label("Nombre"), Description: label("Nombre del speech"), RequiredLevel: req("ApplicationRequired")
        }]
      }
    });
  }

  // 2. Columnas.
  const columnas = [
    {
      "@odata.type": "Microsoft.Dynamics.CRM.StringAttributeMetadata", AttributeType: "String", AttributeTypeName: { Value: "StringType" }, SchemaName: `${px}_Codigo`, MaxLength: 50, FormatName: { Value: "Text" },
      DisplayName: label("Código"), Description: label("REFI_OFERTA, REFI_VENTA, REESTRU_OFERTA o REESTRU_VENTA"), RequiredLevel: req("ApplicationRequired")
    },
    {
      "@odata.type": "Microsoft.Dynamics.CRM.StringAttributeMetadata", AttributeType: "String", AttributeTypeName: { Value: "StringType" }, SchemaName: `${px}_Categoria`, MaxLength: 100, FormatName: { Value: "Text" },
      DisplayName: label("Categoría"), Description: label("Refinanciación o Reestructuración"), RequiredLevel: req("None")
    },
    {
      "@odata.type": "Microsoft.Dynamics.CRM.MemoAttributeMetadata", AttributeType: "Memo", AttributeTypeName: { Value: "MemoType" }, SchemaName: `${px}_Texto`, MaxLength: 20000, Format: "TextArea",
      DisplayName: label("Texto"), Description: label("Texto con marcadores: {nombre}, {cuota}, {cuotas}, {productos}… Ver docs/powerapps/README.md de Speecher."), RequiredLevel: req("ApplicationRequired")
    },
    {
      "@odata.type": "Microsoft.Dynamics.CRM.BooleanAttributeMetadata", AttributeType: "Boolean", AttributeTypeName: { Value: "BooleanType" }, SchemaName: `${px}_Activo`, DefaultValue: true,
      DisplayName: label("Activo"), Description: label("Speecher sólo usa los textos activos"), RequiredLevel: req("None"),
      OptionSet: {
        "@odata.type": "Microsoft.Dynamics.CRM.BooleanOptionSetMetadata", OptionSetType: "Boolean",
        TrueOption: { Value: 1, Label: label("Sí") }, FalseOption: { Value: 0, Label: label("No") }
      }
    }
  ];
  for (const col of columnas) {
    const logical = col.SchemaName.toLowerCase();
    if (await api(`EntityDefinitions(LogicalName='${entity}')/Attributes(LogicalName='${logical}')?$select=LogicalName`)) {
      log(`La columna ${logical} ya existe.`);
      continue;
    }
    log(`Creando la columna ${logical}…`);
    await api(`EntityDefinitions(LogicalName='${entity}')/Attributes`, { method: "POST", solution: true, body: col });
  }

  // 3. Publicar.
  log("Publicando…");
  await api("PublishXml", { method: "POST", body: { ParameterXml: `<importexportxml><entities><entity>${entity}</entity></entities></importexportxml>` } });

  // 4. Textos actuales (sólo los códigos que todavía no estén cargados).
  const set = (await api(`EntityDefinitions(LogicalName='${entity}')?$select=EntitySetName`)).EntitySetName;
  const existentes = new Set(((await api(`${set}?$select=${px}_codigo`))?.value || []).map((r) => String(r[`${px}_codigo`] || "").toUpperCase()));
  for (const t of TEXTOS) {
    if (existentes.has(t.codigo)) { log(`El texto ${t.codigo} ya está cargado.`); continue; }
    await api(set, { method: "POST", body: { [`${px}_name`]: t.nombre, [`${px}_codigo`]: t.codigo, [`${px}_categoria`]: t.categoria, [`${px}_texto`]: t.texto, [`${px}_activo`]: true } });
    log(`Texto ${t.codigo} cargado.`);
  }

  log("Listo. Falta: crear la app basada en modelo sobre la tabla y dar permisos (supervisores: crear/leer/escribir; asesores: leer).");
  if (px !== "spv") {
    log(`OJO: el prefijo es "${px}" y Speecher espera "spv". Avisá este prefijo para ajustarlo en Speecher.`);
  }
})().catch((err) => console.error("[Speecher] Error:", err.message || err));
