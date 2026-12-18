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
| **Segmento Comercial** | Segmentos con color y orden; se asignan en la ficha del Vendedor. |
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
