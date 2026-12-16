const CRM_SELECTORS = {
	modalHeader: ['h2', '.modal-title'],
	interactionSection: ['section[aria-label="Detalles de la interacción"]'],
	fields: {
		origenDataId: 'spv_originid',
		productoDataId: 'spv_productid',
		motivoDataId: 'spv_reasonid',
		plataformaDataId: 'spv_platform',
		descripcionDataId: 'spv_description',
		exposicion: [
			'[data-id="description"] textarea[aria-label="Exposición del cliente"]',
			'[data-id="description"] textarea[data-id="description.fieldControl-text-box-text"]',
			'textarea[aria-label="Exposición del cliente"]',
		],
	},
	saveButton: [
		'button[aria-label="Guardar y cerrar"]',
		'button[data-testid="save-and-close"]',
		'button',
	],
};

const AUTOMATION_CONFIG = {
	autoSaveEnabled: false,
	autoSaveDelayMs: 2000,
};

const FIELD_LABELS = {
	spv_originid: 'Origen',
	spv_productid: 'Producto',
	spv_reasonid: 'Motivo',
	spv_platform: 'Plataforma',
	spv_description: 'Descripcion',
};

let hydrateInFlight = false;
let lastAppliedFingerprint = '';
let dismissedFingerprint = '';
let extensionContextAlive = true;
let observer = null;
let hydrateInterval = null;

function markContextInvalidated() {
	extensionContextAlive = false;
	if (observer) observer.disconnect();
	if (hydrateInterval) clearInterval(hydrateInterval);
}

function normalizeForMatch(text) {
	return (text || '')
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase();
}

function showToast(message, kind = 'info') {
	const id = 'copilot-interaccion-toast';
	const existing = document.getElementById(id);
	if (existing) existing.remove();

	const toast = document.createElement('div');
	toast.id = id;
	toast.textContent = message;
	toast.style.position = 'fixed';
	toast.style.top = '16px';
	toast.style.right = '16px';
	toast.style.zIndex = '2147483647';
	toast.style.padding = '10px 12px';
	toast.style.borderRadius = '8px';
	toast.style.color = '#fff';
	toast.style.fontFamily = 'Segoe UI, sans-serif';
	toast.style.fontSize = '12px';
	toast.style.background = kind === 'error' ? '#b91c1c' : '#1d4ed8';
	document.body.appendChild(toast);

	setTimeout(() => {
		toast.remove();
	}, 2200);
}

function runtimeReady() {
	try {
		return Boolean(globalThis.chrome?.runtime?.id);
	} catch (_error) {
		markContextInvalidated();
		return false;
	}
}

function safeSendMessage(message, onResponse) {
	if (!runtimeReady()) {
		extensionContextAlive = false;
		return false;
	}

	try {
		chrome.runtime.sendMessage(message, (response) => {
			let runtimeError = null;
			try {
				runtimeError = chrome.runtime?.lastError;
			} catch (_error) {
				markContextInvalidated();
				return;
			}

			if (runtimeError) {
				const text = (runtimeError.message || '').toLowerCase();
				if (
					text.includes('context invalidated') ||
					text.includes('receiving end does not exist')
				) {
					markContextInvalidated();
				}
				return;
			}

			if (typeof onResponse === 'function') {
				onResponse(response);
			}
		});
		return true;
	} catch (error) {
		const text = String(error || '').toLowerCase();
		if (text.includes('context invalidated')) {
			markContextInvalidated();
		}
		return false;
	}
}

function safeRun(fn) {
	try {
		fn();
	} catch (error) {
		const text = String(error || '').toLowerCase();
		if (text.includes('context invalidated')) {
			markContextInvalidated();
			return;
		}
		throw error;
	}
}

function queryFirst(selectors, root = document) {
	for (const selector of selectors) {
		const node = root.querySelector(selector);
		if (node) return node;
	}
	return null;
}

function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs = 1800, intervalMs = 120) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const value = fn();
		if (value) return value;
		await delay(intervalMs);
	}
	return null;
}

function setNativeInputValue(input, value) {
	if (!input) return;
	const prototype = Object.getPrototypeOf(input);
	const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
	if (descriptor?.set) {
		descriptor.set.call(input, value);
	} else {
		input.value = value;
	}
}

function clickElement(element) {
	if (!element) return;
	element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
	element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
	element.click();
}

function findSaveButton() {
	for (const selector of CRM_SELECTORS.saveButton) {
		const all = Array.from(document.querySelectorAll(selector));
		const byText = all.find((btn) =>
			/guardar|save/i.test((btn.textContent || '').trim()),
		);
		if (byText) return byText;
	}
	return null;
}

