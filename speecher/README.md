# Speecher 6.14.0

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
    │   │   ├── connect-doc.js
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

El popup permite seleccionar el producto, elegir la descripción y cargar la exposición del cliente. Mantiene el orden de descripciones por frecuencia de uso diaria.

- **Cliente:** arriba del formulario se muestra el **documento** (DNI, LC o LE) del cliente que está en pantalla en Amazon Connect (título del perfil, `h2.attribute-section-title`, p.ej. "LC 1234567 | NOMBRE | APELLIDO") y el nombre del cliente de Dynamics (Cuenta) cuyo **Número de Documento** (`spv_identificationnumber`) es ese número. La interacción se carga sobre esa cuenta.
  - Si no se ve ningún documento, o se ven dos distintos (chats en paralelo, varias pestañas), no se carga.
  - Si en el CRM no hay una cuenta activa con ese número, o hay más de una, no se carga.
  - Al apretar **Cargar en CRM** se vuelve a leer Connect: si ahora se ve **otro** cliente, se cancela. Si el chat se cerró, se carga sobre el que se mostró.
  - **Chat ya cerrado:** si no hay ningún cliente a la vista, se usa el **último cliente abierto** en Connect (recuadro naranja, con hace cuánto se vio). Vale por 2 horas.
  - **Ingresar documento:** permite escribir el número a mano (con o sin puntos) y buscarlo; tiene prioridad sobre Connect. **Usar Connect** vuelve a tomarlo de la pantalla.
  - El campo se puede cambiar con `speecherCrmMapping.customerDocumentEntity` / `customerDocumentAttribute`.
- **Cargar en CRM:** crea la interacción por la **Web API** de Dynamics (como Refi/Reestru/Préstamos), con Producto, Descripción, Motivo Consulta-Asesoramiento, Origen Chat, Plataforma Comercial y la exposición escrita. Ya no hace falta abrir el formulario de interacción.
  - **En segundo plano:** el popup se cierra al instante y la carga sigue sola (`background-load.js`). Al terminar aparece un aviso **verde** (se cargó) o **rojo** (qué falló) en la pestaña de Connect o Dynamics que se esté mirando; el rojo queda hasta cerrarlo. En otra pestaña o con Chrome sin foco, llega como notificación del sistema, sin nombre ni documento.
  - **Si falla:** al abrir el popup se puede **Recuperar** lo escrito (con el cliente de esa carga) o **Descartar**. Si no se sabe si llegó a crearse, el aviso pide revisar Dynamics antes de reintentar.

- **Producto:** se puede escribir el código (`tc`, `ca`…) o parte del nombre (`masc`, `plazo fijo`); aparece una lista de coincidencias para elegir con clic o con las flechas y Enter. Si lo escrito coincide con un solo producto, se usa ese.
- **Sincronizar catálogo con CRM (↻):** trae los productos de la vista **Productos de Interacciones** de Dynamics (la que usa el campo Producto del formulario de creación rápida de interacción: activos con Interacción = Sí, de cualquier tipo bancario) y sus descripciones. También corre sola una vez por día al abrir Dynamics.
  - Los productos nuevos reciben un **código automático** (en la lista **?** figuran como "código automático"); los que se desactivan en el CRM salen de la lista.
  - Los códigos son estables: un producto renombrado (por ejemplo "Seguro _ Hogar" → "Seguro | Hogar") conserva su código, y un código nunca pasa a otro producto.
  - Si dos productos activos se llaman igual, se usa el de Banca Individuos.
  - Si el CRM no devuelve productos (por ejemplo, por permisos), se mantiene el catálogo actual. Los datos del CRM se validan antes de guardarse.
- **Exportar a data.js:** genera el catálogo actual para actualizar la base inicial de la extensión.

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


## Speeches editables desde Power Apps (6.14.0)

Los textos de Refinanciación y Reestructuración (ofrecimiento y venta) salen de plantillas con marcadores como `{cuota}` o `{nombre}`, definidas en `modules/finance/speech-templates.js`. Si existe la tabla **Speech** en Dataverse, Speecher toma de ahí los textos activos (leídos desde la pestaña de Dynamics con la sesión del asesor) y si no, usa los de siempre. Un marcador que no existe en el catálogo sale como `[FALTA: marcador]`.

Cómo crear la tabla, la app y los permisos, y la lista de marcadores: [`docs/powerapps/README.md`](../docs/powerapps/README.md).

## Confirmar plan en CRM (6.6.0)

En la fase **Venta** de Refinanciación y Reestructuración hay una tarjeta **Confirmar plan en CRM**. Con la ficha del cliente (Contacto) abierta en Dynamics:

