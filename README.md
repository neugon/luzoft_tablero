# Executive 360 (Luzoft)

Tableros por área para ERPNext v16. **Cada cifra se puede tocar** y abre el reporte *Tablero Detalle* con
los documentos que la forman, usando las mismas consultas del tablero, así que el total siempre cuadra.

| Tablero | Ruta | Para quién |
|---|---|---|
| Portada | `/app/executive-360` | Muestra solo los tableros que el usuario puede ver |
| Gerencia | `/app/tablero-gerencial` | Ventas, utilidad, segmentos, ciclo de efectivo, rentabilidad, cartera y flujo de caja |
| Ventas | `/app/e360-ventas` | "Mi tablero" del vendedor: meta, ritmo, cotizaciones, cartera, clientes por recuperar y comisión |
| Logística | `/app/e360-logistica` | Cola de despachos, traslados, recepciones, guías, heatmap y tiempos de despacho |
| Bodega | `/app/e360-bodega` | Igual que Logística (como en NexControl), con el aviso "No despachar sin pago" y el mapa de bodegas |
| Compras | `/app/e360-compras` | Centro de Compras: qué pedir hoy, a quién y cuánto; arma órdenes de compra en borrador |

## Navegación (v0.17)

Cada tablero tiene una **barra lateral con grupos** (Principal, Comercial, Compras, Inventario, Cartera,
Contabilidad, Centros de Costo, Cierre, Maestros, Herramientas, CRM, Sistema). Al tocar un grupo se abre su
lista de opciones:

- **Tableros propios** (Dashboard, Dashboard x Vendedor, Logística, Sucursales, Capital, Flujo, Excepciones)
  se abren como pestañas dentro del mismo tablero.
- **Todo lo demás abre la pantalla nativa de ERPNext**: listas (Cotizaciones, Facturas, Órdenes de Compra…),
  reportes estándar (Sales Analytics, Gross Profit por vendedor o cliente, Stock Ageing, Budget Variance,
  Financial Ratios…) y formularios (Conciliación bancaria, Mi Empresa). La app no crea doctypes ni reportes
  para lo que ERPNext ya tiene; "Atrás" regresa al tablero.
- Las opciones marcadas **Pronto** son las que ERPNext no trae (por ejemplo Integridad DIAN o Stock
  Negativo); muestran qué van a hacer.
- Cada perfil ve su propio menú: Gerencia el completo, Logística y Bodega el de su equipo, Compras el del
  analista de compras. Lo que el usuario no puede leer no aparece.

## Aprobaciones de Gerencia

Botón **Aprobaciones** en el Tablero Gerencial (con contador de pendientes). Se enciende en
*Configuracion Tablero → Aprobaciones de Gerencia* (viene **apagado**). Con las reglas encendidas, una
cotización, orden o factura de venta no se puede enviar si alguna línea:

| Tipo | Regla |
|---|---|
| Venta bajo costo | precio neto menor que el costo (valoración de la bodega de la línea) |
| Margen | precio por debajo del piso = el mayor entre costo / (1 − margen mínimo) y costo × (1 + piso de la categoría) |
| Precio cotizado | precio más de X % por debajo de la lista de precios |

El vendedor toca **Solicitar autorización**, escribe el motivo y Gerencia recibe el aviso. Desde la bandeja ve
pérdida, utilidad, diferencia frente a lista e impacto al piso por línea, y aprueba o rechaza (el rechazo
lleva comentario). La aprobación queda ligada a las líneas y precios: si el vendedor los cambia, hay que pedir
de nuevo. Una aprobación vale también para la orden y la factura que salen de esa cotización (mismas líneas y
precios) durante los días de vigencia. Todo queda en el DocType **Autorizacion E360** (historial y auditoría).

## Actualizaciones y caché del navegador

Desde la v0.4.1 los archivos JS y CSS de la app se cargan con `?v=<versión>`, así que cada usuario recibe
los archivos nuevos en cuanto se actualiza la app, sin tener que limpiar la caché del navegador.

