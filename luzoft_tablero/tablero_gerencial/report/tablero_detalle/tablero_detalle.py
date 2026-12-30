"""Detalle de cualquier número del Tablero Gerencial.

Usa exactamente las mismas consultas que el tablero (datos.py), así que el total de este
reporte siempre coincide con la cifra en la que se hizo clic.
"""

from collections import defaultdict

import frappe
from frappe.utils import add_days, cint, flt, getdate, nowdate

from luzoft_tablero.tablero_gerencial import datos as D

VISTAS = {
	"ventas": "Ventas",
	"cxc": "Cuentas por cobrar",
	"cxp": "Cuentas por pagar",
	"cotizaciones": "Cotizaciones",
	"recaudos": "Recaudos",
	"inventario": "Inventario",
	"caja": "Caja proyectada",
}


# qué tablero da derecho a cada vista (además de Gerencia, que ve todo)
VISTA_TABLEROS = {
	"ventas": ["e360-ventas"],
	"cotizaciones": ["e360-ventas"],
	"cxc": ["e360-ventas"],
	"inventario": ["e360-bodega", "e360-logistica", "e360-compras"],
	"cxp": ["e360-compras"],
}




def TXT():
	"""Nombres de columnas según cómo se calculan venta y utilidad (Configuracion Tablero → General)."""
	if D.utilidad_por_totales():
		return {"venta": "Venta (con IVA)", "costo": "Impuestos", "venta_total": "Venta (con IVA, neta de NC)"}
	return {"venta": "Venta (sin IVA)", "costo": "Costo", "venta_total": "Venta (sin IVA, neta de NC)"}

def autorizar(f):
	"""Gerencia ve todo. Ventas solo ve lo suyo (salvo gerentes de ventas). El resto, solo sus vistas."""
	from luzoft_tablero import permisos as P

	if P.puede("tablero-gerencial"):
		return f
	vista = f.vista or "ventas"
	if not any(P.puede(p) for p in VISTA_TABLEROS.get(vista, [])):
		frappe.throw("No tienes permiso para ver este detalle.", frappe.PermissionError)
	if vista in ("ventas", "cotizaciones", "cxc") and not P.es_gerente_ventas():
		propio = D.vendedor_por_usuario().get(frappe.session.user)
		if not propio:
			frappe.throw("Tu usuario no está ligado a un vendedor.", frappe.PermissionError)
		f.vendedor = propio
	return f


def execute(filters=None):
	f = autorizar(frappe._dict(filters or {}))
	# otra empresa (comparativo de sucursales): solo Gerencia, y la empresa debe existir
	if f.empresa and frappe.db.exists("Company", f.empresa):
		from luzoft_tablero import permisos as P

		if P.puede("tablero-gerencial"):
			frappe.flags.e360_empresa = f.empresa
	vista = f.vista or "ventas"
	fn = {
		"ventas": ventas,
		"cxc": lambda f: cartera(f, "Customer"),
		"cxp": lambda f: cartera(f, "Supplier"),
		"cotizaciones": cotizaciones,
		"recaudos": recaudos,
		"inventario": inventario,
		"caja": caja,
	}[vista]
	return fn(f)


def _cur(label, fieldname, width=130):
	return {"label": label, "fieldname": fieldname, "fieldtype": "Currency", "options": "currency", "width": width}


def _summary(items):
	return [{"label": lbl, "value": v, "datatype": dt, "indicator": ind} for lbl, v, dt, ind in items]


