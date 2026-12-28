# Speeches editables desde Power Apps

Los textos de los speeches de **Refinanciación** y **Reestructuración** se pueden editar desde una app de Power Apps, sin sacar una versión nueva de Speecher. Los supervisores escriben el texto con **marcadores** (por ejemplo `{cuota}`) y Speecher los completa con los datos del plan de pagos importado de Emerix.

- La lista de marcadores (el **catálogo**) está en el código: `speecher/modules/finance/speech-templates.js`. Un marcador que no está en el catálogo sale como `[FALTA: marcador]` en el speech.
- Si Speecher no puede leer la tabla (no hay pestaña de Dynamics abierta, falta el permiso o la tabla no existe), usa los últimos textos que leyó, y si nunca leyó ninguno, los textos de siempre.
- Speecher vuelve a leer la tabla al abrirse, cada 10 minutos y cada vez que la pestaña de Speecher vuelve a tener el foco.

## Atajo para IT: crear la tabla con un script

Si no tenés permiso para crear tablas, alguien con rol **System Customizer** o **System Administrator** puede hacer los pasos 2 y 3 de una vez con [`crear-tabla-speech.js`](crear-tabla-speech.js):

1. Crear la solución (paso 1) o usar una existente, y poner su nombre único en `SOLUCION` al principio del script.
2. Abrir el CRM en Chrome o Edge, F12 → Console, pegar el script y Enter.

Crea la tabla con sus 4 columnas (con el prefijo del editor de esa solución), la publica y carga los 4 textos actuales. Si se corre de nuevo no duplica nada. Después faltan la app (paso 4) y los permisos (paso 5).

> No se entrega como solución importable (.zip) porque armarla a mano sin un entorno donde probarla tiene mucho riesgo de que falle al importar. El script usa la Web API documentada y Dataverse valida cada paso.

## 1. Crear la solución

