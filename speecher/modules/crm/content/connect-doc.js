// Speecher · recuerda el ÚLTIMO documento de cliente que se vio en Connect.
//
// Corre en todos los frames de Amazon Connect y mira sólo el título del perfil
// del cliente (h2.attribute-section-title: "DNI 12345678 | NOMBRE | APELLIDO").
// Le pasa al service worker el documento visible para que el popup pueda
// cargar la interacción aunque el chat ya se haya cerrado. No guarda historial:
// el service worker conserva sólo el último, en memoria de sesión.
(() => {
	if (globalThis.__speecherConnectDocLoaded) return;
	globalThis.__speecherConnectDocLoaded = true;

	const DOC = /^\s*(DNI|LC|LE|CI|DU)\s*:?\s*(\d{1,2}\.?\d{3}\.?\d{3}|\d{6})\s*(\||$)/i;
	const CHAT = '[role="log"], [data-testid="chat-transcript"], .chat-transcript, .transcript, textarea, [contenteditable="true"], input';
	const REFRESH_MS = 60 * 1000; // re-avisa si sigue a la vista, para que no venza

	let lastKey = '';
	let lastSentAt = 0;

	function visibleDocs() {
		if (!document.body || window.innerWidth === 0 || window.innerHeight === 0) return [];
		const found = new Map();
		document.querySelectorAll('h2.attribute-section-title').forEach((h) => {
			const m = String(h.textContent || '').match(DOC);
			if (!m || h.closest(CHAT) || h.getClientRects().length === 0) return;
			const numero = m[2].replace(/\./g, '');
			found.set(numero, { tipo: m[1].toUpperCase(), numero });
		});
		return [...found.values()];
	}

	function report() {
		let docs;
		try { docs = visibleDocs(); } catch (_e) { return; }
		if (docs.length !== 1) return; // ninguno o ambiguo: no se recuerda nada
		const key = `${docs[0].tipo} ${docs[0].numero}`;
		const now = Date.now();
		if (key === lastKey && now - lastSentAt < REFRESH_MS) return;
		lastKey = key;
		lastSentAt = now;
		try {
			chrome.runtime.sendMessage({ type: 'BAP_CONNECT_DOC_SEEN', payload: docs[0] }, () => void chrome.runtime.lastError);
		} catch (_e) { /* extensión recargada: se ignora */ }
	}

	setInterval(report, 3000);
	report();
})();