# ------------------------------------------------------------------ ventas
def ventas(f):
	cfg = D.config()
	desde, hasta = getdate(f.desde or nowdate()), getdate(f.hasta or nowdate())
	w, p = D.filtro_sede(f.sede)
	rows = D.lineas_venta(desde, hasta, cfg, w, p)
	pred = []
	for key in ("segmento", "vendedor", "cliente", "grupo", "marca", "lista", "item", "factura"):
		if f.get(key):
			pred.append(lambda r, k=key: (r[k] or "") == f.get(k) or (k == "vendedor" and f.get(k) == "Sin vendedor" and not r[k]))
	if f.condicion:
		pred.append(lambda r: (r.contado and f.condicion == "contado") or (not r.contado and f.condicion == "credito"))
	if f.fecha:
		pred.append(lambda r: str(r.fecha) == str(f.fecha))
	if cint(f.sin_costo):
		pred.append(lambda r: r.sin_costo and r.venta > 0)
	if f.descuento_min:
		pred.append(lambda r: max(flt(r.descuento), flt(r.descuento_lista)) >= flt(f.descuento_min))
	rows = [r for r in rows if all(fn(r) for fn in pred)]
	umbral = flt(f.margen_max) if f.margen_max not in (None, "") else None

	nivel = f.nivel or ("Línea" if any(f.get(k) for k in ("grupo", "marca", "item")) or cint(f.sin_costo) or f.descuento_min else "Factura")
	if nivel == "Línea":
		data = [
			{
				"factura": r.factura, "fecha": r.fecha, "cliente": r.cliente, "cliente_nombre": r.cliente_nombre,
				"vendedor": r.vendedor, "segmento": r.segmento, "sede": r.sede, "item": r.item, "item_nombre": r.item_nombre,
				"grupo": r.grupo, "marca": r.marca, "qty": r.qty, "venta": r.venta, "costo": r.costo, "utilidad": r.utilidad,
				"margen": round(100 * r.utilidad / r.venta, 1) if r.venta else None,
				"descuento": round(max(flt(r.descuento), flt(r.descuento_lista)), 1), "currency": cfg.currency,
			}
			for r in rows
		]
		cols = [
			{"label": "Factura", "fieldname": "factura", "fieldtype": "Link", "options": "Sales Invoice", "width": 150},
			{"label": "Fecha", "fieldname": "fecha", "fieldtype": "Date", "width": 95},
			{"label": "Cliente", "fieldname": "cliente_nombre", "fieldtype": "Data", "width": 200},
			{"label": "Artículo", "fieldname": "item", "fieldtype": "Link", "options": "Item", "width": 130},
			{"label": "Descripción", "fieldname": "item_nombre", "fieldtype": "Data", "width": 200},
			{"label": "Grupo", "fieldname": "grupo", "fieldtype": "Data", "width": 120},
			{"label": "Marca", "fieldname": "marca", "fieldtype": "Data", "width": 110},
			{"label": "Cant.", "fieldname": "qty", "fieldtype": "Float", "width": 70},
			_cur(TXT()["venta"], "venta"), _cur(TXT()["costo"], "costo"), _cur("Utilidad", "utilidad"),
			{"label": "Margen %", "fieldname": "margen", "fieldtype": "Percent", "width": 90},
			{"label": "Desc. %", "fieldname": "descuento", "fieldtype": "Percent", "width": 80},
			{"label": "Vendedor", "fieldname": "vendedor", "fieldtype": "Data", "width": 140},
			{"label": "Sede", "fieldname": "sede", "fieldtype": "Data", "width": 80},
		]
	else:
		g = defaultdict(lambda: {"venta": 0.0, "costo": 0.0})
		info = {}
		for r in rows:
			key = r.factura if nivel == "Factura" else (r.cliente if nivel == "Cliente" else r.item)
			g[key]["venta"] += r.venta
			g[key]["costo"] += r.costo
			info.setdefault(key, r)
		data = []
		for k, x in g.items():
			r = info[k]
			ut = x["venta"] - x["costo"]
			data.append({
				"factura": r.factura, "fecha": r.fecha, "cliente": r.cliente, "cliente_nombre": r.cliente_nombre,
				"vendedor": r.vendedor, "segmento": r.segmento, "sede": r.sede, "item": r.item, "item_nombre": r.item_nombre,
				"es_nc": "NC" if r.es_nc else "", "condicion": "Contado" if r.contado else "Crédito",
				"venta": x["venta"], "costo": x["costo"], "utilidad": ut,
				"margen": round(100 * ut / x["venta"], 1) if x["venta"] else None, "currency": cfg.currency,
			})
		if nivel == "Cliente":
			first = [{"label": "Cliente", "fieldname": "cliente", "fieldtype": "Link", "options": "Customer", "width": 140},
					 {"label": "Nombre", "fieldname": "cliente_nombre", "fieldtype": "Data", "width": 240}]
		elif nivel == "Artículo":
			first = [{"label": "Artículo", "fieldname": "item", "fieldtype": "Link", "options": "Item", "width": 140},
					 {"label": "Descripción", "fieldname": "item_nombre", "fieldtype": "Data", "width": 240}]
		else:
			first = [
				{"label": "Factura", "fieldname": "factura", "fieldtype": "Link", "options": "Sales Invoice", "width": 150},
				{"label": "Fecha", "fieldname": "fecha", "fieldtype": "Date", "width": 95},
				{"label": "Tipo", "fieldname": "es_nc", "fieldtype": "Data", "width": 50},
				{"label": "Cliente", "fieldname": "cliente_nombre", "fieldtype": "Data", "width": 220},
				{"label": "Condición", "fieldname": "condicion", "fieldtype": "Data", "width": 90},
			]
		cols = first + [
			_cur(TXT()["venta"], "venta"), _cur(TXT()["costo"], "costo"), _cur("Utilidad", "utilidad"),
			{"label": "Margen %", "fieldname": "margen", "fieldtype": "Percent", "width": 90},
			{"label": "Vendedor", "fieldname": "vendedor", "fieldtype": "Data", "width": 150},
			{"label": "Segmento", "fieldname": "segmento", "fieldtype": "Data", "width": 140},
			{"label": "Sede", "fieldname": "sede", "fieldtype": "Data", "width": 80},
		]
	if umbral is not None:
		data = [d for d in data if d["venta"] > 0 and (d["margen"] or 0) < umbral]
	data.sort(key=lambda d: (d.get("margen") or 0) if umbral is not None else -abs(d["venta"]))
	tv, tc = sum(d["venta"] for d in data), sum(d["costo"] for d in data)
	summ = _summary([
		(TXT()["venta_total"], tv, "Currency", "Blue"),
		(TXT()["costo"], tc, "Currency", "Grey"),
		("Utilidad", tv - tc, "Currency", "Green" if tv - tc >= 0 else "Red"),
		("Margen", round(100 * (tv - tc) / tv, 1) if tv else 0, "Percent", "Blue"),
	])
	return cols, data, None, None, summ