function setInputValue(input, value) {
	if (!input || value == null) return;
	input.focus();
	setNativeInputValue(input, value);
	input.dispatchEvent(new Event('input', { bubbles: true }));
	input.dispatchEvent(new Event('change', { bubbles: true }));
	input.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
	);
}

function getFieldRootByDataId(fieldDataId) {
	return document.querySelector(`[data-id="${fieldDataId}"]`);
}

function getFieldLabel(fieldDataId) {
	return FIELD_LABELS[fieldDataId] || fieldDataId;
}

function findLookupInputByFieldDataId(fieldDataId) {
	const root = getFieldRootByDataId(fieldDataId);
	const label = getFieldLabel(fieldDataId);

	const local = root
		? root.querySelector(
				`input[data-id*="LookupResultsDropdown_${fieldDataId}_textInputBox_with_filter_new"]`,
			) ||
			root.querySelector(
				'input[role="combobox"][data-id*="textInputBox_with_filter_new"]',
			) ||
			root.querySelector('input[role="combobox"]')
		: null;

	if (local) return local;

	return (
		document.querySelector(
			`input[role="combobox"][aria-label*="${label}"]`,
		) ||
		document.querySelector(
			`input[data-id*="LookupResultsDropdown_${fieldDataId}_textInputBox_with_filter_new"]`,
		)
	);
}

function findLookupSearchButtonByFieldDataId(fieldDataId) {
	const root = getFieldRootByDataId(fieldDataId);
	const label = getFieldLabel(fieldDataId);

	const local = root
		? root.querySelector(
				`button[data-id*="LookupResultsDropdown_${fieldDataId}_search"]`,
			) ||
			root.querySelector('button[data-id*="LookupResultsDropdown"][aria-label*="Buscar"]')
		: null;

	if (local) return local;

	return (
		document.querySelector(
			`button[data-id*="LookupResultsDropdown_${fieldDataId}_search"]`,
		) ||
		document.querySelector(
			`button[aria-label*="Buscar registros para el campo ${label}"]`,
		)
	);
}

function clearLookupSelection(fieldDataId) {
	const root = getFieldRootByDataId(fieldDataId);
	if (!root) return;

	const deleteButtons = Array.from(
		root.querySelectorAll('button[data-id*="selected_tag_delete"]'),
	);
	for (const button of deleteButtons) {
		clickElement(button);
	}
}

function getLookupCandidates(fieldDataId, root) {
	const scopedSelectors = [
		`[data-id*="LookupResultsDropdown_${fieldDataId}_"] [role="option"]`,
		`[data-id*="LookupResultsDropdown_${fieldDataId}_"] [role="treeitem"]`,
		`[data-id*="LookupResultsDropdown_${fieldDataId}_"] li`,
		`[data-id*="LookupResultsDropdown_${fieldDataId}_"] [title]`,
		`[data-id*="${fieldDataId}.fieldControl-Lookup"] [role="option"]`,
		`[data-id*="${fieldDataId}.fieldControl-Lookup"] [role="treeitem"]`,
	];

	const local = root
		? Array.from(root.querySelectorAll('[role="option"], [role="treeitem"], li, [title]'))
		: [];
	const scopedGlobal = Array.from(
		document.querySelectorAll(scopedSelectors.join(',')),
	);

	return [...local, ...scopedGlobal];
}

function hasLookupSelection(fieldDataId, value) {
	const root = getFieldRootByDataId(fieldDataId);
	if (!root) return false;

	const selectedTextNodes = Array.from(
		root.querySelectorAll(
			`[data-id*="LookupResultsDropdown_${fieldDataId}_selected_tag_text"], [data-id*="selected_tag_text"]`,
		),
	);
	if (!value) return selectedTextNodes.length > 0;

	const wanted = normalizeForMatch(value);
	return selectedTextNodes.some((node) => {
		const text = normalizeForMatch(node.textContent || node.getAttribute('title') || '');
		return text.includes(wanted);
	});
}

function getCurrentSelectedLookupText(fieldDataId) {
	const root = getFieldRootByDataId(fieldDataId);
	if (!root) return '';

	const node = root.querySelector('[data-id*="selected_tag_text"]');
	return normalizeForMatch(node?.textContent || node?.getAttribute('title') || '');
}

function extractNodeText(node) {
	return normalizeForMatch(
		node.getAttribute('aria-label') ||
			node.getAttribute('title') ||
			node.textContent ||
			'',
	);
}

