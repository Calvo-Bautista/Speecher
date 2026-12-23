export const CONNECT_SELECTORS = {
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

export const LAST_CLIENT_DOC_KEY = 'speecherLastClientDoc';

// Cargas del popup sin confirmar (una clave por carga, en memoria de sesión).
export const MANUAL_LOAD_PREFIX = 'speecherManualLoad:';
export const MANUAL_LOAD_TIMEOUT_MS = 90 * 1000;
export const MANUAL_LOAD_KEEP_MS = 2 * 60 * 60 * 1000;

export const SECURITY_CONFIG = {
	// Keep hostnames strict and explicit in production.
	allowedConnectHosts: ['.my.connect.aws', '.amazonaws.com'],
	allowedCrmHosts: ['supervielle.crm.dynamics.com'],
	retentionMs: 2 * 60 * 1000,
	maxTranscriptChars: 5000,
	// Último documento de cliente visto en Connect (sólo uno, en memoria de sesión).
	lastClientDocMs: 2 * 60 * 60 * 1000,
};

export const AUTOMATION_CONFIG = {
	autoSaveEnabled: false,
	autoSaveDelayMs: 2000,
};

export const CRM_SELECTORS = {
	modalHeader: ['h2', '.modal-title'],
	fields: {
		origen: [
			'[aria-label="Origen"] input',
			'[name="origen"] input',
			'[name="origen"]',
		],
		producto: [
			'[aria-label="Producto"] input',
			'[name="producto"] input',
			'[name="producto"]',
		],
		motivo: [
			'[aria-label="Motivo"] input',
			'[name="motivo"] input',
			'[name="motivo"]',
		],
		plataforma: [
			'[aria-label="Plataforma"] input',
			'[name="plataforma"] input',
			'[name="plataforma"]',
		],
		descripcion: [
			'[aria-label="Descripcion"] input',
			'[name="descripcion"] input',
			'[name="descripcion"]',
		],
		exposicion: [
			'textarea[aria-label="Exposicion del cliente"]',
			'textarea[name="exposicionCliente"]',
		],
	},
	saveButton: [
		'button[aria-label="Guardar y cerrar"]',
		'button[data-testid="save-and-close"]',
		'button',
	],
};

export const PRODUCT_KEYWORDS = [
	{
		product: 'Tarjeta de Credito',
		patterns: ['credito', 'visa', 'master', 'limite', 'resumen', 'consumo'],
	},
	{
		product: 'Tarjeta de Debito',
		patterns: ['debito', 'cajero', 'extraccion', 'banelco'],
	},
	{
		product: 'Caja de Ahorro',
		patterns: ['caja de ahorro', 'cbu', 'alias', 'transferencia', 'cuenta'],
	},
	{
		product: 'Prestamo Personal',
		patterns: ['prestamo personal', 'cuota', 'simulacion'],
	},
	{
		product: 'Prestamo Prendario',
		patterns: ['prendario', 'auto', 'vehiculo'],
	},
	{ product: 'Prestamo', patterns: ['prestamo', 'deuda', 'financiacion'] },
];

export const MOTIVO_KEYWORDS = [
	{ motivo: 'Reclamo', patterns: ['reclamo', 'queja', 'disconformidad'] },
	{
		motivo: 'Gestion',
		patterns: ['tramite', 'gestionar', 'solicito', 'solicitar'],
	},
	{
		motivo: 'Consulta-Asesoramiento',
		patterns: ['consulta', 'quiero saber', 'informacion', 'asesoramiento'],
	},
];

export const DESCRIPCION_KEYWORDS = [
	{
		descripcion: 'Bloqueo',
		patterns: ['bloqueo', 'bloquear', 'robada', 'perdida', 'clonada'],
	},
	{ descripcion: 'Alta', patterns: ['alta', 'habilitar', 'activar'] },
	{ descripcion: 'Baja', patterns: ['baja', 'cancelar', 'dar de baja'] },
	{ descripcion: 'Estado', patterns: ['estado', 'seguimiento', 'como va'] },
	{ descripcion: 'Mora', patterns: ['mora', 'vencida', 'atraso', 'deuda'] },
	{
		descripcion: 'Repacto',
		patterns: ['repacto', 'refinanciacion', 'plan de pago'],
	},
	{
		descripcion: 'Reimpresion',
		patterns: ['reimpresion', 'reimprimir', 'nuevo plastico'],
	},
];
