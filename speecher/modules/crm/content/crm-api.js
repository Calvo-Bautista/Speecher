// Speecher · Cliente de la Web API de Dataverse (Dynamics 365).
//
// Corre como content script en supervielle.crm.dynamics.com, así que las
// llamadas a /api/data usan la sesión del usuario (cookies same-origin): no
// hace falta token ni app registrada en Azure.
//
// Mensajes que atiende:
//   BAP_CRM_GET_CONTEXT   → cliente (contact/account) abierto en esta pestaña.
//   BAP_CRM_CONFIRM_PLAN  → crea oportunidad + interacción (speech en notas internas).
//                           Con dryRun:true sólo arma y valida los payloads.
//   BAP_CRM_FIND_CUSTOMER → busca el cliente (Cuenta) por número de documento (popup).
//   BAP_CRM_CREATE_INTERACTION → crea la interacción del popup sobre el
//                           cliente de ese documento.
//
// Los nombres de entidades/campos se descubren por metadatos. Si algo no se
// detecta bien, se puede forzar desde chrome.storage.local → speecherCrmMapping:
//   {
//     interactionEntity: 'spv_interaction',
//     internalNotesAttribute: 'spv_internalnotes',
//     customerDocumentEntity: 'account',                  // dónde está el documento del cliente
//     customerDocumentAttribute: 'spv_identificationnumber',
//     customerDocumentTypeAttribute: 'spv_identificationtype', // DNI/LE/LC (si no se detecta solo)
//     interactionExtraFields: { spv_algo: 'Valor' },
//     opportunityExtraFields: { spv_tipo: 'Refinanciación' }
//   }
(() => {
	if (globalThis.__speecherCrmApiLoaded) return;
	globalThis.__speecherCrmApiLoaded = true;

	const API_BASE = '/api/data/v9.2/';
	const MAPPING_KEY = 'speecherCrmMapping';

	const DEFAULTS = {
		interactionEntityCandidates: ['spv_interaction', 'spv_interaccion', 'spv_customerinteraction'],
		interactionDisplayName: /interacci/i,
		internalNotesDisplayName: /nota.*intern|intern.*nota|observaciones? internas?/i,
		interactionFields: {
			customer: 'spv_customerid',
			origen: 'spv_originid',
			producto: 'spv_productid',
			motivo: 'spv_reasonid',
			plataforma: 'spv_platform',
			descripcion: 'spv_description',
			exposicion: 'description',
		},
		opportunityProductAttributes: ['spv_productid', 'spv_product'],
		opportunitySegmentAttribute: 'spv_segmentid',
		opportunityCloseDays: 7,
		// Campos que el servidor completa solo aunque figuren como requeridos.
		autoFilledAttributes: new Set([
			'ownerid', 'owninguser', 'owningteam', 'owningbusinessunit', 'statecode', 'statuscode',
			'transactioncurrencyid', 'exchangerate', 'createdon', 'createdby', 'modifiedon', 'modifiedby',
		]),
	};

	// ── HTTP ──────────────────────────────────────────────────────────

	async function api(path, { method = 'GET', body, headers = {} } = {}) {
		const res = await fetch(API_BASE + path, {
			method,
			credentials: 'same-origin',
			headers: {
				Accept: 'application/json',
				'OData-MaxVersion': '4.0',
				'OData-Version': '4.0',
				'Content-Type': 'application/json; charset=utf-8',
				Prefer: 'odata.include-annotations="*"',
				...headers,
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});

		if (!res.ok) {
			let detail = '';
			try {
				const json = await res.json();
				detail = json?.error?.message || '';
			} catch (_e) { /* sin cuerpo JSON */ }
			const err = new Error(`HTTP ${res.status} en ${method} ${path.split('?')[0]}: ${detail || res.statusText}`);
			err.status = res.status;
			throw err;
		}

		if (res.status === 204) {
			const entityUrl = res.headers.get('OData-EntityId') || '';
			const id = entityUrl.match(/\(([0-9a-f-]{36})\)\s*$/i)?.[1] || null;
			return { id, entityUrl };
		}
		return res.json();
	}

	const q = (value) => String(value).replace(/'/g, "''");

	function normalize(text) {
		return String(text || '')
			.normalize('NFD')
			.replace(/[̀-ͯ]/g, '')
			.toLowerCase()
			.replace(/\s+/g, ' ')
			.trim();
	}

	const label = (lbl) => lbl?.UserLocalizedLabel?.Label || lbl?.LocalizedLabels?.[0]?.Label || '';

	// ── Metadatos (cacheados por pestaña) ─────────────────────────────

	const metaCache = new Map();

	function entityMeta(logicalName) {
		if (metaCache.has(logicalName)) return metaCache.get(logicalName);
		const promise = (async () => {
			const base = `EntityDefinitions(LogicalName='${q(logicalName)}')`;
			const [entity, attrs, rels] = await Promise.all([
				api(`${base}?$select=LogicalName,EntitySetName,PrimaryIdAttribute,PrimaryNameAttribute,IsActivity,HasNotes,DisplayName`),
				api(`${base}/Attributes?$select=LogicalName,AttributeType,DisplayName,IsValidForCreate,RequiredLevel,AttributeOf`),
				api(`${base}/ManyToOneRelationships?$select=ReferencingAttribute,ReferencedEntity,ReferencingEntityNavigationPropertyName`),
			]);
			const attributes = new Map();
			for (const a of attrs.value || []) {
				if (a.AttributeOf) continue; // columnas virtuales (name, yominame…)
				attributes.set(a.LogicalName, {
					logicalName: a.LogicalName,
					type: a.AttributeType,
					displayName: label(a.DisplayName),
					validForCreate: a.IsValidForCreate !== false,
					required: a.RequiredLevel?.Value || 'None',
				});
			}
			const lookups = new Map(); // attr → [{ entity, nav }]
			for (const r of rels.value || []) {
				if (!lookups.has(r.ReferencingAttribute)) lookups.set(r.ReferencingAttribute, []);
				lookups.get(r.ReferencingAttribute).push({
					entity: r.ReferencedEntity,
					nav: r.ReferencingEntityNavigationPropertyName,
				});
			}
			return {
				logicalName: entity.LogicalName,
				entitySetName: entity.EntitySetName,
				primaryId: entity.PrimaryIdAttribute,
				primaryName: entity.PrimaryNameAttribute,
				isActivity: entity.IsActivity,
				hasNotes: entity.HasNotes,
				displayName: label(entity.DisplayName),
				attributes,
				lookups,
			};
		})();
		promise.catch(() => metaCache.delete(logicalName));
		metaCache.set(logicalName, promise);
		return promise;
	}

	async function picklistOptions(entity, attribute, type) {
		const cast = type === 'Status' ? 'StatusAttributeMetadata'
			: type === 'State' ? 'StateAttributeMetadata'
			: 'PicklistAttributeMetadata';
		const json = await api(
			`EntityDefinitions(LogicalName='${q(entity)}')/Attributes(LogicalName='${q(attribute)}')/Microsoft.Dynamics.CRM.${cast}?$select=LogicalName&$expand=OptionSet($select=Options),GlobalOptionSet($select=Options)`,
		);
		const options = json.OptionSet?.Options || json.GlobalOptionSet?.Options || [];
		return options.map((o) => ({ value: o.Value, label: label(o.Label) }));
	}

	async function memoMaxLength(entity, attribute) {
		try {
			const json = await api(
				`EntityDefinitions(LogicalName='${q(entity)}')/Attributes(LogicalName='${q(attribute)}')/Microsoft.Dynamics.CRM.MemoAttributeMetadata?$select=MaxLength`,
			);
			return json.MaxLength || null;
		} catch (_e) {
			try {
				const json = await api(
					`EntityDefinitions(LogicalName='${q(entity)}')/Attributes(LogicalName='${q(attribute)}')/Microsoft.Dynamics.CRM.StringAttributeMetadata?$select=MaxLength`,
				);
				return json.MaxLength || null;
			} catch (_e2) {
				return null;
			}
		}
	}

	async function dateBehavior(entity, attribute) {
		try {
			const json = await api(
				`EntityDefinitions(LogicalName='${q(entity)}')/Attributes(LogicalName='${q(attribute)}')/Microsoft.Dynamics.CRM.DateTimeAttributeMetadata?$select=Format,DateTimeBehavior`,
			);
			return { dateOnly: json.DateTimeBehavior?.Value === 'DateOnly' || json.Format === 'DateOnly' };
		} catch (_e) {
			return { dateOnly: false };
		}
	}

	async function getMapping() {
		try {
			const data = await chrome.storage.local.get(MAPPING_KEY);
			return data?.[MAPPING_KEY] || {};
		} catch (_e) {
			return {};
		}
	}

	async function findInteractionEntity(mapping) {
		const looksLikeInteraction = (meta) =>
			meta.attributes.has(DEFAULTS.interactionFields.origen) &&
			meta.attributes.has(DEFAULTS.interactionFields.motivo);

		const candidates = mapping.interactionEntity
			? [mapping.interactionEntity]
			: DEFAULTS.interactionEntityCandidates;

		for (const name of candidates) {
			try {
				const meta = await entityMeta(name);
				if (mapping.interactionEntity || looksLikeInteraction(meta)) return meta;
			} catch (_e) { /* no existe, probamos el siguiente */ }
		}

		const list = await api('EntityDefinitions?$select=LogicalName,DisplayName&$filter=IsCustomEntity eq true');
		const byName = (list.value || []).filter((e) =>
			DEFAULTS.interactionDisplayName.test(normalize(label(e.DisplayName))) ||
			/interac/.test(e.LogicalName),
		);
		for (const e of byName) {
			try {
				const meta = await entityMeta(e.LogicalName);
				if (looksLikeInteraction(meta)) return meta;
			} catch (_e) { /* seguimos */ }
		}
		throw new Error('No se encontró la entidad de Interacción. Definí speecherCrmMapping.interactionEntity.');
	}

	function findInternalNotesAttribute(meta, mapping) {
		if (mapping.internalNotesAttribute) {
			return meta.attributes.get(mapping.internalNotesAttribute) || null;
		}
		const textual = [...meta.attributes.values()].filter(
			(a) => (a.type === 'Memo' || a.type === 'String') && a.validForCreate,
		);
		return (
			textual.find((a) => DEFAULTS.internalNotesDisplayName.test(normalize(a.displayName))) ||
			textual.find((a) => /internal.?note|notas?.?intern/i.test(a.logicalName)) ||
			null
		);
	}

	// ── Resolución de valores ─────────────────────────────────────────

	// Atributo lookup de `meta` que apunta a `targetEntity` (p.ej. el producto de una descripción).
	function lookupTo(meta, targetEntity) {
		for (const [attr, targets] of meta.lookups) {
			if (targets.some((t) => t.entity === targetEntity)) return attr;
		}
		return null;
	}

	/*
	 * Busca un registro por nombre. Con productId, si la entidad tiene un lookup
	 * a spv_product (descripción, plataforma por producto, etc.) filtra primero
	 * por ese producto y, si no hay coincidencia, busca sin filtrar.
	 */
	async function findRecordByName(entity, name, { productId = null } = {}) {
		const meta = await entityMeta(entity);
		const productAttr = productId ? lookupTo(meta, 'spv_product') : null;
		if (productAttr) {
			try {
				return await queryByName(meta, entity, name, `_${productAttr}_value eq ${productId}`);
			} catch (_e) { /* reintenta sin filtro de producto */ }
		}
		return queryByName(meta, entity, name, '');
	}

	async function queryByName(meta, entity, name, extraFilter) {
		const filters = [];
		if (meta.attributes.has('statecode')) filters.push('statecode eq 0');
		if (extraFilter) filters.push(extraFilter);
		const filter = filters.length ? `&$filter=${encodeURIComponent(filters.join(' and '))}` : '';
		const json = await api(
			`${meta.entitySetName}?$select=${meta.primaryId},${meta.primaryName}${filter}&$top=500`,
		);
		const wanted = normalize(name);
		const rows = (json.value || []).map((r) => ({
			id: r[meta.primaryId],
			name: r[meta.primaryName] || '',
			norm: normalize(r[meta.primaryName]),
		}));
		const pick =
			rows.find((r) => r.norm === wanted) ||
			rows.filter((r) => r.norm.startsWith(wanted)).sort((a, b) => a.norm.length - b.norm.length)[0] ||
			rows.filter((r) => r.norm.includes(wanted) || wanted.includes(r.norm)).sort((a, b) => a.norm.length - b.norm.length)[0];
		if (!pick) {
			throw new Error(`No se encontró "${name}" en ${meta.displayName || entity}.`);
		}
		return { id: pick.id, name: pick.name, entity };
	}

	/*
	 * Asigna un valor a un atributo del payload según su tipo:
	 *  - Lookup/Customer/Owner: value = { entity, id } | "Nombre a buscar"
	 *  - Picklist/State/Status: value = número | "Etiqueta"
	 *  - resto: tal cual
	 * Devuelve una descripción legible de lo que se cargó.
	 */
	async function setField(payload, meta, attribute, value, options = {}) {
		const attr = meta.attributes.get(attribute);
		if (!attr) throw new Error(`El campo ${attribute} no existe en ${meta.logicalName}.`);
		if (value === undefined || value === null || value === '') return null;

		if (['Lookup', 'Customer', 'Owner'].includes(attr.type)) {
			const targets = meta.lookups.get(attribute) || [];
			let ref = value;
			if (typeof value === 'string') {
				if (targets.length !== 1) {
					throw new Error(`${attribute} apunta a varias entidades; pasá { entity, id }.`);
				}
				ref = await findRecordByName(targets[0].entity, value, { productId: options.productId || null });
			}
			const target = targets.find((t) => t.entity === ref.entity);
			if (!target) {
				throw new Error(`${attribute} no admite registros de ${ref.entity}.`);
			}
			const targetMeta = await entityMeta(target.entity);
			payload[`${target.nav}@odata.bind`] = `/${targetMeta.entitySetName}(${ref.id})`;
			return ref.name || ref.id;
		}

		if (['Picklist', 'State', 'Status'].includes(attr.type)) {
			if (typeof value === 'number') {
				payload[attribute] = value;
				return String(value);
			}
			const opts = await picklistOptions(meta.logicalName, attribute, attr.type);
			const wanted = normalize(value);
			const opt =
				opts.find((o) => normalize(o.label) === wanted) ||
				opts.find((o) => normalize(o.label).includes(wanted));
			if (!opt) throw new Error(`"${value}" no es una opción válida de ${attr.displayName || attribute}.`);
			payload[attribute] = opt.value;
			return opt.label;
		}

		if (['Money', 'Decimal', 'Double', 'Integer', 'BigInt'].includes(attr.type)) {
			const n = Number(value);
			if (!Number.isFinite(n)) throw new Error(`Valor numérico inválido para ${attribute}.`);
			payload[attribute] = attr.type === 'Integer' || attr.type === 'BigInt' ? Math.round(n) : n;
			return String(payload[attribute]);
		}

		if (attr.type === 'DateTime') {
			const date = value instanceof Date ? value : new Date(value);
			const behavior = await dateBehavior(meta.logicalName, attribute);
			const pad = (n) => String(n).padStart(2, '0');
			const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
			// DateOnly exige "YYYY-MM-DD"; UserLocal se manda al mediodía local para que no cambie de día.
			payload[attribute] = behavior.dateOnly
				? ymd
				: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).toISOString();
			return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
		}

		if (attr.type === 'Boolean') {
			payload[attribute] = Boolean(value);
			return String(payload[attribute]);
		}

		payload[attribute] = value;
		return typeof value === 'string' && value.length > 60 ? `${value.slice(0, 57)}…` : String(value);
	}

	function missingRequired(meta, payload) {
		const bound = new Set(
			Object.keys(payload)
				.filter((k) => k.endsWith('@odata.bind'))
				.map((k) => k.replace('@odata.bind', '')),
		);
		const navToAttr = new Map();
		for (const [attr, targets] of meta.lookups) {
			for (const t of targets) navToAttr.set(t.nav, attr);
		}
		const boundAttrs = new Set([...bound].map((nav) => navToAttr.get(nav) || nav));

		return [...meta.attributes.values()]
			.filter((a) =>
				(a.required === 'ApplicationRequired' || a.required === 'SystemRequired') &&
				a.validForCreate &&
				a.logicalName !== meta.primaryId &&
				!DEFAULTS.autoFilledAttributes.has(a.logicalName) &&
				!(a.logicalName in payload) &&
				!boundAttrs.has(a.logicalName),
			)
			.map((a) => `${a.displayName || a.logicalName} (${a.logicalName})`);
	}

	// ── Contexto de la pestaña ────────────────────────────────────────

	function currentRecordFromUrl() {
		try {
			const url = new URL(location.href);
			const etn = url.searchParams.get('etn');
			const id = (url.searchParams.get('id') || '').replace(/[{}]/g, '');
			if (url.searchParams.get('pagetype') === 'entityrecord' && etn && /^[0-9a-f-]{36}$/i.test(id)) {
				return { entity: etn, id };
			}
		} catch (_e) { /* URL rara */ }
		return null;
	}

	const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	function cleanRef(ref) {
		if (!ref?.entity || !ref?.id) return null;
		const id = String(ref.id).replace(/[{}]/g, '').toLowerCase();
		return GUID_RE.test(id) ? { entity: String(ref.entity).toLowerCase(), id } : null;
	}

	// Links visibles a contactos/cuentas en la página (lookups del formulario abierto).
	function customerRefsFromDom() {
		const refs = [];
		for (const a of document.querySelectorAll('a[href*="etn=contact"], a[href*="etn=account"]')) {
			if (a.offsetParent === null) continue;
			try {
				const url = new URL(a.getAttribute('href'), location.href);
				const ref = cleanRef({ entity: url.searchParams.get('etn'), id: url.searchParams.get('id') });
				if (ref) refs.push(ref);
			} catch (_e) { /* href raro */ }
		}
		return refs;
	}

	// Si el registro abierto no es el cliente (p.ej. una interacción u oportunidad), toma su cliente.
	async function customerFromRecord(ref) {
		const meta = await entityMeta(ref.entity);
		const preferred = ['spv_customerid', 'customerid', 'parentcontactid', 'parentaccountid'];
		const attrs = [...meta.lookups.entries()]
			.filter(([, targets]) => targets.some((t) => t.entity === 'contact' || t.entity === 'account'))
			.map(([attr]) => attr)
			.sort((a, b) => {
				const ia = preferred.indexOf(a), ib = preferred.indexOf(b);
				return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
			})
			.filter((a) => preferred.includes(a));
		if (!attrs.length) return null;
		const row = await api(`${meta.entitySetName}(${ref.id})?$select=${attrs.map((a) => `_${a}_value`).join(',')}`);
		for (const attr of attrs) {
			const id = row[`_${attr}_value`];
			const entity = row[`_${attr}_value@Microsoft.Dynamics.CRM.lookuplogicalname`];
			if (id && (entity === 'contact' || entity === 'account')) return { entity, id };
		}
		return null;
	}

	async function loadCustomer(record) {
		const meta = await entityMeta(record.entity);
		const segmentAttr = lookupTo(meta, 'spv_segment');
		const select = [meta.primaryName, segmentAttr ? `_${segmentAttr}_value` : ''].filter(Boolean).join(',');
		const row = await api(`${meta.entitySetName}(${record.id})?$select=${select}`);
		const segId = segmentAttr ? row[`_${segmentAttr}_value`] : null;
		return {
			...record,
			name: row[meta.primaryName] || '',
			segment: segId
				? {
					entity: 'spv_segment',
					id: segId,
					name: row[`_${segmentAttr}_value@OData.Community.Display.V1.FormattedValue`] || '',
				}
				: null,
		};
	}

	/*
	 * Detecta el cliente probando, en orden:
	 *  1. pistas del dashboard (Xrm: pestaña enfocada / pestañas de la sesión),
	 *  2. la URL de la pestaña,
	 *  3. links visibles a contactos en el formulario, sólo si apuntan a UN
	 *     único cliente (si hay varios, no se adivina).
	 * Si el registro abierto es una interacción/oportunidad, usa su Cliente.
	 *
	 * SEC-07 · strict: el dashboard ya fijó el cliente (contact/account) que el
	 * agente confirmó. Se usa sólo esa pista, sin fallback: si no se puede
	 * cargar, se aborta en lugar de pasar a otro candidato.
	 */
	async function getCustomerContext(hints = [], { strict = false } = {}) {
		if (strict) {
			const pinned = hints.map(cleanRef).filter(Boolean);
			if (pinned.length !== 1 || !['contact', 'account'].includes(pinned[0].entity)) {
				throw new Error('Cliente no fijado: volvé a confirmar desde Speecher.');
			}
			return loadCustomer(pinned[0]);
		}

		const domRefs = customerRefsFromDom();
		const domUnique = new Set(domRefs.map((r) => `${r.entity}:${r.id}`)).size === 1 ? domRefs.slice(0, 1) : [];
		const seen = new Set();
		const candidates = [...hints, currentRecordFromUrl(), ...domUnique]
			.map(cleanRef)
			.filter((r) => r && !seen.has(`${r.entity}:${r.id}`) && seen.add(`${r.entity}:${r.id}`));

		for (const ref of candidates) {
			try {
				if (ref.entity === 'contact' || ref.entity === 'account') return await loadCustomer(ref);
				const customer = await customerFromRecord(ref);
				if (customer) return await loadCustomer(customer);
			} catch (_e) { /* probamos el siguiente candidato */ }
		}
		return null;
	}

	// ── Cliente por DNI (popup) ───────────────────────────────────────

	const DNI_RE = /^\d{6,8}$/; // DNI, LC o LE
	// Los clientes se identifican por la Cuenta: "Número de Documento"
	// (spv_identificationnumber). Se puede forzar con speecherCrmMapping:
	//   customerDocumentEntity: 'account', customerDocumentAttribute: 'spv_identificationnumber'
	const DOCUMENT_DEFAULT = { entity: 'account', attribute: 'spv_identificationnumber' };

	// Tipo de documento (DNI, LE, LC…). Hay clientes distintos con el mismo
	// número y otro tipo (LE 123456 y LC 123456): el tipo los desempata. El
	// campo se detecta por metadatos; se puede forzar con speecherCrmMapping:
	//   customerDocumentTypeAttribute: 'spv_identificationtype'
	const DOC_TYPES = {
		DNI: /^d\.?n\.?i\.?$|documento nacional/,
		LE: /^l\.?e\.?$|enrolamiento/,
		LC: /^l\.?c\.?$|libreta civica/,
		CI: /^c\.?i\.?$|cedula/,
		DU: /^d\.?u\.?$|documento unico/,
	};
	const DOC_TYPE_ATTR_NAME = /(identification|document|doc)_?type|tipo_?(de_?)?doc/i;
	const DOC_TYPE_ATTR_LABEL = /tipo\s+(de\s+)?doc/i;

	function documentTypeAttribute(meta, mapping, numberAttribute) {
		const usable = (a) => a && ['Picklist', 'Lookup', 'Customer', 'String'].includes(a.type) && a.logicalName !== numberAttribute;
		if (mapping.customerDocumentTypeAttribute) {
			const forced = meta.attributes.get(mapping.customerDocumentTypeAttribute);
			return usable(forced) ? forced : null;
		}
		const all = [...meta.attributes.values()].filter(usable);
		return all.find((a) => DOC_TYPE_ATTR_NAME.test(a.logicalName))
			|| all.find((a) => DOC_TYPE_ATTR_LABEL.test(a.displayName))
			|| null;
	}

	// Tipo (DNI/LE/LC/CI/DU) de una fila del CRM, o null si no se reconoce.
	function rowDocumentType(row, typeAttr) {
		const key = ['Lookup', 'Customer'].includes(typeAttr.type) ? `_${typeAttr.logicalName}_value` : typeAttr.logicalName;
		const raw = row[`${key}@OData.Community.Display.V1.FormattedValue`] ?? row[key];
		const text = normalize(raw);
		if (!text) return null;
		return Object.keys(DOC_TYPES).find((t) => DOC_TYPES[t].test(text)) || null;
	}

	/*
	 * Busca el cliente activo cuyo documento es exactamente `dni` (sin puntos
	 * o con puntos). Sólo devuelve un cliente si hay UNO: con cero, error. Si
	 * hay varios con ese número, se queda con el del tipo de documento que se
	 * ve en Connect (`tipo`: DNI, LE, LC…); si no se puede distinguir, error.
	 */
	async function findCustomerByDocument(dni, tipo) {
		const value = String(dni || '').replace(/\./g, '');
		if (!DNI_RE.test(value)) throw new Error('Número de documento inválido.');
		const wantedType = DOC_TYPES[String(tipo || '').toUpperCase()] ? String(tipo).toUpperCase() : null;
		const mapping = await getMapping();
		const entity = ['account', 'contact'].includes(mapping.customerDocumentEntity)
			? mapping.customerDocumentEntity
			: DOCUMENT_DEFAULT.entity;
		const attribute = mapping.customerDocumentAttribute || DOCUMENT_DEFAULT.attribute;
		const meta = await entityMeta(entity);
		const attr = meta.attributes.get(attribute);
		if (!attr || attr.type !== 'String') {
			throw new Error(`No existe el campo de documento ${attribute} en ${meta.displayName || entity}. Revisá speecherCrmMapping.`);
		}
		const typeAttr = documentTypeAttribute(meta, mapping, attribute);
		const typeSelect = !typeAttr ? ''
			: ['Lookup', 'Customer'].includes(typeAttr.type) ? `,_${typeAttr.logicalName}_value`
			: `,${typeAttr.logicalName}`;

		const dotted = value.replace(/^(\d{1,2})(\d{3})(\d{3})$/, '$1.$2.$3');
		const values = [...new Set([value, dotted])];
		const cond = values.map((v) => `${attribute} eq '${v}'`).join(' or ');
		const state = meta.attributes.has('statecode') ? ' and statecode eq 0' : '';
		const filter = encodeURIComponent(`(${cond})${state}`);
		const json = await api(`${meta.entitySetName}?$select=${meta.primaryId},${meta.primaryName}${typeSelect}&$filter=${filter}&$top=10`);
		const byId = new Map();
		for (const row of json.value || []) {
			const id = String(row[meta.primaryId]).toLowerCase();
			if (!byId.has(id)) byId.set(id, typeAttr ? rowDocumentType(row, typeAttr) : null);
		}
		const ids = [...byId.keys()];

		if (ids.length === 0) throw new Error(`No hay un cliente activo con documento ${value} en el CRM.`);
		if (ids.length === 1) return loadCustomer({ entity, id: ids[0] });

		const types = [...new Set([...byId.values()].filter(Boolean))].join(', ');
		const found = `Hay ${ids.length} clientes con documento ${value} en el CRM${types ? ` (${types})` : ''}`;
		if (!typeAttr) throw new Error(`${found} y no se encontró el campo Tipo de documento para distinguirlos (speecherCrmMapping.customerDocumentTypeAttribute): cargá la interacción a mano.`);
		if (!wantedType) throw new Error(`${found}: elegí el tipo de documento.`);
		const same = ids.filter((id) => byId.get(id) === wantedType);
		if (same.length === 0) throw new Error(`${found} y ninguno es ${wantedType}: cargá la interacción a mano.`);
		if (same.length > 1) throw new Error(`Hay ${same.length} clientes con ${wantedType} ${value} en el CRM: cargá la interacción a mano.`);
		return loadCustomer({ entity, id: same[0] });
	}

	/*
	 * Interacción del popup: se crea por API sobre el cliente del documento que el
	 * agente ve en Connect. customerId es el que el popup le mostró; si el número
	 * ahora resuelve a otro cliente, no se carga.
	 */
	async function createManualInteraction(input = {}) {
		const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
		const customerId = String(input.customerId || '').toLowerCase();
		if (!GUID_RE.test(customerId)) throw new Error('Cliente no confirmado: volvé a abrir el popup.');
		const productoNombre = text(input.productoNombre, 200);
		const descripcion = text(input.descripcion, 200);
		if (!productoNombre || !descripcion) throw new Error('Falta el producto o la descripción.');

		const customer = await findCustomerByDocument(input.dni, input.tipo);
		if (customer.id !== customerId) {
			throw new Error('El documento ahora corresponde a otro cliente del CRM. Volvé a abrir el popup.');
		}
		const productId = String(input.productId || '').toLowerCase();
		return confirmPlan({
			productoNombre,
			productId: GUID_RE.test(productId) ? productId : null,
			descripcion,
			motivo: text(input.motivo, 200) || 'Consulta-Asesoramiento',
			origen: text(input.origen, 100) || 'Chat',
			plataforma: text(input.plataforma, 100) || 'Comercial',
			exposicion: text(input.exposicion, 4000),
			speech: '',
			createInteraction: true,
			createOpportunity: false,
			customerHints: [{ entity: customer.entity, id: customer.id }],
			dryRun: Boolean(input.dryRun),
		});
	}

	// ── Confirmación de plan ──────────────────────────────────────────

	/*
	 * plan = {
	 *   tipo: 'refi' | 'reestru',
	 *   productoNombre: 'Refinanciación' | 'Reestructuración',
	 *   descripcion, motivo, origen, plataforma,
	 *   exposicion,            // texto corto para "Exposición del cliente"
	 *   speech,                // speech completo → notas internas
	 *   oportunidad: { nombre, montoTotal, detalle },
	 *   createInteraction, createOpportunity,
	 *   existingOpportunityId, // si ya se creó en un intento anterior
	 *   dryRun
	 * }
	 */
	async function confirmPlan(plan) {
		const mapping = await getMapping();
		const fields = DEFAULTS.interactionFields;
		const warnings = [];
		const summary = [];

		// SEC-07: con el cliente fijado por el dashboard, modo estricto (sin fallback).
		const customer = await getCustomerContext(plan.customerHints || [], {
			strict: Array.isArray(plan.customerHints) && plan.customerHints.length > 0,
		});
		if (!customer) {
			throw new Error('Abrí la ficha del cliente (Contacto/Cuenta) en Dynamics y volvé a intentar.');
		}
		summary.push(`Cliente CRM: ${customer.name || customer.id}`);

		// Producto (se usa en interacción, descripción y oportunidad)
		// El popup manda el id del catálogo (hay nombres repetidos entre bancas).
		const product = plan.productId && GUID_RE.test(plan.productId)
			? { entity: 'spv_product', id: plan.productId, name: plan.productoNombre }
			: await findRecordByName('spv_product', plan.productoNombre);

		// ── Oportunidad
		let opportunity = null;
		if (plan.createOpportunity && !plan.existingOpportunityId) {
			const meta = await entityMeta('opportunity');
			const payload = {};
			// Mismos campos que la creación rápida: Cliente, Segmento, Producto, Monto ofertado y Fecha estimada de cierre.
			await setField(payload, meta, 'customerid', { entity: customer.entity, id: customer.id, name: customer.name });

			const segmentAttr = meta.attributes.has(DEFAULTS.opportunitySegmentAttribute)
				? DEFAULTS.opportunitySegmentAttribute
				: lookupTo(meta, 'spv_segment');
			if (segmentAttr) {
				if (customer.segment) {
					await setField(payload, meta, segmentAttr, customer.segment);
				} else {
					warnings.push('Oportunidad · el cliente no tiene Segmento cargado en CRM.');
				}
			}

			const productAttr = DEFAULTS.opportunityProductAttributes.find((a) =>
				(meta.lookups.get(a) || []).some((t) => t.entity === 'spv_product'),
			);
			if (productAttr) await setField(payload, meta, productAttr, product);

			if (Number.isFinite(plan.oportunidad.montoTotal) && meta.attributes.has('estimatedvalue')) {
				await setField(payload, meta, 'estimatedvalue', plan.oportunidad.montoTotal);
			}

			let closeDateText = '';
			if (meta.attributes.has('estimatedclosedate')) {
				// La fecha llega calculada desde el dashboard (7 días hábiles,
				// descontando feriados nacionales). Si no viene, días corridos.
				const m = String(plan.oportunidad?.fechaCierre || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
				const close = m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : new Date();
				if (!m) close.setDate(close.getDate() + DEFAULTS.opportunityCloseDays);
				closeDateText = await setField(payload, meta, 'estimatedclosedate', close);
			}

			if (plan.oportunidad.nombre && meta.primaryName) {
				await setField(payload, meta, meta.primaryName, plan.oportunidad.nombre);
			}

			for (const [attr, value] of Object.entries(mapping.opportunityExtraFields || {})) {
				try {
					await setField(payload, meta, attr, value);
				} catch (e) {
					warnings.push(`Oportunidad · ${e.message}`);
				}
			}

			const missing = missingRequired(meta, payload);
			if (missing.length) warnings.push(`Oportunidad · requeridos sin completar: ${missing.join(', ')}`);
			opportunity = { meta, payload };
			summary.push(
				`Oportunidad: ${product.name}` +
				(customer.segment?.name ? ` · segmento ${customer.segment.name}` : '') +
				(closeDateText ? ` · cierre estimado ${closeDateText}` : ''),
			);
		}

		// ── Interacción
		let interaction = null;
		if (plan.createInteraction) {
			const meta = await findInteractionEntity(mapping);
			const payload = {};

			await setField(payload, meta, fields.customer, { entity: customer.entity, id: customer.id, name: customer.name });
			await setField(payload, meta, fields.producto, product);
			// Descripción, Plataforma, Motivo y Origen son lookups requeridos; los que
			// dependen del producto (p.ej. spv_plataformbyproduct) se filtran por él.
			for (const [key, value] of [
				['descripcion', plan.descripcion],
				['plataforma', plan.plataforma],
				['motivo', plan.motivo],
				['origen', plan.origen],
			]) {
				if (!meta.attributes.has(fields[key])) continue;
				await setField(payload, meta, fields[key], value, { productId: product.id });
			}

			// Exposición sólo si viene con texto (por defecto queda vacía).
			if (plan.exposicion && meta.attributes.has(fields.exposicion)) {
				await setField(payload, meta, fields.exposicion, plan.exposicion);
			}

			// Speech completo → notas internas (la carga del popup no lleva speech)
			const speech = typeof plan.speech === 'string' ? plan.speech : '';
			const notesAttr = speech ? findInternalNotesAttribute(meta, mapping) : null;
			let speechAsAnnotation = false;
			if (!speech) {
				// sin speech: no hay nota que adjuntar
			} else if (notesAttr) {
				const max = await memoMaxLength(meta.logicalName, notesAttr.logicalName);
				if (max && speech.length > max) {
					const suffix = '\n[…continúa en la nota adjunta]';
					payload[notesAttr.logicalName] = speech.slice(0, max - suffix.length) + suffix;
					speechAsAnnotation = true;
					warnings.push(`El speech (${speech.length} car.) supera el máximo de "${notesAttr.displayName}" (${max}); se adjunta completo como nota.`);
				} else {
					payload[notesAttr.logicalName] = speech;
				}
				summary.push(`Speech en: ${notesAttr.displayName || notesAttr.logicalName}`);
			} else {
				// La interacción no tiene un campo de notas: el speech va como Nota en su línea de tiempo.
				speechAsAnnotation = true;
				summary.push('Speech completo: como nota "speech" en la escala de tiempo de la interacción');
			}


			for (const [attr, value] of Object.entries(mapping.interactionExtraFields || {})) {
				try {
					await setField(payload, meta, attr, value);
				} catch (e) {
					warnings.push(`Interacción · ${e.message}`);
				}
			}

			const missing = missingRequired(meta, payload);
			if (missing.length) warnings.push(`Interacción · requeridos sin completar: ${missing.join(', ')}`);
			if (speechAsAnnotation && !meta.hasNotes) {
				warnings.push(`La entidad ${meta.logicalName} no tiene notas habilitadas: el speech no podrá adjuntarse.`);
			}

			interaction = { meta, payload, speechAsAnnotation };
			summary.push(`Interacción: ${plan.productoNombre} / ${plan.descripcion} / ${plan.motivo}`);
		}

		if (plan.dryRun) {
			return {
				ok: true,
				dryRun: true,
				customer,
				summary,
				warnings,
				payloads: {
					opportunity: opportunity ? { entity: 'opportunity', body: opportunity.payload } : null,
					interaction: interaction ? { entity: interaction.meta.logicalName, body: interaction.payload } : null,
				},
			};
		}

		// ── Escritura
		const result = { ok: true, customer, warnings, summary };
		let opportunityId = plan.existingOpportunityId || null;

		if (opportunity) {
			const created = await api(opportunity.meta.entitySetName, { method: 'POST', body: opportunity.payload });
			opportunityId = created.id;
			result.opportunityId = opportunityId;
		}

		if (interaction) {
			try {
				const created = await api(interaction.meta.entitySetName, { method: 'POST', body: interaction.payload });
				result.interactionId = created.id;
				result.interactionEntity = interaction.meta.logicalName;
			} catch (e) {
				// Si ya se creó la oportunidad, la devolvemos igual para no duplicarla al reintentar.
				e.partial = { opportunityId };
				throw e;
			}

			if (interaction.speechAsAnnotation && interaction.meta.hasNotes) {
				try {
					const notes = await api(
						`EntityDefinitions(LogicalName='annotation')/ManyToOneRelationships?$select=ReferencingEntityNavigationPropertyName,ReferencedEntity&$filter=ReferencingAttribute eq 'objectid' and ReferencedEntity eq '${q(interaction.meta.logicalName)}'`,
					);
					const nav = notes.value?.[0]?.ReferencingEntityNavigationPropertyName || `objectid_${interaction.meta.logicalName}`;
					await api('annotations', {
						method: 'POST',
						body: {
							subject: 'speech',
							notetext: plan.speech,
							[`${nav}@odata.bind`]: `/${interaction.meta.entitySetName}(${result.interactionId})`,
						},
					});
				} catch (e) {
					warnings.push(`No se pudo adjuntar el speech como nota: ${e.message}`);
				}
			}
		}

		return result;
	}

	// ── Mensajería ────────────────────────────────────────────────────

	chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
		const reply = (promise) => {
			promise
				.then((data) => sendResponse(data))
				.catch((err) => sendResponse({
					ok: false,
					error: String(err?.message || err),
					partial: err?.partial || null,
				}));
			return true;
		};

		switch (message?.type) {
			case 'BAP_CRM_GET_CONTEXT':
				return reply(getCustomerContext(message.hints || []).then((customer) => ({ ok: true, customer })));
			case 'BAP_CRM_CONFIRM_PLAN':
				return reply(confirmPlan(message.payload || {}));
			case 'BAP_CRM_FIND_CUSTOMER':
				return reply(findCustomerByDocument(message.dni, message.tipo).then((customer) => ({ ok: true, customer })));
			case 'BAP_CRM_CREATE_INTERACTION':
				return reply(createManualInteraction(message.payload || {}));
			default:
				return false;
		}
	});
})();
