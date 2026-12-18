"""Executive 360 · Logística: cola de despachos, traslados, recepciones y rendimiento.

Flujo que mide (ERPNext estándar): Orden de venta → Nota de entrega (borrador = preparando,
con seriales) → Nota de entrega enviada (despachada, con guía) → Factura.
"""

from collections import defaultdict
from statistics import median

import frappe
from frappe.utils import add_days, cint, date_diff, flt, get_datetime, getdate, now_datetime, nowdate, time_diff_in_hours

from luzoft_tablero import permisos as P
from luzoft_tablero.tablero_gerencial import datos as D

PAGE = "e360-logistica"


def _cfg():
	cfg = D.config()
	c = frappe.get_cached_doc("Configuracion Tablero")
	cfg.dias_traslado = cint(c.get("dias_traslado_alerta")) or 3
	cfg.horas_serializar = cint(c.get("horas_serializar_alerta")) or 24
	cfg.sla_horas = cint(c.get("sla_despacho_horas")) or 24
	return cfg


def _sede(cfg, valor):
	suf = f" - {cfg.abbr}" if cfg.abbr else ""
	return (valor or "").replace(suf, "") if valor else ""


@frappe.whitelist()
def get_logistica(vendedor=None, sede=None):
	P.check(PAGE, "e360-bodega")
	cfg = _cfg()
	cola = cola_despachos(cfg)
	if vendedor:
		cola = [c for c in cola if c["vendedor"] == vendedor]
	if sede:
		cola = [c for c in cola if sede in (c["origen"], c["destino"])]
	traslados = traslados_transito(cfg)
	por_llegar = compras_por_llegar(cfg)
	sin_guia = notas_sin_guia(cfg)
	por_facturar = notas_por_facturar(cfg)
	cont = defaultdict(int)
	for c in cola:
		cont[c["estado"]] += 1
	atrasadas = len([c for c in cola if c["estado"] == "preparar" and c["horas"] >= cfg.horas_serializar])
	viejos = [t for t in traslados if t["dias"] > cfg.dias_traslado]
	return {
		"config": {"currency": cfg.currency, "dias_traslado": cfg.dias_traslado, "horas_serializar": cfg.horas_serializar, "sla_horas": cfg.sla_horas,
				   "usuario": frappe.utils.get_fullname(frappe.session.user)},
		"tiles": {
			"sin_pago": cont["pago"], "preparar": cont["preparar"], "preparar_atrasadas": atrasadas,
			"despachar": cont["despachar"], "traslados_viejos": len(viejos), "traslados": len(traslados),
			"traslados_valor": sum(t["valor"] for t in traslados), "por_llegar": len(por_llegar),
			"por_facturar": len(por_facturar), "sin_guia": len(sin_guia),
		},
		"cola": cola,
		"vendedores": sorted({c["vendedor"] for c in cola if c["vendedor"]}),
		"sedes": sorted({s for c in cola for s in (c["origen"], c["destino"]) if s}),
		"traslados": traslados,
		"por_llegar": por_llegar,
		"sin_guia": sin_guia[:30],
		"por_facturar": por_facturar[:30],
		"recepciones_por_serializar": recepciones_por_serializar(cfg),
		"stock_critico": stock_critico(cfg),
		"devoluciones": devoluciones_por_recibir(cfg),
		"rendimiento": rendimiento_hoy(cfg),
		"heatmap": heatmap_despachos(cfg),
		"tiempos": tiempos_despacho(cfg),
		"top_movidos": top_movidos(cfg),
		"mapa_bodegas": mapa_bodegas(cfg),
	}


def mapa_bodegas(cfg):
	"""Stock y valor por bodega (sin tránsito), con referencias en cero o negativas."""
	rows = frappe.db.sql(
		"""select b.warehouse, w.warehouse_type, count(distinct case when b.actual_qty > 0 then b.item_code end) as refs,
			sum(case when b.actual_qty > 0 then b.actual_qty else 0 end) as unidades, sum(b.stock_value) as valor,
			sum(case when b.actual_qty < 0 then 1 else 0 end) as negativos, sum(b.reserved_qty) as reservado
		from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse
		where w.company = %s group by b.warehouse having refs > 0 or negativos > 0 or valor != 0 order by valor desc""", cfg.company, as_dict=True)
	total = sum(flt(r.valor) for r in rows) or 1
	return [{"bodega": r.warehouse, "nombre": _sede(cfg, r.warehouse), "transito": r.warehouse_type == "Transit", "refs": cint(r.refs),
			 "unidades": flt(r.unidades), "valor": flt(r.valor), "pct": round(100 * flt(r.valor) / total, 1),
			 "negativos": cint(r.negativos), "reservado": flt(r.reservado)} for r in rows]