# ------------------------------------------------------------------ cartera
def cartera(f, party_type):
	cfg = D.config()
	rows = D.saldos_abiertos(party_type, nowdate(), cfg, f.sede if party_type == "Customer" else None)
	if f.bucket:
		rows = [r for r in rows if D.bucket_flujo(r.dias_vencido) == f.bucket]
	if f.edad == "0-30":
		rows = [r for r in rows if r.dias_vencido <= 30]
	elif f.edad:
		rows = [r for r in rows if D.bucket_edad(r.dias_vencido) == f.edad]
	if cint(f.solo_vencido):
		rows = [r for r in rows if r.dias_vencido > 0]
	if f.segmento:
		rows = [r for r in rows if r.segmento == f.segmento]
	if f.vendedor:
		rows = [r for r in rows if (r.vendedor or "Sin vendedor") == f.vendedor]
	if f.cliente:
		rows = [r for r in rows if r.tercero == f.cliente]
	if f.proveedor and party_type == "Supplier":
		rows = [r for r in rows if r.tercero == f.proveedor]
	if f.documentos:
		docs = set(frappe.parse_json(f.documentos))
		rows = [r for r in rows if r.documento in docs]
	rows.sort(key=lambda r: r.vencimiento)
	tercero = "Cliente" if party_type == "Customer" else "Proveedor"
	data = [
		{
			"tipo": r.tipo, "documento": r.documento, "tercero": r.tercero, "tercero_nombre": r.tercero_nombre,
			"fecha": r.fecha, "vencimiento": r.vencimiento, "dias": r.dias_vencido,
			"estado": f"Vencida hace {r.dias_vencido} d" if r.dias_vencido > 0 else (
				"Vence hoy" if r.dias_vencido == 0 else f"Vence en {-r.dias_vencido} d"),
			"saldo": r.saldo, "vendedor": r.vendedor, "currency": cfg.currency,
		}
		for r in rows
	]
	cols = [
		{"label": "Tipo", "fieldname": "tipo", "fieldtype": "Link", "options": "DocType", "width": 120, "hidden": 1},
		{"label": "Documento", "fieldname": "documento", "fieldtype": "Dynamic Link", "options": "tipo", "width": 160},
		{"label": tercero, "fieldname": "tercero_nombre", "fieldtype": "Data", "width": 240},
		{"label": "Fecha", "fieldname": "fecha", "fieldtype": "Date", "width": 95},
		{"label": "Vencimiento", "fieldname": "vencimiento", "fieldtype": "Date", "width": 105},
		{"label": "Estado", "fieldname": "estado", "fieldtype": "Data", "width": 140},
		_cur("Saldo", "saldo", 150),
	]
	if party_type == "Customer":
		cols.append({"label": "Vendedor", "fieldname": "vendedor", "fieldtype": "Data", "width": 150})
	tot = sum(d["saldo"] for d in data)
	venc = sum(d["saldo"] for d in data if d["dias"] > 0)
	return cols, data, None, None, _summary([
		("Saldo total", tot, "Currency", "Blue"),
		("Vencido", venc, "Currency", "Red"),
		("Documentos", len(data), "Int", "Grey"),
	])