1. Generá el speech de venta (si no está generado, se genera solo).
2. Elegí la **Descripción** y el **Motivo** de la interacción (la exposición se arma sola, se puede editar).
3. **Confirmar plan y cargar en CRM** valida todo contra el CRM (dry-run) y muestra un resumen con el cliente de CRM vs. el de Emerix y los avisos.
4. Al aceptar se crea, vía Web API de Dataverse:
   - la **oportunidad** con los mismos campos que la creación rápida: Cliente, Segmento (el del cliente), Producto (Refinanciación / Reestructuración), Monto ofertado (deuda total) y Fecha estimada de cierre (**7 días hábiles contando hoy**: sin sábados, domingos ni feriados nacionales, según la API de [ArgentinaDatos](https://argentinadatos.com/docs/operations/get-feriados.html) del año en curso — y del siguiente si el plazo cruza de año —; los feriados se guardan en caché una semana y, si la API no responde, se cuentan sólo los días de semana y el diálogo de confirmación lo avisa; el cálculo queda en la consola del dashboard con el prefijo `[Speecher feriados]`);
   - la **interacción** (Cliente, Producto, Descripción, Plataforma Comercial, Motivo, Origen Chat) con la **Exposición vacía**, y el **speech completo como nota "speech"** en su escala de tiempo, igual que la carga manual.

En **Préstamos** hay una tarjeta **Cargar interacción en CRM** que crea sólo la interacción (Producto Préstamos, Descripción Alta, Motivo Consulta-Asesoramiento, Exposición vacía) con el speech como nota "speech". La oportunidad del préstamo se sigue cargando a mano.

Las llamadas las hace `modules/crm/content/crm-api.js` dentro de la pestaña de Dynamics, usando la sesión del usuario (sin tokens). Los nombres de entidades y campos se descubren por metadatos.

Controles sobre el cliente (6.9.0):

- Speecher busca el cliente en **todas** las pestañas de Dynamics. Si hay clientes distintos abiertos, pide elegir sobre cuál cargar en lugar de tomar la pestaña más reciente.
- El cliente elegido queda **fijado**: la validación y la carga usan sólo ese cliente; si no se puede leer, la carga se cancela (no se prueba con otro registro de la página).
- Si el nombre de Emerix no coincide con el del CRM (se exigen al menos dos palabras en común), se pide una segunda confirmación. Si no hay nombre de Emerix, el diálogo lo avisa.
- El control de duplicados es por **operación y cliente**: reintentar con el mismo cliente no duplica la oportunidad, y atender a otro cliente sin "Limpiar" sí la crea. "Limpiar" / **Nueva operación** inicia una operación nueva sólo si se confirma el borrado.

Si algún campo del CRM no se detecta bien, se puede forzar en `chrome.storage.local` → `speecherCrmMapping`:

```js
chrome.storage.local.set({ speecherCrmMapping: {
  interactionEntity: 'spv_interaction',
  internalNotesAttribute: 'spv_internalnotes',
  customerDocumentEntity: 'account',
  customerDocumentAttribute: 'spv_identificationnumber',
  interactionExtraFields: { /* campo: valor o nombre a buscar */ },
  opportunityExtraFields: { /* campo: valor o nombre a buscar */ }
}});
```

## Privacidad

Desde la 6.7.0 Speecher **no guarda historial** de clientes ni de operaciones: se eliminó el módulo Historial y, al actualizar, se borran los registros que hubieran quedado de versiones anteriores (`bap_daily_log`, `speecherHistory`).

Desde la 6.9.0 **no guarda datos de clientes en disco**:

- Los datos de la operación en curso (Refinanciación, Reestructuración y Préstamos) y el control de duplicados se guardan en `chrome.storage.session`: viven sólo en memoria, se borran al cerrar el navegador y vencen a las 8 horas.
- Los speeches generados no se guardan: se vuelven a generar a partir de los datos.
- Al actualizar se borra lo que versiones anteriores hubieran dejado en disco (`speechFinanceState`, `speecherPrestamosState`, `speecherCrmPlanLoads`).
- Para poder cargar la interacción después de cerrar el chat, se recuerda sólo el **último** documento de cliente visto en Connect (tipo y número, sin nombre), en `chrome.storage.session`: se reemplaza con el siguiente, se borra al cerrar el navegador y se ignora pasadas 2 horas. No se arma historial.
- Una carga del popup se guarda en `chrome.storage.session` sólo hasta que Dynamics la confirma. Si falla, queda para recuperarla hasta que se reintenta, se descarta, pasan 2 horas (se elimina al abrir el popup) o se cierra el navegador.
- En disco (`chrome.storage.local`) quedan sólo datos sin información de clientes: catálogo de productos, estadísticas de uso de descripciones, feriados, módulo abierto e identificadores aleatorios de operación.

Con el chat de Amazon Connect:

- Sólo se lee la conversación visible; si hay más de una visible, no se toma ninguna.
- Lo que se infiere del chat no se escribe solo en Dynamics: al abrir una interacción aparece una **sugerencia** con la clasificación y la exposición, y sólo se completa el formulario con **Completar formulario**. Lo cargado desde el popup se crea por API, sin pasar por el formulario.
- La sugerencia aparece sólo en el formulario de Interacción, no en otras creaciones rápidas.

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
