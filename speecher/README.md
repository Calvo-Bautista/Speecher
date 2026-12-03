# Speecher 6.8.0

Speecher es una extensión local de Chrome/Edge que unifica en una sola herramienta:

> Desde la versión 6.5.1 el `manifest.json` incluye una clave pública fija para mantener estable el ID de la extensión y conservar `chrome.storage.local` entre versiones cargadas como extensión descomprimida.

- **Carga de interacciones CRM** desde el popup principal.
- **Refinanciación**.
- **Reestructuración**.
- **Préstamos** con importación desde LoanSimulator.

## Identidad y flujo principal

Toda la extensión se presenta como **Speecher** y utiliza la misma identidad visual bordó/rojo, gris oscuro y fondos claros.

Al hacer clic en el ícono de Speecher se abre el popup de **Carga de interacción CRM**. Desde allí se puede cargar la interacción o usar **Abrir Speecher** para abrir el dashboard completo en una pestaña propia.

## Arquitectura modular

```text
speecher/
├── app.html
├── background.js
├── manifest.json
├── README.md
└── modules/
    ├── crm/
    │   ├── background.js
    │   ├── config.js
    │   ├── content/
    │   │   ├── connect.js
    │   │   └── crm.js
    │   └── popup/
    │       ├── data.js
    │       ├── popup.css
    │       ├── popup.html
    │       ├── popup.js
    │       └── store.js
    ├── finance/
    │   └── finance.js
    ├── prestamos/
    │   ├── prestamos.css
    │   └── prestamos.js
    └── shell/
        └── app-shell.js
```

Cada módulo mantiene responsabilidades separadas. La carga CRM no comparte lógica de formulario con Refi/Reestru/Préstamos.

## Carga CRM

El popup permite seleccionar el producto mediante código, elegir la descripción y cargar la exposición del cliente. Mantiene el orden de descripciones por frecuencia de uso diaria.

## Préstamos

La pestaña **Préstamos** importa información del LoanSimulator de Dynamics CRM y la adapta al flujo del dashboard de Speecher:

1. Abrir/simular el préstamo en Dynamics CRM.
2. Usar **Importar desde simulador de préstamo**.
3. Speecher intenta importar monto total, cantidad de cuotas, valor de primera cuota/cuota, vencimiento, TNA, CFTEA/CFT y TEA.
4. Al avanzar a **Cuenta a Acreditar**, volver a usar **Importar** permite capturar el número seleccionado del dropdown `CA $ ...`.
5. La cuenta importada se carga como caja de ahorro para débito y cuenta de acreditación, manteniendo ambos campos editables.
6. El usuario puede **Generar**, **Copiar**, **Insertar** en Amazon Connect o **Exportar Word**.

El estado del formulario de Préstamos se guarda separado de Refi/Reestru y de la carga CRM.


## Refinanciación y Reestructuración

El nombre del cliente se importa desde el título de Emerix. En Refinanciación se contemplan tanto el título legacy `#tituloPagina_lblTitulo` como el actual `#Simulador_tituloPagina_lblTitulo`, incluyendo formatos del tipo `Refi. Human Chat Validada. ID: ... - APELLIDO, NOMBRE`.

Los únicos datos indicados como manuales son:

- **Refinanciación:** Número de cuenta de la tarjeta de crédito y Caja de ahorro c/subcuenta, cuando correspondan.
- **Reestructuración:** fecha de alta de préstamos, Número de cuenta de la tarjeta de crédito, Caja de ahorro y Subcuenta, cuando correspondan.

En Reestructuración, el monto total de financiación se importa desde:

```css
#Simulador_TXT_NETO_REFINANCIAR_text
```


## Confirmar plan en CRM (6.6.0)

En la fase **Venta** de Refinanciación y Reestructuración hay una tarjeta **Confirmar plan en CRM**. Con la ficha del cliente (Contacto) abierta en Dynamics:

1. Generá el speech de venta (si no está generado, se genera solo).
2. Elegí la **Descripción** y el **Motivo** de la interacción (la exposición se arma sola, se puede editar).
3. **Confirmar plan y cargar en CRM** valida todo contra el CRM (dry-run) y muestra un resumen con el cliente de CRM vs. el de Emerix y los avisos.
4. Al aceptar se crea, vía Web API de Dataverse:
   - la **oportunidad** con los mismos campos que la creación rápida: Cliente, Segmento (el del cliente), Producto (Refinanciación / Reestructuración), Monto ofertado (deuda total) y Fecha estimada de cierre (**7 días hábiles contando hoy**: sin sábados, domingos ni feriados nacionales, según la API de [ArgentinaDatos](https://argentinadatos.com/docs/operations/get-feriados.html) del año en curso — y del siguiente si el plazo cruza de año —; los feriados se guardan en caché una semana y, si la API no responde, se cuentan sólo los días de semana y el diálogo de confirmación lo avisa; el cálculo queda en la consola del dashboard con el prefijo `[Speecher feriados]`);
   - la **interacción** (Cliente, Producto, Descripción, Plataforma Comercial, Motivo, Origen Chat) con la **Exposición vacía**, y el **speech completo como nota "speech"** en su escala de tiempo, igual que la carga manual.

En **Préstamos** hay una tarjeta **Cargar interacción en CRM** que crea sólo la interacción (Producto Préstamos, Descripción Alta, Motivo Consulta-Asesoramiento, Exposición vacía) con el speech como nota "speech". La oportunidad del préstamo se sigue cargando a mano.

Las llamadas las hace `modules/crm/content/crm-api.js` dentro de la pestaña de Dynamics, usando la sesión del usuario (sin tokens). Los nombres de entidades y campos se descubren por metadatos. Reintentar la misma operación no duplica la oportunidad; **Nueva operación** habilita una nueva carga.

Si algún campo del CRM no se detecta bien, se puede forzar en `chrome.storage.local` → `speecherCrmMapping`:

```js
chrome.storage.local.set({ speecherCrmMapping: {
  interactionEntity: 'spv_interaction',
  internalNotesAttribute: 'spv_internalnotes',
  interactionExtraFields: { /* campo: valor o nombre a buscar */ },
  opportunityExtraFields: { /* campo: valor o nombre a buscar */ }
}});
```

## Privacidad

Desde la 6.7.0 Speecher **no guarda historial** de clientes ni de operaciones: se eliminó el módulo Historial y, al actualizar, se borran los registros que hubieran quedado de versiones anteriores (`bap_daily_log`, `speecherHistory`).

La extensión funciona localmente y no envía datos de clientes a servidores externos propios.

## Instalación

1. Abrir `chrome://extensions`.
2. Activar **Modo desarrollador**.
3. Elegir **Cargar extensión sin empaquetar**.
4. Seleccionar la carpeta `speecher`.



## Actualizaciones 6.5.0

- Nuevo acceso **Actualizaciones** en la parte inferior del sidebar.
- Incluye un tutorial local en video con el proceso para cargar la extensión.
- Botón **Descargar última versión** que abre `https://github.com/Calvo-Bautista/Speecher/archive/refs/heads/main.zip`.
- El módulo está aislado en `modules/updates/` y no modifica la lógica de Refi, Reestru, Préstamos ni CRM.

## Hotfix 6.4.1
- Corregido el nombre del cliente en Refinanciación cuando Emerix muestra títulos como `Refinanciaciones - Nueva Human Chat - APELLIDO, NOMBRE`.