# ------------------------------------------------------------------ cotizaciones
def cotizaciones(f):
	cfg = D.config()
	desde, hasta = getdate(f.desde or nowdate()), getdate(f.hasta or nowdate())
	rows = frappe.db.sql(
		"""select q.name, q.transaction_date as fecha, q.customer_name as cliente, q.base_net_total as monto, q.status, q.owner,
			(select soi.parent from `tabSales Order Item` soi where soi.prevdoc_docname = q.name and soi.docstatus = 1 limit 1) as orden,
			(select st.sales_person from `tabSales Order Item` soi join `tabSales Team` st
				on st.parent = soi.parent and st.parenttype = 'Sales Order'
				where soi.prevdoc_docname = q.name and soi.docstatus = 1 order by st.allocated_percentage desc limit 1) as vendedor
		from `tabQuotation` q where q.docstatus = 1 and q.company = %(c)s and q.transaction_date between %(d)s and %(h)s
		order by q.transaction_date desc""",
		{"c": cfg.company, "d": desde, "h": hasta}, as_dict=True)
	por_usuario = D.vendedor_por_usuario()
	for r in rows:
		r.vendedor = r.vendedor or por_usuario.get(r.owner) or "Sin vendedor"
		r.convertida = "Sí" if r.orden else "No"
		r.currency = cfg.currency
	if f.vendedor:
		rows = [r for r in rows if r.vendedor == f.vendedor]
	if f.convertida:
		rows = [r for r in rows if r.convertida == f.convertida]
	cols = [
		{"label": "Cotización", "fieldname": "name", "fieldtype": "Link", "options": "Quotation", "width": 160},
		{"label": "Fecha", "fieldname": "fecha", "fieldtype": "Date", "width": 95},
		{"label": "Cliente", "fieldname": "cliente", "fieldtype": "Data", "width": 240},
		_cur("Monto (sin IVA)", "monto", 140),
		{"label": "¿Convertida?", "fieldname": "convertida", "fieldtype": "Data", "width": 100},
		{"label": "Orden de venta", "fieldname": "orden", "fieldtype": "Link", "options": "Sales Order", "width": 160},
		{"label": "Vendedor", "fieldname": "vendedor", "fieldtype": "Data", "width": 150},
	]
	conv = len([r for r in rows if r.orden])
	return cols, rows, None, None, _summary([
		("Cotizaciones", len(rows), "Int", "Blue"),
		("Convertidas", conv, "Int", "Green"),
		("Conversión", round(100 * conv / len(rows), 1) if rows else 0, "Percent", "Blue"),
		("Cotizado", sum(flt(r.monto) for r in rows), "Currency", "Grey"),
	])


# ------------------------------------------------------------------ recaudos
def recaudos(f):
	cfg = D.config()
	desde, hasta = getdate(f.desde or nowdate()), getdate(f.hasta or nowdate())
	rows = frappe.db.sql(
		"""select name, posting_date as fecha, party_name as cliente, mode_of_payment as medio,
			base_received_amount as monto, reference_no as referencia
		from `tabPayment Entry` where docstatus = 1 and company = %s and payment_type = 'Receive'
			and party_type = 'Customer' and posting_date between %s and %s order by posting_date desc""",
		(cfg.company, desde, hasta), as_dict=True)
	for r in rows:
		r.currency = cfg.currency
	cols = [
		{"label": "Recibo", "fieldname": "name", "fieldtype": "Link", "options": "Payment Entry", "width": 160},
		{"label": "Fecha", "fieldname": "fecha", "fieldtype": "Date", "width": 95},
		{"label": "Cliente", "fieldname": "cliente", "fieldtype": "Data", "width": 240},
		{"label": "Medio", "fieldname": "medio", "fieldtype": "Data", "width": 120},
		_cur("Monto", "monto", 140),
		{"label": "Referencia", "fieldname": "referencia", "fieldtype": "Data", "width": 150},
	]
	return cols, rows, None, None, _summary([("Recaudado", sum(flt(r.monto) for r in rows), "Currency", "Green"),
											 ("Recibos", len(rows), "Int", "Grey")])