1. Entrar a [make.powerapps.com](https://make.powerapps.com) y elegir el **mismo entorno que el CRM** (`supervielle.crm.dynamics.com`).
2. **Soluciones → Nueva solución**. Nombre: `Speecher`. Editor: usar el que tiene el prefijo **`spv`** (es el que ya usa el CRM para sus campos).
   - Si no podés usar ese editor y el prefijo queda distinto (por ejemplo `cr4a1_`), avisá el prefijo: hay que cambiarlo en Speecher (ver "Nombres distintos" más abajo).

## 2. Crear la tabla "Speech"

Dentro de la solución: **Nuevo → Tabla → Tabla**.

| Configuración | Valor |
|---|---|
| Nombre para mostrar | `Speech` |
| Nombre plural | `Speeches` |
| Nombre (lógico) | `spv_speech` |
| Columna principal | `Nombre` (la que crea sola) |

Columnas a agregar:

| Nombre para mostrar | Nombre lógico | Tipo | Detalle |
|---|---|---|---|
| Código | `spv_codigo` | Texto (una línea) | Requerido. Valores: `REFI_OFERTA`, `REFI_VENTA`, `REESTRU_OFERTA`, `REESTRU_VENTA`. Activar **Clave alternativa** sobre esta columna si querés evitar códigos repetidos. |
| Categoría | `spv_categoria` | Texto (una línea) | Informativa (Refinanciación / Reestructuración). |
| Texto | `spv_texto` | Texto (varias líneas) | **Longitud máxima: 20.000** (la de fábrica es 2.000 y el speech de Reestructuración tiene unos 2.500 caracteres). |
| Activo | `spv_activo` | Sí/No | Valor predeterminado: **Sí**. Speecher sólo usa filas activas. |

Si hay dos filas activas con el mismo código, Speecher usa la modificada más recientemente.

## 3. Cargar los textos actuales

En la tabla: **Importar → Importar datos desde Excel/CSV** y elegir [`speeches.csv`](speeches.csv). Asignar cada columna del archivo a la columna del mismo nombre. Son los mismos textos que genera Speecher hoy, ya con los marcadores puestos.

> Si el importador no reconoce "Sí" en la columna Activo, cambiarlo por "Yes" o marcar Activo a mano en las 4 filas.

## 4. Crear la app

Dentro de la solución: **Nuevo → Aplicación → Aplicación basada en modelo**. Nombre: `Speeches`.

1. Agregar la tabla **Speech** (vista "Speeches activos" y formulario principal).
2. En el formulario principal dejar: Nombre, Código, Categoría, Activo y Texto (darle al campo Texto el ancho completo y unas 20 filas de alto).
3. Recomendado: en la descripción de la columna Texto pegar el enlace a la lista de marcadores de esta página, para que se vea como ayuda al editar.
4. **Guardar → Publicar**.

## 5. Permisos

Crear dos roles de seguridad (Configuración avanzada → Seguridad → Roles de seguridad), o sumar estos permisos a roles existentes:

| Rol | Tabla Speech | App Speeches |
|---|---|---|
| Supervisor de speeches | Crear, Leer, Escribir (y Eliminar si corresponde), nivel Organización | Compartir la app con el rol |
| Asesor (el rol que ya tienen) | **Leer**, nivel Organización | No hace falta |

Los asesores necesitan **Leer** porque Speecher lee la tabla con la sesión de cada asesor. Sin ese permiso, Speecher usa los textos por defecto.

## Cómo escribir un texto

- `{cuota}` se reemplaza por el valor. Si el dato está vacío sale el texto por defecto de siempre (por ejemplo `XX` o `(VALOR CUOTA)`).
- `{#tarjetas} … {/tarjetas}` incluye ese pedazo de texto sólo si el cliente tiene tarjetas de crédito (sólo en `REESTRU_VENTA`).
- Un marcador mal escrito o que no existe para ese speech sale como `[FALTA: marcador]`, y al generar se avisa.
- `{productos}` arma la lista completa de préstamos, tarjetas y cuenta corriente: no se puede separar por producto.

## Marcadores disponibles

### Refinanciación · Ofrecimiento (`REFI_OFERTA`)

| Marcador | Qué es | De dónde sale |
|---|---|---|
| `{cuotas}` | Cantidad de cuotas | Simulador_TXT_CANT_CUOTAS_text / cntPautas_TXT_CANT_CUOTAS_text |
| `{cuota}` | Valor de la cuota | Simulador_TXT_CUOTA_text / cntPautas_TXT_CUOTA_text |
| `{cftea}` | CFTEA (%) | Simulador_txtCFT_text / cntPautas_txtCFT_text |
| `{dia_vencimiento}` | Día de vencimiento | Simulador_cbo_dia_venci / cntPautas_cbo_dia_venci |
| `{tna}` | TNA (%) | Simulador_TXT_TASA_text / cntPautas_TXT_TASA_text |
| `{ingresos}` | Ingresos del cliente | Simulador_txtIngresos_text / cntPautas_txtIngresos_text |

### Refinanciación · Venta (`REFI_VENTA`)

| Marcador | Qué es | De dónde sale |
|---|---|---|
| `{nombre}` | Nombre del cliente | Título de la página (Simulador_tituloPagina_lblTitulo) |
| `{cuotas}` | Cantidad de cuotas | Simulador_TXT_CANT_CUOTAS_text / cntPautas_TXT_CANT_CUOTAS_text |
| `{cuota}` | Valor de la cuota | Simulador_TXT_CUOTA_text / cntPautas_TXT_CUOTA_text |
| `{cftea}` | CFTEA (%) | Simulador_txtCFT_text / cntPautas_txtCFT_text |
| `{tna}` | TNA (%) | Simulador_TXT_TASA_text / cntPautas_TXT_TASA_text |
| `{ingresos}` | Ingresos del cliente | Simulador_txtIngresos_text / cntPautas_txtIngresos_text |
| `{dia_vencimiento}` | Día de vencimiento | Simulador_cbo_dia_venci / cntPautas_cbo_dia_venci |
| `{caja_ahorro}` | Caja de ahorro de débito | Simulador_CBO_CAJA_AHORRO |
| `{monto_total}` | Monto total (neto a refinanciar) | Simulador_TXT_NETO_REFINANCIAR_text / cntPautas_TXT_NETO_REFINANCIAR_text |
| `{primera_cuota}` | Primera cuota | Simulador_TXT_CUOTA_text (editable) |
| `{primer_vencimiento}` | Fecha del primer vencimiento | Simulador_TXT_FECHA_1_VENCIMIENTO / cntPautas_TXT_FECHA_1_VENCIMIENTO_dateInput_text |
| `{ultima_cuota_mes}` | Mes de la última cuota | calculado (primer vencimiento + cuotas) |
| `{ultima_cuota_anio}` | Año de la última cuota | calculado (primer vencimiento + cuotas) |
| `{productos}` | Lista de productos a refinanciar | grilla de productos marcados + datos manuales |

### Reestructuración · Ofrecimiento (`REESTRU_OFERTA`)

| Marcador | Qué es | De dónde sale |
|---|---|---|
| `{cuotas}` | Cantidad de cuotas | Simulador_TXT_CANT_CUOTAS_text |
| `{cuota}` | Valor de la cuota | Simulador_TXT_CUOTA_text |
| `{tna}` | TNA (%) | Simulador_TXT_TASA_text |
| `{cftea}` | CFTEA (%) | Simulador_txtCFT_text |

### Reestructuración · Venta (`REESTRU_VENTA`)

| Marcador | Qué es | De dónde sale |
|---|---|---|
| `{nombre}` | Nombre del cliente | Título de la página (Simulador_tituloPagina_lblTitulo) |
| `{cuotas}` | Cantidad de cuotas | Simulador_TXT_CANT_CUOTAS_text |
| `{cuota}` | Valor de la cuota | Simulador_TXT_CUOTA_text |
| `{tna}` | TNA (%) | Simulador_TXT_TASA_text |
| `{cftea}` | CFTEA (%) | Simulador_txtCFT_text |
| `{dia_vencimiento}` | Día de vencimiento | calculado (día del primer vencimiento) |
| `{monto_total}` | Monto total de la financiación | Simulador_TXT_NETO_REFINANCIAR_text |
| `{primera_cuota}` | Primera cuota | Simulador_TXT_CUOTA_text (editable) |
| `{primer_vencimiento}` | Fecha del primer vencimiento | Simulador_TXT_FECHA_1_VENCIMIENTO |
| `{caja_ahorro}` | Caja de ahorro de débito | manual |
| `{subcuenta}` | Subcuenta | manual |
| `{productos}` | Lista de productos a reestructurar | grilla de cuentas (deuda actualizada) + datos manuales |
| `{#tarjetas} … {/tarjetas}` | Condición: incluye tarjetas de crédito | Visa o Mastercard cargadas |

## Agregar un campo nuevo de Emerix

Hoy el catálogo está en el código. Para sumar un marcador:

1. Si el dato ya está en el formulario de Speecher, alcanza con agregar una entrada en `CAMPOS` de `speech-templates.js`.
2. Si no, primero hay que leerlo de Emerix en `importFromEmerix` / `importReestruFromEmerix` (`finance.js`), usando el id del casillero del simulador (en Emerix: clic derecho sobre el campo → Inspeccionar → atributo `id`), y guardarlo en un campo del formulario.
3. Sacar una versión nueva de Speecher. Recién ahí el supervisor puede usar el marcador en Power Apps.

## Nombres distintos

Si la tabla o las columnas quedaron con otro prefijo, se pueden indicar en `chrome.storage.local` con la clave `speecherSpeechTable`:

```json
{ "entity": "cr4a1_speech", "codigo": "cr4a1_codigo", "texto": "cr4a1_texto", "activo": "cr4a1_activo" }
```

Lo más simple es avisar el prefijo y cambiar los valores por defecto en `modules/crm/content/crm-api.js`.
