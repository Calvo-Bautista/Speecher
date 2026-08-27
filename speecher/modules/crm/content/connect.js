const CONNECT_SELECTORS = {
	transcriptContainer: [
		'[data-testid="chat-transcript"]',
		'.chat-transcript',
		'.transcript',
		'[role="log"]',
	],
	messageRows: [
		'[data-testid="message-row"]',
		'.message-row',
		'.message',
		'[role="listitem"]',
	],
};

let lastTranscriptFingerprint = '';

function queryFirst(selectors, root = document) {
	for (const selector of selectors) {
		const node = root.querySelector(selector);
		if (node) return node;
	}
	return null;
}

function queryAll(selectors, root = document) {
	for (const selector of selectors) {
		const nodes = root.querySelectorAll(selector);
		if (nodes.length > 0) return Array.from(nodes);
	}
	return [];
}

function extractTranscript() {
	const container = queryFirst(CONNECT_SELECTORS.transcriptContainer);
	if (!container) return '';

	const rows = queryAll(CONNECT_SELECTORS.messageRows, container);
	if (rows.length === 0) {
		return container.innerText?.trim() || '';
	}

	return rows
		.map((row) => row.innerText?.trim())
		.filter(Boolean)
		.join('\n');
}

function fingerprint(text) {
	const length = text.length;
	const tail = text.slice(-120);
	return `${length}:${tail}`;
}

function syncTranscript() {
	const transcript = extractTranscript();
	if (!transcript) return;

	const fp = fingerprint(transcript);
	if (fp === lastTranscriptFingerprint) return;
	lastTranscriptFingerprint = fp;

	chrome.runtime.sendMessage({
		type: 'BAP_CONNECT_TRANSCRIPT_UPDATED',
		payload: { transcript },
	});
}

const observer = new MutationObserver(() => {
	syncTranscript();
});

observer.observe(document.documentElement, {
	childList: true,
	subtree: true,
	characterData: true,
});

setInterval(syncTranscript, 2500);
syncTranscript();

// ── Listener para acciones desde el popup ────────────────────────
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (message?.type === 'BAP_CLICK_EXTERNAL_CRM_LINK') {
		// Buscamos el ícono "external" que pasaste. 
		// Usamos selectores parciales por si la clase cambia su hash final (ej: _h11ix_y1ugs_355)
		const icon = document.querySelector('span[class*="awsui_name-external_"]');
		if (icon) {
			// En interfaces complejas como Connect, un simple .click() puede fallar. 
			// Buscamos el contenedor más probable y simulamos un evento de mouse completo.
			const clickTarget = icon.closest('a') || icon.closest('button') || icon.closest('span[class*="awsui_icon-wrapper"]') || icon;
			
			const events = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
			events.forEach(eventType => {
				clickTarget.dispatchEvent(new MouseEvent(eventType, {
					bubbles: true,
					cancelable: true,
					view: window,
					buttons: 1
				}));
			});
			
			sendResponse({ ok: true, clicked: true });
		} else {
			sendResponse({ ok: false, clicked: false });
		}
		return true;
	}
});
