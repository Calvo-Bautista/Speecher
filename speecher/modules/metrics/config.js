// Configuración del módulo de Métricas en Vivo de Amazon Connect

export const METRICS_CONFIG = {
  storageKey: 'spv_connect_metrics',
  widgetStateKey: 'spv_metrics_widget_minimized',
  
  // URL del reporte de métricas en tiempo real
  dashboardReportUrl: 'https://spv-ivr-prod-sso.my.connect.aws/analytics-dashboards?reportArn=arn:aws:connect:us-east-1:470831212045:instance/21ee8f32-627a-42a3-ba9f-6949f7efe105/report/f88c70d7-c433-4047-a64e-9ecad1715d8b',
  
  // Intervalo de actualización automática en segundo plano (2 minutos)
  refreshIntervalMs: 120000,
  
  // Umbral para considerar que los datos están desactualizados (5 minutos)
  staleThresholdMs: 300000,
  
  // Tiempo máximo de espera para que cargue el iframe en background
  iframeTimeoutMs: 30000
};