# ------------------------------------------------------------------ inventario
def inventario(f):
	cfg = D.config()
	cond = ""
	if f.grupo:
		cond += " and it.item_group = %(g)s"
	if f.bodega:
		cond += " and w.lft >= %(bl)s and w.rgt <= %(br)s"
		bl, br = frappe.db.get_value("Warehouse", f.bodega, ["lft", "rgt"]) or (0, 0)
		f.bl, f.br = bl, br
	rows = frappe.db.sql(
		f"""select b.item_code as item, it.item_name as nombre, it.item_group as grupo, b.warehouse as bodega,
			b.actual_qty as qty, b.valuation_rate as costo_unit, b.stock_value as valor
		from `tabBin` b join `tabItem` it on it.name = b.item_code join `tabWarehouse` w on w.name = b.warehouse
		where w.company = %(c)s and (b.actual_qty != 0 or b.stock_value != 0) {cond}
		order by b.stock_value desc""",
		{"c": cfg.company, "g": f.grupo, "b": f.bodega, "bl": f.bl, "br": f.br}, as_dict=True)
	for r in rows:
		r.currency = cfg.currency
	cols = [
		{"label": "Artículo", "fieldname": "item", "fieldtype": "Link", "options": "Item", "width": 140},
		{"label": "Descripción", "fieldname": "nombre", "fieldtype": "Data", "width": 240},
		{"label": "Grupo", "fieldname": "grupo", "fieldtype": "Data", "width": 130},
		{"label": "Bodega", "fieldname": "bodega", "fieldtype": "Link", "options": "Warehouse", "width": 160},
		{"label": "Cantidad", "fieldname": "qty", "fieldtype": "Float", "width": 90},
		_cur("Costo unitario", "costo_unit"), _cur("Valor", "valor", 150),
	]
	return cols, rows, None, None, _summary([("Valor del inventario", sum(flt(r.valor) for r in rows), "Currency", "Blue"),
											 ("Unidades", sum(flt(r.qty) for r in rows if flt(r.qty) > 0), "Float", "Grey")])


# ------------------------------------------------------------------ caja proyectada
def caja(f):
	from luzoft_tablero.api import proyeccion_caja

	cfg = D.config()
	hoy = getdate(nowdate())
	cxc = D.saldos_abiertos("Customer", hoy, cfg)
	cxp = D.saldos_abiertos("Supplier", hoy, cfg)
	entra, sale = defaultdict(float), defaultdict(float)
	for r in cxc:
		entra[max(r.vencimiento, hoy)] += r.saldo
	for r in cxp:
		sale[max(r.vencimiento, hoy)] += r.saldo
	p = proyeccion_caja(cxc, cxp, hoy, cfg, cint(f.dias) or 90)
	data = []
	for s in p["serie"]:
		d = getdate(s["fecha"])
		if entra.get(d) or sale.get(d) or d == hoy or s["fecha"] == p["fecha_minimo"]:
			data.append({"fecha": d, "entra": entra.get(d, 0), "sale": sale.get(d, 0), "saldo": s["saldo"],
						 "nota": "Punto más bajo" if s["fecha"] == p["fecha_minimo"] else ("Hoy (incluye lo vencido)" if d == hoy else ""),
						 "currency": cfg.currency})
	cols = [
		{"label": "Fecha", "fieldname": "fecha", "fieldtype": "Date", "width": 110},
		_cur("Entra (CxC que vence)", "entra", 170), _cur("Sale (CxP que vence)", "sale", 170),
		_cur("Saldo proyectado", "saldo", 170),
		{"label": "Nota", "fieldname": "nota", "fieldtype": "Data", "width": 200},
	]
	chart = {"data": {"labels": [str(d["fecha"]) for d in data], "datasets": [{"name": "Saldo", "values": [d["saldo"] for d in data]}]},
			 "type": "line", "colors": ["#3b82f6"]}
	return cols, data, None, chart, _summary([
		("Caja hoy (bancos + efectivo)", p["caja_hoy"], "Currency", "Blue"),
		("Punto más bajo", p["minimo"], "Currency", "Red" if p["minimo"] < 0 else "Green"),
		("Fecha del punto más bajo", p["fecha_minimo"], "Data", "Grey"),
	])