function tokenScore(text, wanted) {
	const wantedTokens = wanted.split(/\s+/).filter(Boolean);
	if (wantedTokens.length === 0) return 0;

	const hits = wantedTokens.reduce(
		(acc, token) => acc + (text.includes(token) ? 1 : 0),
		0,
	);
	const coverage = hits / wantedTokens.length;
	const lengthPenalty = Math.abs(text.length - wanted.length) / 100;
	return coverage - lengthPenalty;
}

function tryPickVisibleLookupOption(fieldDataId, value) {
	const wanted = normalizeForMatch(value);
	const wantedTokens = wanted.split(/\s+/).filter(Boolean);
	const strongWantedTokens = wantedTokens.filter(
		(token) => token.length >= 5 && token !== 'tarjeta',
	);
	const root = getFieldRootByDataId(fieldDataId);
	const candidates = getLookupCandidates(fieldDataId, root);
	const exactMatch = candidates.find((node) => {
		if (!(node instanceof HTMLElement)) return false;
		if (node.offsetParent === null) return false;
		const text = extractNodeText(node);
		return text === wanted || text.startsWith(`${wanted} `);
	});

	const containsCandidates = candidates.filter((node) => {
		if (!(node instanceof HTMLElement)) return false;
		if (node.offsetParent === null) return false;
		const text = extractNodeText(node);
		if (strongWantedTokens.length > 0) {
			return strongWantedTokens.every((token) => text.includes(token));
		}
		return text.includes(wanted);
	});

	const containsMatch = containsCandidates
		.map((node) => ({ node, score: tokenScore(extractNodeText(node), wanted) }))
		.sort((a, b) => b.score - a.score)[0]?.node;

	const match = exactMatch || containsMatch;

	if (match) {
		clickElement(match);
		return true;
	}

	return false;
}

async function setLookupValue(fieldDataId, value) {
	if (!value) return { ok: false, reason: 'empty_value' };
	const searchBtn = findLookupSearchButtonByFieldDataId(fieldDataId);

	clearLookupSelection(fieldDataId);
	if (searchBtn) {
		clickElement(searchBtn);
	}

	let input = findLookupInputByFieldDataId(fieldDataId);
	if (!input) {
		input = await waitFor(() => findLookupInputByFieldDataId(fieldDataId), 1200, 120);
	}

	// Some lookups start without visible input (selected chip mode).
	if (!input) {
		const pickedNoInput = await waitFor(
			() => tryPickVisibleLookupOption(fieldDataId, value),
			1600,
			120,
		);
		if (!pickedNoInput || !hasLookupSelection(fieldDataId, value)) {
			return { ok: false, reason: 'input_not_found' };
		}
		return { ok: true, reason: 'picked_without_input' };
	}

	input.focus();
	input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
	input.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }),
	);
	input.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
	);

	setNativeInputValue(input, '');
	input.dispatchEvent(new Event('input', { bubbles: true }));

	setNativeInputValue(input, value);
	input.dispatchEvent(new Event('input', { bubbles: true }));
	input.dispatchEvent(new Event('change', { bubbles: true }));
	input.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
	);

	await delay(260);
	const picked = await waitFor(
		() => tryPickVisibleLookupOption(fieldDataId, value),
		2200,
		140,
	);
	if (!picked) {
		input.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
		);
		input.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
		);
		await delay(380);
		if (!hasLookupSelection(fieldDataId, value)) {
			clearLookupSelection(fieldDataId);
			const selected = getCurrentSelectedLookupText(fieldDataId);
			return {
				ok: false,
				reason: selected ? `no_option_selected_selected:${selected}` : 'no_option_selected',
			};
		}
		return { ok: true, reason: 'selected_by_keyboard_fallback' };
	}
	await delay(260);
	if (!hasLookupSelection(fieldDataId, value)) {
		clearLookupSelection(fieldDataId);
		const selected = getCurrentSelectedLookupText(fieldDataId);
		return {
			ok: false,
			reason: selected ? `click_no_selection_selected:${selected}` : 'click_no_selection',
		};
	}
	return { ok: true, reason: 'picked_visible_option' };
}

function findFieldInputByLabel(labelText) {
	const labels = Array.from(document.querySelectorAll('label, span, div'));
	const wanted = labelText.toLowerCase();
	for (const node of labels) {
		const text = (node.textContent || '').trim().toLowerCase();
		if (!text || text.length > 80 || !text.includes(wanted)) continue;

		const container = node.closest('div, section, form') || node.parentElement;
		if (!container) continue;

		const input = container.querySelector(
			'input, textarea, [contenteditable="true"]',
		);
		if (input) return input;
	}
	return null;
}

