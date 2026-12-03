// Service worker raíz. Cada integración registra sus listeners dentro de su propio módulo.
import './modules/crm/background.js';

// Speecher no guarda historial de clientes: se eliminan los registros que
// hayan quedado de versiones anteriores (interacciones y operaciones).
const LEGACY_HISTORY_KEYS = ['bap_daily_log', 'speecherHistory'];
chrome.storage.local.remove(LEGACY_HISTORY_KEYS);