## Instalación

```bash
bench get-app https://github.com/<org>/luzoft_tablero
bench --site <sitio> install-app luzoft_tablero
```

En Frappe Cloud: agrega la app al bench desde GitHub, haz Deploy, actualiza el sitio e instala la app.
El nombre técnico es `luzoft_tablero`; el nombre visible es **Executive 360**.

## Quién ve qué

- Cada tablero es una Página con sus roles por defecto (System Manager ve todo).
- Para usar los roles propios de cada cuenta: **Permisos de rol para página y reporte** (Role Permission for
  Page and Report) y agrega el rol a la página del tablero.
- Roles que crea la app: `E360 Gerencia`, `E360 Ventas`, `E360 Bodega`, `E360 Logística`, `E360 Compras`.
- En Ventas, cada vendedor solo ve lo suyo, también en el detalle. Los roles de *Configuracion Tablero →
  Roles que ven a todos los vendedores* pueden escoger cualquier vendedor o todo el equipo.
- El vendedor de un usuario sale del Empleado ligado al Vendedor, del campo **Usuario (Executive 360)** en la
  ficha del Vendedor o de que el nombre completo coincida.

## Configuración (por cuenta, sin tocar código)

| Dónde | Qué |
|---|---|
| **Configuracion Tablero** | Empresa, sede (centro de costo o sucursal), margen mínimo, descuento alto, tasas de comisión por lista de precios, umbrales de logística, política de compras (meses de cobertura, tiempo de entrega por defecto, listas para ver margen) y CSS global opcional. |
| **Segmento Comercial** | Segmentos con color y orden. Por defecto el segmento es el Canal de venta de la factura (se crea uno por canal); en Configuracion Tablero se puede cambiar a la ficha del Vendedor. |
| **Meta Tablero** | Meta mensual de la empresa, de un segmento o de un vendedor. |

## Criterios de cálculo

- **Venta**: líneas de facturas de venta enviadas, sin IVA y netas de notas crédito.
- **Costo**: costo de salida de inventario de la línea (o el de su nota de entrega).
- **Cartera y cuentas por pagar**: saldo abierto por documento según el Payment Ledger, con su vencimiento real.
- **Logística**: orden de venta → nota de entrega en borrador (preparar/serializar) → nota de entrega enviada
  (despacho). "Sin pago" = contado y el anticipo no cubre el total.
- **Compras**: velocidad = 50% última semana + 30% último mes + 20% últimos 3 meses (salidas reales por venta).
  Mínimo = el mayor entre el nivel de reorden del artículo y velocidad × 30 × meses de cobertura.
  Sugerencia = mínimo + velocidad × tiempo de entrega − stock − lo que viene en OC − lo que viene en traslado.
  El tiempo de entrega es el del artículo o, si no tiene, el de la configuración. El proveedor es el proveedor
  por defecto del artículo o el de su última orden de compra. "Armar OC" crea la orden en **borrador**; nunca la envía.

## Licencia

MIT

### v0.18.2 — Venta = Total, Utilidad = Total neto
- Por defecto (Configuracion Tablero → "Venta y utilidad se calculan con" = *Total y total neto*): la venta es el **Total** de la factura (con IVA) y la utilidad el **Total neto** (sin IVA); lo que se resta se muestra como "Impuestos". Cuando haya inventario valorizado se puede cambiar a *Costo de inventario*.
- Capital de trabajo = bancos + cartera + inventario − deuda con proveedores.
- Centro de Compras: la demanda sale de lo facturado (no del kardex), porque la factura puede no mover inventario.
- Logística: las ventas de bodegas que despacha un tercero (Mercado Libre Full) salen de la cola (configurable en "Bodegas que despacha un tercero").
- Avisos en los dashboards cuando el inventario no tiene movimientos/costo o la meta del mes no es realista.
