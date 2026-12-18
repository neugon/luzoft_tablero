# Tablero Gerencial (Luzoft)

Tablero gerencial para ERPNext v16: ventas, utilidad, segmentos, ciclo de conversión de efectivo,
embudo comercial, rentabilidad, cartera y flujo de caja proyectado. **Cada cifra se puede tocar** y abre
el reporte *Tablero Detalle* con los documentos que la forman, usando las mismas consultas que el
tablero, así que el total siempre cuadra.

## Instalación

```bash
bench get-app https://github.com/<org>/luzoft_tablero
bench --site <sitio> install-app luzoft_tablero
```

En Frappe Cloud: agrega la app al bench desde su repositorio de GitHub y luego instálala en el sitio.

Después de instalar, abre **/app/tablero-gerencial**. También aparece en la pantalla de apps.

## Configuración (por cuenta, sin tocar código)

| Dónde | Qué |
|---|---|
| **Configuracion Tablero** | Empresa, de dónde sale la sede (centro de costo o sucursal), margen mínimo, descuento considerado alto y CSS global opcional. |
| **Segmento Comercial** | Los segmentos (por ejemplo Distribución, Proyectos, Marketplace), con color y orden. |
| **Vendedor (Sales Person)** | Campo *Segmento (tablero)*: a qué segmento pertenecen sus ventas. |
| **Meta Tablero** | Meta de venta por mes, de la empresa o de un segmento. |
| **Rol "Tablero Gerencial"** | Dáselo a quien deba ver el tablero sin ser gerente de ventas o contable. |

## Criterios de cálculo

- **Venta**: líneas de facturas de venta enviadas, sin IVA y netas de notas crédito.
- **Costo**: costo de salida de inventario de la línea; si la factura vino de una nota de entrega, el de la nota.
- **Utilidad** = venta − costo. **Margen** = utilidad / venta.
- **Cartera y cuentas por pagar**: saldo abierto por documento según el Payment Ledger, con su vencimiento real.
- **Flujo de caja proyectado**: CxC y CxP agrupadas por días al vencimiento; lo vencido cae hoy.
- **Ciclo de conversión**: DIO + DSO − DPO con saldos contables promedio (inicio y fin de la ventana).
- **Conversión de cotizaciones**: cotizaciones del periodo que tienen una orden de venta enviada.

## Licencia

MIT