async function fillInteraction(interaction) {
	const report = [];

	report.push({
		field: 'Origen',
		...(await setLookupValue(
		CRM_SELECTORS.fields.origenDataId,
		interaction.origen || 'Chat',
		)),
	});
	await delay(220);
	report.push({
		field: 'Producto',
		...(await setLookupValue(
		CRM_SELECTORS.fields.productoDataId,
		interaction.producto || 'Tarjeta de Credito',
		)),
	});
	await delay(220);
	report.push({
		field: 'Motivo',
		...(await setLookupValue(
		CRM_SELECTORS.fields.motivoDataId,
		interaction.motivo || 'Consulta-Asesoramiento',
		)),
	});
	await delay(220);
	await delay(220);
	report.push({
		field: 'Descripcion',
		...(await setLookupValue(
		CRM_SELECTORS.fields.descripcionDataId,
		interaction.descripcion || 'Estado',
		)),
	});

	const exposicionInput =
		queryFirst(CRM_SELECTORS.fields.exposicion) ||
		findFieldInputByLabel('exposicion del cliente');
	setInputValue(exposicionInput, interaction.exposicionCliente || '');
	report.push({
		field: 'Exposicion del cliente',
		ok: Boolean(exposicionInput),
		reason: exposicionInput ? 'textarea_set' : 'textarea_not_found',
	});

	return report;
}

function showConfirmBar(interaction, report = [], fingerprint = '') {
	if (document.getElementById('copilot-interaccion-confirm')) return;

	const bar = document.createElement('div');
	bar.id = 'copilot-interaccion-confirm';
	bar.style.position = 'fixed';
	bar.style.bottom = '16px';
	bar.style.right = '16px';
	bar.style.zIndex = '2147483647';
	bar.style.padding = '12px';
	bar.style.background = '#1f2937';
	bar.style.color = '#ffffff';
	bar.style.borderRadius = '10px';
	bar.style.boxShadow = '0 10px 30px rgba(0,0,0,0.25)';
	bar.style.width = '360px';
	bar.style.fontFamily = 'Segoe UI, sans-serif';

	const preview = document.createElement('div');
	preview.style.fontSize = '12px';
	preview.style.marginBottom = '10px';
	preview.textContent = `Producto: ${interaction.producto} | Motivo: ${interaction.motivo} | Descripcion: ${interaction.descripcion}`;

	const status = document.createElement('div');
	status.style.fontSize = '11px';
	status.style.opacity = '0.95';
	status.style.marginBottom = '10px';
	status.textContent = 'Listo para guardar (manual).';

	const detail = document.createElement('div');
	detail.style.fontSize = '11px';
	detail.style.opacity = '0.9';
	detail.style.marginBottom = '10px';
	detail.style.maxHeight = '92px';
	detail.style.overflow = 'auto';
	detail.textContent = report
		.map((item) => {
			const reason = item.reason || 'unknown';
			return `${item.ok ? 'OK' : 'WARN'} ${item.field}: ${reason}`;
		})
		.join(' | ');

	const actions = document.createElement('div');
	actions.style.display = 'flex';
	actions.style.gap = '8px';

	const accept = document.createElement('button');
	accept.textContent = 'Guardar ahora';
	accept.style.flex = '1';
	accept.style.border = 'none';
	accept.style.borderRadius = '8px';
	accept.style.padding = '8px 10px';
	accept.style.cursor = 'pointer';
	accept.style.background = '#16a34a';
	accept.style.color = '#fff';

	const cancel = document.createElement('button');
	cancel.textContent = 'Cerrar aviso';
	cancel.style.flex = '1';
	cancel.style.border = '1px solid #9ca3af';
	cancel.style.borderRadius = '8px';
	cancel.style.padding = '8px 10px';
	cancel.style.cursor = 'pointer';
	cancel.style.background = '#374151';
	cancel.style.color = '#fff';

	accept.addEventListener('click', () => {
		const saveBtn = findSaveButton();
		if (saveBtn) saveBtn.click();

		safeSendMessage({ type: 'BAP_CLEAR_LATEST_INTERACTION' });
		bar.remove();
	});

	cancel.addEventListener('click', () => {
		dismissedFingerprint = fingerprint;
		bar.remove();
	});

	actions.appendChild(accept);
	actions.appendChild(cancel);

	bar.appendChild(preview);
	bar.appendChild(status);
	bar.appendChild(detail);
	bar.appendChild(actions);
	document.body.appendChild(bar);
}