# ---------------------------------------------------------------- cola
def _serial_count(rows):
	"""Seriales ya asignados en líneas de nota de entrega (bundle o campo de texto)."""
	bundles = [r.serial_and_batch_bundle for r in rows if r.serial_and_batch_bundle]
	por_bundle = {}
	if bundles:
		por_bundle = dict(frappe.db.sql(
			"""select parent, count(*) from `tabSerial and Batch Entry` where parent in %s and ifnull(serial_no, '') != '' group by parent""",
			(bundles,)))
	for r in rows:
		if r.serial_and_batch_bundle:
			r.seriales = cint(por_bundle.get(r.serial_and_batch_bundle))
		else:
			r.seriales = len([s for s in (r.serial_no or "").replace(",", "\n").split("\n") if s.strip()])
	return rows


def cola_despachos(cfg):
	"""Órdenes de venta pendientes de despacho con su siguiente paso."""
	sos = frappe.db.sql(
		f"""select so.name, so.customer, so.customer_name, so.transaction_date, so.creation, so.delivery_date,
			so.rounded_total, so.grand_total, so.base_net_total, so.advance_paid, so.per_delivered, so.set_warehouse,
			so.payment_terms_template,
			(select st.sales_person from `tabSales Team` st where st.parent = so.name and st.parenttype = 'Sales Order'
				order by st.allocated_percentage desc limit 1) as vendedor,
			(select max(ps.due_date) from `tabPayment Schedule` ps where ps.parent = so.name and ps.parenttype = 'Sales Order') as vence
		from `tabSales Order` so
		where so.docstatus = 1 and so.company = %(c)s and so.status not in ('Closed', 'On Hold', 'Completed')
			and so.per_delivered < 99.99""",
		{"c": cfg.company}, as_dict=True)
	if not sos:
		return []
	names = [s.name for s in sos]
	items = frappe.db.sql(
		"""select soi.parent, soi.name, soi.item_code, soi.stock_qty, soi.delivered_qty * soi.conversion_factor as entregado,
			soi.warehouse, it.has_serial_no
		from `tabSales Order Item` soi join `tabItem` it on it.name = soi.item_code
		where soi.parent in %s""", (names,), as_dict=True)
	por_so = defaultdict(list)
	for i in items:
		por_so[i.parent].append(i)
	dn_rows = frappe.db.sql(
		"""select dni.against_sales_order as so, dni.parent as dn, dni.item_code, dni.stock_qty, dni.serial_no,
			dni.serial_and_batch_bundle, it.has_serial_no, dn.transporter_name, dn.lr_no, dn.creation as dn_creation,
			dn.set_target_warehouse, dn.set_warehouse
		from `tabDelivery Note Item` dni join `tabDelivery Note` dn on dn.name = dni.parent
		join `tabItem` it on it.name = dni.item_code
		where dn.docstatus = 0 and dn.is_return = 0 and dni.against_sales_order in %s""", (names,), as_dict=True)
	dn_rows = _serial_count(dn_rows)
	borr = defaultdict(list)
	for r in dn_rows:
		borr[r.so].append(r)
	ahora = now_datetime()
	cola = []
	for s in sos:
		lineas = por_so[s.name]
		pend = sum(max(flt(i.stock_qty) - flt(i.entregado), 0) for i in lineas)
		if pend <= 0:
			continue
		refs = len({i.item_code for i in lineas})
		ser_req = sum(max(flt(i.stock_qty) - flt(i.entregado), 0) for i in lineas if i.has_serial_no)
		b = borr.get(s.name, [])
		ser_ok = sum(min(r.seriales, flt(r.stock_qty)) for r in b if r.has_serial_no)
		total = flt(s.rounded_total) or flt(s.grand_total)
		credito = bool(s.vence and getdate(s.vence) > getdate(s.transaction_date))
		pagado = credito or flt(s.advance_paid) >= total - 1
		if not pagado:
			estado, paso = "pago", "Confirmar pago"
		elif not b:
			estado, paso = "preparar", "Preparar (crear nota de entrega)"
		elif ser_req and ser_ok < ser_req:
			estado, paso = "preparar", f"Serializar · {int(ser_ok)}/{int(ser_req)}"
		else:
			estado, paso = "despachar", "Despachar"
		horas = time_diff_in_hours(ahora, get_datetime(s.creation))
		origen = _sede(cfg, s.set_warehouse or (lineas[0].warehouse if lineas else ""))
		destino = _sede(cfg, b[0].set_target_warehouse) if b and b[0].set_target_warehouse else ""
		cola.append({
			"so": s.name, "dn": b[0].dn if b else None, "cliente": s.customer_name, "customer": s.customer,
			"vendedor": s.vendedor or "", "estado": estado, "paso": paso,
			"atrasada": estado == "preparar" and horas >= 24,
			"und": pend, "refs": refs, "ser_req": ser_req, "ser_ok": ser_ok,
			"transporte": (b[0].transporter_name if b else "") or "",
			"credito": credito, "total": total, "pagado": flt(s.advance_paid),
			"creado": str(s.creation)[:16], "horas": round(horas, 1), "dias": int(horas // 24),
			"origen": origen, "destino": destino,
		})
	orden = {"pago": 0, "preparar": 1, "despachar": 2}
	cola.sort(key=lambda c: (orden[c["estado"]], -c["horas"]))
	return cola


# ---------------------------------------------------------------- otras listas
def traslados_transito(cfg):
	rows = frappe.db.sql(
		"""select se.name, se.posting_date, se.from_warehouse, se.to_warehouse, se.owner, se.total_outgoing_value as valor,
			(select count(distinct sed.item_code) from `tabStock Entry Detail` sed where sed.parent = se.name) as refs,
			(select sum(sed.transfer_qty) from `tabStock Entry Detail` sed where sed.parent = se.name) as und,
			(select max(sed.t_warehouse) from `tabStock Entry Detail` sed where sed.parent = se.name) as transito,
			ifnull(se.per_transferred, 0) as per_transferred
		from `tabStock Entry` se
		where se.docstatus = 1 and se.company = %(c)s and se.add_to_transit = 1
			and ifnull(se.per_transferred, 0) < 100
		order by se.posting_date""", {"c": cfg.company}, as_dict=True)
	hoy = getdate(nowdate())
	out = []
	for r in rows:
		destino = r.to_warehouse
		if not destino:
			destino = frappe.db.get_value("Stock Entry Detail", {"parent": r.name}, "t_warehouse")
		out.append({"name": r.name, "fecha": str(r.posting_date), "desde": _sede(cfg, r.from_warehouse),
					"hacia": _sede(cfg, r.transito or destino), "refs": cint(r.refs), "und": flt(r.und),
					"responsable": frappe.utils.get_fullname(r.owner), "valor": flt(r.valor), "dias": date_diff(hoy, r.posting_date)})
	return sorted(out, key=lambda x: -x["dias"])


def compras_por_llegar(cfg):
	rows = frappe.db.sql(
		"""select po.name, po.supplier_name, po.transaction_date, po.schedule_date, po.base_net_total, po.per_received,
			(select sum(poi.stock_qty - poi.received_qty * poi.conversion_factor) from `tabPurchase Order Item` poi where poi.parent = po.name) as pend
		from `tabPurchase Order` po
		where po.docstatus = 1 and po.company = %(c)s and po.status in ('To Receive and Bill', 'To Receive')
		order by po.schedule_date""", {"c": cfg.company}, as_dict=True)
	hoy = getdate(nowdate())
	return [{"name": r.name, "proveedor": r.supplier_name, "fecha": str(r.transaction_date), "llega": str(r.schedule_date) if r.schedule_date else None,
			 "atraso": date_diff(hoy, r.schedule_date) if r.schedule_date else 0, "valor": flt(r.base_net_total),
			 "recibido": flt(r.per_received), "pend": flt(r.pend)} for r in rows]


def notas_sin_guia(cfg, dias=30):
	rows = frappe.db.sql(
		"""select name, customer_name, posting_date, transporter_name, base_net_total from `tabDelivery Note`
		where docstatus = 1 and is_return = 0 and company = %(c)s and posting_date >= %(d)s
			and ifnull(transporter, '') != '' and ifnull(lr_no, '') = ''
		order by posting_date""", {"c": cfg.company, "d": add_days(nowdate(), -dias)}, as_dict=True)
	hoy = getdate(nowdate())
	return [{"name": r.name, "cliente": r.customer_name, "fecha": str(r.posting_date), "transporte": r.transporter_name,
			 "valor": flt(r.base_net_total), "dias": date_diff(hoy, r.posting_date)} for r in rows]


def notas_por_facturar(cfg):
	rows = frappe.db.sql(
		"""select name, customer_name, posting_date, base_net_total, per_billed from `tabDelivery Note`
		where docstatus = 1 and is_return = 0 and company = %(c)s and status = 'To Bill'
		order by posting_date""", {"c": cfg.company}, as_dict=True)
	hoy = getdate(nowdate())
	return [{"name": r.name, "cliente": r.customer_name, "fecha": str(r.posting_date), "valor": flt(r.base_net_total),
			 "facturado": flt(r.per_billed), "dias": date_diff(hoy, r.posting_date)} for r in rows]


def recepciones_por_serializar(cfg):
	"""Recepciones de compra (o facturas de compra que mueven inventario) en borrador con artículos serializados."""
	out = []
	for dt, cond in (("Purchase Receipt", ""), ("Purchase Invoice", " and d.update_stock = 1")):
		rows = frappe.db.sql(
			f"""select d.name, d.supplier_name, d.posting_date, d.owner, d.base_net_total,
				sum(case when it.has_serial_no = 1 then i.stock_qty else 0 end) as ser_req
			from `tab{dt}` d join `tab{dt} Item` i on i.parent = d.name join `tabItem` it on it.name = i.item_code
			where d.docstatus = 0 and d.company = %(c)s {cond}
			group by d.name having ser_req > 0""", {"c": cfg.company}, as_dict=True)
		for r in rows:
			out.append({"doctype": dt, "name": r.name, "proveedor": r.supplier_name, "fecha": str(r.posting_date),
						"responsable": frappe.utils.get_fullname(r.owner), "ser_req": flt(r.ser_req), "valor": flt(r.base_net_total)})
	return sorted(out, key=lambda x: x["fecha"])


def stock_critico(cfg, limite=15):
	rows = frappe.db.sql(
		"""select ir.parent as item, it.item_name as nombre, ir.warehouse, ir.warehouse_reorder_level as minimo,
			ifnull(b.actual_qty, 0) as actual, ifnull(b.projected_qty, 0) as proyectado
		from `tabItem Reorder` ir join `tabItem` it on it.name = ir.parent and it.disabled = 0
		left join `tabBin` b on b.item_code = ir.parent and b.warehouse = ir.warehouse
		where ir.warehouse_reorder_level > 0 and ifnull(b.actual_qty, 0) < ir.warehouse_reorder_level
		order by (ifnull(b.actual_qty, 0) / ir.warehouse_reorder_level) asc limit %s""", (limite,), as_dict=True)
	return [{"item": r.item, "nombre": r.nombre, "bodega": _sede(cfg, r.warehouse), "minimo": flt(r.minimo),
			 "actual": flt(r.actual), "proyectado": flt(r.proyectado)} for r in rows]


def devoluciones_por_recibir(cfg):
	"""Devoluciones de clientes que todavía no entran al inventario: notas de entrega de devolución en borrador
	y notas crédito que no mueven inventario sin su nota de devolución."""
	hoy = getdate(nowdate())
	out = []
	for r in frappe.db.sql(
		"""select name, customer_name, posting_date, base_net_total from `tabDelivery Note`
		where docstatus = 0 and is_return = 1 and company = %(c)s""", {"c": cfg.company}, as_dict=True):
		out.append({"doctype": "Delivery Note", "name": r.name, "cliente": r.customer_name, "fecha": str(r.posting_date),
					"valor": abs(flt(r.base_net_total)), "dias": date_diff(hoy, r.posting_date)})
	for r in frappe.db.sql(
		"""select si.name, si.customer_name, si.posting_date, si.base_net_total from `tabSales Invoice` si
		where si.docstatus = 1 and si.is_return = 1 and si.update_stock = 0 and si.company = %(c)s
			and si.posting_date >= %(d)s
			and exists (select 1 from `tabSales Invoice Item` sii join `tabItem` it on it.name = sii.item_code
				where sii.parent = si.name and it.is_stock_item = 1)
			and not exists (select 1 from `tabDelivery Note` dn where dn.docstatus = 1 and dn.is_return = 1
				and dn.return_against in (select dni.parent from `tabSales Invoice Item` x
					join `tabDelivery Note Item` dni on dni.name = x.dn_detail where x.parent = si.return_against))""",
		{"c": cfg.company, "d": add_days(nowdate(), -90)}, as_dict=True):
		out.append({"doctype": "Sales Invoice", "name": r.name, "cliente": r.customer_name, "fecha": str(r.posting_date),
					"valor": abs(flt(r.base_net_total)), "dias": date_diff(hoy, r.posting_date)})
	return sorted(out, key=lambda x: -x["dias"])


def rendimiento_hoy(cfg):
	user = frappe.session.user
	hoy = nowdate()

	def cuenta(dt, extra=""):
		todos = frappe.db.sql(
			f"select count(*), sum(case when modified_by = %(u)s then 1 else 0 end) from `tab{dt}` "
			f"where docstatus = 1 and company = %(c)s and posting_date = %(h)s {extra}",
			{"u": user, "c": cfg.company, "h": hoy})[0]
		return {"total": cint(todos[0]), "tuyos": cint(todos[1])}

	seriales = frappe.db.sql("select count(*), sum(case when owner = %s then 1 else 0 end) from `tabSerial No` where date(creation) = %s", (user, hoy))[0]
	return {
		"despachadas": cuenta("Delivery Note", "and is_return = 0"),
		"devoluciones": cuenta("Delivery Note", "and is_return = 1"),
		"recepciones": {k: cuenta("Purchase Receipt")[k] + cuenta("Purchase Invoice", "and update_stock = 1")[k] for k in ("total", "tuyos")},
		"seriales": {"total": cint(seriales[0]), "tuyos": cint(seriales[1])},
	}


def heatmap_despachos(cfg, dias=90):
	rows = frappe.db.sql(
		"""select dayofweek(posting_date) - 1 as dow, hour(posting_time) as h, count(*) as n
		from `tabDelivery Note` where docstatus = 1 and is_return = 0 and company = %(c)s and posting_date >= %(d)s
		group by dow, h""", {"c": cfg.company, "d": add_days(nowdate(), -dias)}, as_dict=True)
	celdas = [{"dow": cint(r.dow), "h": cint(r.h), "n": cint(r.n)} for r in rows]
	por_dia, por_hora = defaultdict(int), defaultdict(int)
	for c in celdas:
		por_dia[c["dow"]] += c["n"]
		por_hora[c["h"]] += c["n"]
	return {"celdas": celdas, "total": sum(c["n"] for c in celdas), "dias": dias,
			"mejor_dia": max(por_dia, key=por_dia.get) if por_dia else None,
			"mejor_hora": max(por_hora, key=por_hora.get) if por_hora else None}


def tiempos_despacho(cfg, dias=90):
	"""Horas desde que se creó la orden de venta hasta que se envió la nota de entrega."""
	rows = frappe.db.sql(
		"""select dn.name, timestamp(dn.posting_date, dn.posting_time) as salida,
			(select min(so.creation) from `tabDelivery Note Item` dni join `tabSales Order` so on so.name = dni.against_sales_order
				where dni.parent = dn.name) as creada
		from `tabDelivery Note` dn
		where dn.docstatus = 1 and dn.is_return = 0 and dn.company = %(c)s and dn.posting_date >= %(d)s""",
		{"c": cfg.company, "d": add_days(nowdate(), -dias)}, as_dict=True)
	horas = [max(time_diff_in_hours(r.salida, r.creada), 0) for r in rows if r.creada]
	b = [("< 2h", 0, 2), ("2-8h", 2, 8), ("8-24h", 8, 24), ("1-2 días", 24, 48), ("+2 días", 48, 10**9)]
	n = len(horas)
	buckets = [{"label": l, "n": len([h for h in horas if a <= h < z]), "pct": round(100 * len([h for h in horas if a <= h < z]) / n, 1) if n else 0} for l, a, z in b]
	return {"n": n, "mediana": round(median(horas), 1) if horas else None, "promedio_dias": round(sum(horas) / n / 24, 1) if n else None,
			"sla": round(100 * len([h for h in horas if h < cfg.sla_horas]) / n, 1) if n else None, "buckets": buckets, "dias": dias}


def top_movidos(cfg):
	rows = frappe.db.sql(
		"""select dni.item_code as item, dni.item_name as nombre, sum(dni.stock_qty) as qty, count(distinct dni.parent) as docs
		from `tabDelivery Note Item` dni join `tabDelivery Note` dn on dn.name = dni.parent
		where dn.docstatus = 1 and dn.is_return = 0 and dn.company = %(c)s and dn.posting_date >= %(d)s
		group by dni.item_code order by qty desc limit 10""",
		{"c": cfg.company, "d": D.rango_mes(nowdate())[0]}, as_dict=True)
	return [{"item": r.item, "nombre": r.nombre, "qty": flt(r.qty), "docs": cint(r.docs)} for r in rows]
