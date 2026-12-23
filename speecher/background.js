// Service worker raíz. Cada integración registra sus listeners dentro de su propio módulo.
import './modules/crm/background.js';
import './modules/crm/background-load.js';

// Speecher no guarda datos de clientes en disco: se eliminan los registros que
// hayan quedado de versiones anteriores (historial, estado de las operaciones
// y control de duplicados). Desde la 6.9.0 ese estado vive en
// chrome.storage.session, que se borra al cerrar el navegador.
const LEGACY_LOCAL_KEYS = [
  'bap_daily_log',
  'speecherHistory',
  'speechFinanceState',
  'speecherPrestamosState',
  'speecherCrmPlanLoads'
];
chrome.storage.local.remove(LEGACY_LOCAL_KEYS);