// SEC-09: sólo el formulario de Interacción (tiene Origen y Motivo propios),
// no cualquier "creación rápida" (oportunidad, contacto, etc.).
function modalLooksLikeInteraction() {
	const hasInteractionFields =
		Boolean(getFieldRootByDataId(CRM_SELECTORS.fields.origenDataId)) &&
		Boolean(getFieldRootByDataId(CRM_SELECTORS.fields.motivoDataId));
	if (!hasInteractionFields) return false;
	if (queryFirst(CRM_SELECTORS.interactionSection)) return true;

	const headers = Array.from(
		document.querySelectorAll(CRM_SELECTORS.modalHeader.join(',')),
	);
	return headers.some((h) => normalizeForMatch(h.textContent || '').includes('interaccion'));
}

function secondsAgo(iso) {
	const ts = Date.parse(iso || '');
	return Number.isNaN(ts) ? null : Math.max(0, Math.round((Date.now() - ts) / 1000));
}

/*
 * SEC-09: lo que viene del chat de Amazon Connect se muestra primero como
 * sugerencia (clasificación + exposición) y sólo se escribe en el formulario
 * si el agente toca "Completar formulario".
 */
function showSuggestionBar(interaction, fingerprint, updatedAt) {
	const existing = document.getElementById('copilot-interaccion-sugerencia');
	if (existing) {
		if (existing.dataset.fingerprint === fingerprint) return;
		existing.remove();
	}

	const bar = document.createElement('div');
	bar.id = 'copilot-interaccion-sugerencia';
	bar.dataset.fingerprint = fingerprint;
	Object.assign(bar.style, {
		position: 'fixed', bottom: '16px', right: '16px', zIndex: '2147483647', padding: '12px',
		background: '#1f2937', color: '#fff', borderRadius: '10px', width: '380px',
		boxShadow: '0 10px 30px rgba(0,0,0,0.25)', fontFamily: 'Segoe UI, sans-serif',
	});

	const title = document.createElement('div');
	title.style.fontSize = '12px';
	title.style.fontWeight = '600';
	title.style.marginBottom = '6px';
	const age = secondsAgo(updatedAt);
	title.textContent = `Sugerencia del chat de Amazon Connect${age !== null ? ` (hace ${age} s)` : ''}`;

	const classification = document.createElement('div');
	classification.style.fontSize = '11px';
	classification.style.marginBottom = '6px';
	classification.textContent = `Producto: ${interaction.producto} | Motivo: ${interaction.motivo} | Descripción: ${interaction.descripcion}`;

	const exposicion = document.createElement('div');
	exposicion.style.cssText = 'font-size:11px;opacity:.9;max-height:96px;overflow:auto;margin-bottom:6px;padding:6px;background:#111827;border-radius:6px;white-space:pre-wrap';
	exposicion.textContent = interaction.exposicionCliente || '(sin exposición)';

	const hint = document.createElement('div');
	hint.style.cssText = 'font-size:10px;opacity:.8;margin-bottom:10px';
	hint.textContent = 'Verificá que sea el chat del cliente de esta interacción antes de completar.';

	const actions = document.createElement('div');
	actions.style.display = 'flex';
	actions.style.gap = '8px';
	const button = (label, bg) => {
		const b = document.createElement('button');
		b.textContent = label;
		b.style.cssText = `flex:1;border:none;border-radius:8px;padding:8px 10px;cursor:pointer;color:#fff;background:${bg}`;
		return b;
	};
	const apply = button('Completar formulario', '#2563eb');
	const discard = button('Descartar', '#374151');

	apply.addEventListener('click', async () => {
		bar.remove();
		// Marcamos antes de completar: el llenado tarda varios segundos y el
		// observer no debe volver a ofrecer la misma sugerencia mientras tanto.
		lastAppliedFingerprint = fingerprint;
		hydrateInFlight = true;
		try {
			const report = await fillInteraction(interaction);
			showConfirmBar(interaction, report, fingerprint);
		} catch (_e) {
			showToast('Error al completar campos en CRM.', 'error');
		} finally {
			hydrateInFlight = false;
		}
	});
	discard.addEventListener('click', () => {
		dismissedFingerprint = fingerprint;
		bar.remove();
	});

	actions.append(apply, discard);
	bar.append(title, classification, exposicion, hint, actions);
	document.body.appendChild(bar);
}

function hydrateFromLatestInteraction() {
	if (!extensionContextAlive || !modalLooksLikeInteraction() || hydrateInFlight) {
		return;
	}

	hydrateInFlight = true;
	const sent = safeSendMessage({ type: 'BAP_GET_LATEST_INTERACTION' }, (response) => {
		(async () => {
			if (!response?.ok || !response.latestInteraction) return;

			const interaction = response.latestInteraction;
			const fingerprint = JSON.stringify(interaction);
			if (dismissedFingerprint && dismissedFingerprint === fingerprint) return;
			if (fingerprint === lastAppliedFingerprint) return;

			// Lo cargado a mano en el popup se completa directo (lo pidió el agente).
			if (interaction.source !== 'manual') {
				showSuggestionBar(interaction, fingerprint, response.latestUpdatedAt);
				return;
			}

			const report = await fillInteraction(interaction);
			lastAppliedFingerprint = fingerprint;
			showConfirmBar(interaction, report, fingerprint);
		})()
			.catch(() => {
				showToast('Error al completar campos en CRM.', 'error');
			})
			.finally(() => {
				hydrateInFlight = false;
			});
	});

	if (!sent) {
		hydrateInFlight = false;
	}
}


observer = new MutationObserver(() => {
	if (!extensionContextAlive) return;
	safeRun(hydrateFromLatestInteraction);
});

observer.observe(document.documentElement, {
	childList: true,
	subtree: true,
});

hydrateInterval = setInterval(() => {
	if (!extensionContextAlive) {
		clearInterval(hydrateInterval);
		return;
	}
	safeRun(hydrateFromLatestInteraction);
}, 3000);
safeRun(hydrateFromLatestInteraction);

// ── Client name reader (called from popup) ────────────────────────

// ── Lector de usuario del CRM (reservado para uso futuro) ─────────────────
let _cachedUser = null;

function getCurrentCRMUser() {
	if (_cachedUser) return _cachedUser;

	// Intento 1: elementos del panel de cuenta Microsoft (visibles tras abrirlo al menos una vez)
	const nameEl  = document.querySelector('#mectrl_currentAccount_primary');
	const emailEl = document.querySelector('#mectrl_currentAccount_secondary');
	if (nameEl || emailEl) {
		_cachedUser = {
			nombre: (nameEl?.getAttribute('aria-label') || nameEl?.textContent || '').trim(),
			email:  (emailEl?.textContent || '').trim(),
		};
		return _cachedUser;
	}

	// Intento 2: parsear el login_hint del href del enlace de cuenta (disponible sin abrir el menú)
	const link  = document.querySelector('#mectrl_viewAccount');
	const href  = link?.getAttribute('href') || '';
	const match = href.match(/login_hint=([^&]+)/);
	if (match) {
		_cachedUser = { nombre: '', email: decodeURIComponent(match[1]) };
		return _cachedUser;
	}

	return { nombre: '', email: '' };
}

// -- Segment and Client name reader (called from popup) -----------

function findInAllRoots(matcher, rootNode = document, visited = new Set()) {
	if (!rootNode || visited.has(rootNode)) return null;
	visited.add(rootNode);

	try {
		const found = matcher(rootNode);
		if (found) return found;
	} catch (_err) {}

	try {
		const elements = rootNode.querySelectorAll ? rootNode.querySelectorAll('*') : [];
		for (const el of elements) {
			if (el.shadowRoot && !visited.has(el.shadowRoot)) {
				const found = findInAllRoots(matcher, el.shadowRoot, visited);
				if (found) return found;
			}
			if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
				try {
					const doc = el.contentDocument || el.contentWindow?.document;
					if (doc && !visited.has(doc)) {
						const found = findInAllRoots(matcher, doc, visited);
						if (found) return found;
					}
				} catch (_frameErr) {
					// frame de distinto origen o inaccesible
				}
			}
		}
	} catch (_domErr) {}

	return null;
}

function extractClientSegment() {
	const segmentNode = findInAllRoots((root) => {
		return (
			root.querySelector('a.value-link[href*="etn=spv_segment"]') ||
			root.querySelector('a[href*="etn=spv_segment"]') ||
			root.querySelector('a[href*="spv_segment"]') ||
			root.querySelector('a.value-link[slot="value"]') ||
			root.querySelector('[slot="value"] a[href*="spv_segment"]') ||
			root.querySelector('[slot="value"] a') ||
			root.querySelector('.control-container [slot="value"]')
		);
	});

	if (!segmentNode) return '';

	const anchor = segmentNode.tagName === 'A' ? segmentNode : (segmentNode.querySelector?.('a') || segmentNode);
	const rawText = (
		anchor.getAttribute('aria-label') ||
		anchor.textContent ||
		anchor.getAttribute('title') ||
		''
	).trim();

	return rawText.replace(/\s+/g, ' ').trim();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (message?.type === 'BAP_GET_CLIENT_NAME') {
		try {
			let node = document.querySelector(
				'[data-id="spv_customerid.fieldControl-LookupResultsDropdown_spv_customerid_selected_tag_text"]'
			);
			if (!node) {
				node = findInAllRoots((root) =>
					root.querySelector('[data-id="spv_customerid.fieldControl-LookupResultsDropdown_spv_customerid_selected_tag_text"]') ||
					root.querySelector('[data-id*="spv_customerid"][data-id*="selected_tag_text"]')
				);
			}
			const name = (node?.textContent || node?.getAttribute('title') || '').trim();
			const segment = extractClientSegment();

			sendResponse({ ok: true, name, segment });
		} catch (_err) {
			sendResponse({ ok: false, name: '', segment: '' });
		}
		return true;
	}



	// Devuelve los datos del agente logueado en el CRM (para uso futuro)
	if (message?.type === 'BAP_GET_USER_INFO') {
		try {
			sendResponse({ ok: true, ...getCurrentCRMUser() });
		} catch (_err) {
			sendResponse({ ok: false, nombre: '', email: '' });
		}
		return true;
	}

	// Sincronización del catálogo (Productos y Descripciones) vía FetchXML
	if (message?.type === 'BAP_SYNC_CATALOG') {
		fetchFullCatalogOnce()
			.then((data) => sendResponse(data))
			.catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
		return true;
	}
});

// -- Puente para Scraper --------------------------------------------------
// Como el scraper (scraper.js) corre en MAIN world, no tiene chrome.runtime.
// Usamos CustomEvents para comunicarle al background cuando va a descargar algo.
//window.addEventListener('SCRAPER_DOWNLOAD', (e) => {
/*	console.log('[CRM.JS] Evento SCRAPER_DOWNLOAD recibido:', e.detail);
	if (e.detail && e.detail.filename) {
		console.log('[CRM.JS] Enviando BAP_EXPECT_DOWNLOAD a background para:', e.detail.filename);
		chrome.runtime.sendMessage({ type: 'BAP_EXPECT_DOWNLOAD', filename: e.detail.filename });
	}
});*/

// ── Sincronizador de Catálogo CRM vía FetchXML ───────────────────────

// Mismo filtro que la vista "Productos de Interacciones" (58e78927-…), que es la
// que usa el campo Producto del formulario de creación rápida de interacción:
// productos activos con Interacción = Sí, de cualquier tipo bancario.
const PRODUCTS_FETCH_XML = `<fetch returntotalrecordcount="true" page="1" count="500" no-lock="false">
	<entity name="spv_product">
		<attribute name="statecode"/>
		<attribute name="spv_productid"/>
		<attribute name="spv_name"/>
		<attribute name="spv_productbankingtype"/>
		<filter type="and">
			<condition attribute="statecode" operator="eq" value="0"/>
			<condition attribute="spv_interaction" operator="eq" value="1"/>
		</filter>
		<order attribute="spv_name" descending="false"/>
	</entity>
</fetch>`;

// Si dos productos activos se llaman igual (p. ej. "Tarjeta de Crédito" de
// Individuos y de Empresas), se queda el de Individuos, después Ambas.
const BANKING_TYPE_PRIORITY = { 923290000: 0, 923290002: 1, 923290001: 2 };

function getDescriptionFetchXml(productId) {
	return `<fetch version="1.0" mapping="logical" savedqueryid="08900f68-820f-4326-822a-f991dc63844c" returntotalrecordcount="true" page="1" count="500" no-lock="false">
	<entity name="spv_descriptionbyproduct">
		<attribute name="statecode"/>
		<attribute name="spv_descriptionbyproductid"/>
		<attribute name="spv_name"/>
		<filter type="and">
			<condition attribute="statecode" operator="eq" value="0"/>
		</filter>
		<order attribute="spv_name" descending="false"/>
		<link-entity name="spv_product" from="spv_productid" to="spv_product" alias="bb">
			<filter type="and">
				<condition attribute="spv_productid" operator="eq" uitype="spv_product" value="${productId}"/>
			</filter>
		</link-entity>
	</entity>
</fetch>`;
}

async function fetchPagedCrmData(url) {
	const results = [];
	let nextUrl = url;

	while (nextUrl) {
		const res = await fetch(nextUrl, {
			headers: {
				'Accept': 'application/json',
				'OData-MaxVersion': '4.0',
				'OData-Version': '4.0',
				'Content-Type': 'application/json; charset=utf-8',
				'Prefer': 'odata.include-annotations="*"',
			},
			credentials: 'same-origin',
		});

		if (!res.ok) {
			throw new Error(`CRM API HTTP ${res.status}: ${res.statusText}`);
		}

		const data = await res.json();
		if (Array.isArray(data.value)) {
			results.push(...data.value);
		}
		nextUrl = data['@odata.nextLink'] || null;
	}

	return results;
}

// Validación de lo que devuelve el CRM antes de usarlo o guardarlo.
const CATALOG_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATALOG_MAX_TEXT = 200;

function cleanCatalogText(value) {
	if (typeof value !== 'string') return '';
	// Sin caracteres de control, espacios normalizados y largo acotado.
	return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CATALOG_MAX_TEXT);
}

async function fetchCrmProducts() {
	const encodedXml = encodeURIComponent(PRODUCTS_FETCH_XML);
	const url = `/api/data/v9.0/spv_products?fetchXml=${encodedXml}`;
	const records = await fetchPagedCrmData(url);
	const byName = new Map();
	for (const r of records) {
		const p = {
			id: String(r.spv_productid || '').toLowerCase(),
			name: cleanCatalogText(r.spv_name),
			statecode: r.statecode,
			priority: BANKING_TYPE_PRIORITY[r.spv_productbankingtype] ?? 3,
		};
		if (!p.name || !CATALOG_GUID_RE.test(p.id)) continue;
		if (!(p.statecode === 0 || p.statecode == null)) continue;
		const key = normalizeForMatch(p.name);
		const current = byName.get(key);
		if (!current || p.priority < current.priority) byName.set(key, p);
	}
	return [...byName.values()].map(({ id, name }) => ({ id, name }));
}

async function fetchCrmDescriptions(productId) {
	// El id se interpola en FetchXML: sólo GUIDs válidos.
	if (!CATALOG_GUID_RE.test(productId)) return [];
	const xml = getDescriptionFetchXml(productId);
	const encodedXml = encodeURIComponent(xml);
	const url = `/api/data/v9.0/spv_descriptionbyproducts?fetchXml=${encodedXml}`;
	const records = await fetchPagedCrmData(url);
	return [...new Set(records.map((r) => cleanCatalogText(r.spv_name)).filter(Boolean))];
}

async function fetchFullCatalog() {
	const products = await fetchCrmProducts();
	if (!products.length) {
		// No se reemplaza el catálogo por uno vacío (p. ej. falta de permisos).
		return { ok: false, error: 'El CRM no devolvió productos de interacción: se mantiene el catálogo actual.' };
	}
	const descriptionsByProductId = {};

	const BATCH_SIZE = 5;
	for (let i = 0; i < products.length; i += BATCH_SIZE) {
		const batch = products.slice(i, i + BATCH_SIZE);
		await Promise.all(
			batch.map(async (prod) => {
				try {
					descriptionsByProductId[prod.id] = await fetchCrmDescriptions(prod.id);
				} catch (err) {
					console.warn(`Speecher: error al traer descripciones para producto ${prod.name}`, err);
					// Sin entrada: se conservan las descripciones que ya había para ese producto.
				}
			})
		);
	}

	return {
		ok: true,
		products,
		descriptionsByProductId,
		timestamp: new Date().toISOString(),
	};
}

const CATALOG_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

// Una sola sincronización a la vez: varios pedidos simultáneos comparten la misma.
let catalogSyncInFlight = null;
function fetchFullCatalogOnce() {
	if (!catalogSyncInFlight) {
		catalogSyncInFlight = fetchFullCatalog().finally(() => { catalogSyncInFlight = null; });
	}
	return catalogSyncInFlight;
}

async function checkBackgroundCatalogSync() {
	if (!runtimeReady()) return;
	try {
		chrome.storage.local.get(['bap_catalog'], async (data) => {
			const catalog = data?.bap_catalog;
			const lastSync = catalog?.lastSyncedAt ? Date.parse(catalog.lastSyncedAt) : 0;
			if (!lastSync || (Date.now() - lastSync > CATALOG_SYNC_INTERVAL_MS)) {
				const full = await fetchFullCatalogOnce();
				if (full?.ok) {
					safeSendMessage({
						type: 'BAP_CATALOG_SYNC_RESULT',
						payload: full,
					});
				}
			}
		});
	} catch (e) {
		console.debug('Speecher: background catalog sync error', e);
	}
}

// Una vez por carga de la página (antes se programaba con cada mensaje recibido).
setTimeout(() => {
	safeRun(checkBackgroundCatalogSync);
}, 6000);
