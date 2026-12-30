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
	cfg.bodegas_tercero = bodegas_tercero(c, cfg.company)
	return cfg


def bodegas_tercero(c, company):
	"""Bodegas desde las que despacha un tercero (p. ej. Mercado Libre Full): sus ventas no pasan por la cola.
	Se toman de Configuracion Tablero; si el campo está vacío, las bodegas cuyo nombre dice "Full"."""
	txt = (c.get("bodegas_tercero") or "").strip()
	if txt:
		return {b.strip() for b in txt.replace(",", "\n").split("\n") if b.strip()}
	return set(frappe.get_all("Warehouse", filters={"company": company, "name": ["like", "%Full%"]}, pluck="name"))


def _sede(cfg, valor):
	suf = f" - {cfg.abbr}" if cfg.abbr else ""
	return (valor or "").replace(suf, "") if valor else ""


@frappe.whitelist()
def get_logistica(vendedor=None, sede=None):
	# Compras también ve el Dashboard Logística (solo lectura), como el perfil de compras de NexControl
	P.check(PAGE, "e360-bodega", "tablero-gerencial", "e360-compras")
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
		cont["guia"] += 1 if c["falta_guia"] else 0
	hay_dian = frappe.db.has_column("Sales Invoice", "custom_estado_dian")
	pend_dian = frappe.db.sql(
		"""select count(*) from `tabSales Invoice` where docstatus = 1 and company = %s and posting_date >= %s
		and ifnull(custom_estado_dian, '') not in ('Autorizada', 'Autorizada en pruebas')""",
		(cfg.company, add_days(nowdate(), -60)))[0][0] if hay_dian else 0
	fc_borrador = frappe.db.count("Sales Invoice", {"docstatus": 0, "company": cfg.company, "is_return": 0})
	atrasadas = len([c for c in cola if c["estado"] == "preparar" and c["horas"] >= cfg.horas_serializar])
	viejos = [t for t in traslados if t["dias"] > cfg.dias_traslado]
	recepciones = recepciones_por_serializar(cfg)
	devoluciones = devoluciones_por_recibir(cfg)
	out = {
		"config": {"currency": cfg.currency, "dias_traslado": cfg.dias_traslado, "horas_serializar": cfg.horas_serializar, "sla_horas": cfg.sla_horas,
				   "usuario": frappe.utils.get_fullname(frappe.session.user)},
		"tiles": {
			"sin_pago": cont["pago"], "preparar": cont["preparar"], "preparar_atrasadas": atrasadas,
			"despachar": cont["despachar"], "traslados_viejos": len(viejos), "traslados": len(traslados),
			"traslados_valor": sum(t["valor"] for t in traslados), "por_llegar": len(por_llegar), "por_llegar_valor": sum(x["valor"] for x in por_llegar),
			"pend_dian": cint(pend_dian), "fc_borrador": cint(fc_borrador), "hay_dian": hay_dian,
			"falta_guia_cola": cont["guia"], "dian": cont["dian"],
			"por_facturar": len(por_facturar), "sin_guia": len(sin_guia),
		},
		"cola": cola,
		"rotulos": rotulos_por_gestionar(cfg, cola),
		"formato_rotulo": _formato_rotulo(),
		"vendedores": sorted({c["vendedor"] for c in cola if c["vendedor"]}),
		"sedes": sorted({s for c in cola for s in (c["origen"], c["destino"]) if s}),
		"traslados": traslados,
		"por_llegar": por_llegar,
		"sin_guia": sin_guia[:30],
		"por_facturar": por_facturar[:30],
		"recepciones_por_serializar": recepciones,
		"stock_critico": stock_critico(cfg),
		"devoluciones": devoluciones,
		"rendimiento": rendimiento_hoy(cfg),
		"heatmap": heatmap_despachos(cfg),
		"tiempos": tiempos_despacho(cfg),
		"top_movidos": top_movidos(cfg),
		"mapa_bodegas": mapa_bodegas(cfg),
	}
	try:
		from luzoft_tablero.api_areas import avisos_datos

		out["avisos"] = avisos_datos(cfg)
		if cfg.bodegas_tercero:
			out["tercero"] = sorted(_sede(cfg, b) for b in cfg.bodegas_tercero)
	except Exception:
		out["avisos"] = []
	try:
		from luzoft_tablero.api_areas import bodega

		out["areas"] = bodega(cfg, getdate(nowdate()), out["tiles"], traslados, por_llegar, devoluciones, recepciones, por_facturar)
	except Exception:
		frappe.log_error(title="Executive 360: indicadores de bodega")
		out["areas"] = []
	return out


def _formato_rotulo():
	f = frappe.db.get_single_value("Configuracion Tablero", "formato_rotulo")
	if not f and frappe.db.exists("Print Format", "Rótulo de Despacho Personalizado"):
		f = "Rótulo de Despacho Personalizado"
	return f or ""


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


DIAN_OK = ("Autorizada", "Autorizada en pruebas")


def _ciudades(names):
	names = [n for n in set(names) if n]
	if not names:
		return {}
	return dict(frappe.db.sql("select name, city from `tabAddress` where name in %s", (names,)))


def _dn_borradores(cfg, so_names, si_names):
	"""Notas de entrega en borrador ligadas a órdenes o facturas, con sus seriales."""
	if not so_names and not si_names:
		return []
	rows = frappe.db.sql(
		"""select dni.against_sales_order as so, dni.against_sales_invoice as si, dni.parent as dn, dni.item_code, dni.stock_qty,
			dni.serial_no, dni.serial_and_batch_bundle, it.has_serial_no, dn.transporter_name, dn.lr_no, dn.creation as dn_creation,
			dn.set_target_warehouse, dn.set_warehouse, dn.e360_rotulo_impreso as rotulo
		from `tabDelivery Note Item` dni join `tabDelivery Note` dn on dn.name = dni.parent
		join `tabItem` it on it.name = dni.item_code
		where dn.docstatus = 0 and dn.is_return = 0 and dn.company = %(c)s
			and (dni.against_sales_order in %(so)s or dni.against_sales_invoice in %(si)s)""",
		{"c": cfg.company, "so": so_names or ["-"], "si": si_names or ["-"]}, as_dict=True)
	return _serial_count(rows)


def cola_despachos(cfg):
	"""Cola de despacho: facturas pendientes de entregar (y órdenes de venta aún sin facturar), con su siguiente paso.
	Una factura entregada por transportadora sin guía queda marcada "falta guía"; una entregada cuya factura no está
	autorizada por la DIAN queda en gris ("esperando DIAN")."""
	hay_dian = frappe.db.has_column("Sales Invoice", "custom_estado_dian")
	sis = frappe.db.sql(
		f"""select si.name, si.customer, si.customer_name, si.posting_date, si.creation, si.due_date, si.outstanding_amount,
			si.rounded_total, si.grand_total, si.set_warehouse, si.owner, ifnull(si.shipping_address_name, si.customer_address) as dir,
			{"si.custom_estado_dian" if hay_dian else "''"} as dian,
			(select st.sales_person from `tabSales Team` st where st.parent = si.name and st.parenttype = 'Sales Invoice'
				order by st.allocated_percentage desc limit 1) as vendedor
		from `tabSales Invoice` si
		where si.docstatus = 1 and si.is_return = 0 and si.update_stock = 0 and si.company = %(c)s
			and si.posting_date >= %(d)s""", {"c": cfg.company, "d": add_days(nowdate(), -120)}, as_dict=True)
	si_items = defaultdict(list)
	if sis:
		for i in frappe.db.sql(
			"""select sii.parent, sii.item_code, sii.stock_qty, sii.delivered_qty * sii.conversion_factor as entregado, sii.warehouse,
				sii.sales_order, it.has_serial_no
			from `tabSales Invoice Item` sii join `tabItem` it on it.name = sii.item_code and it.is_stock_item = 1
			where sii.parent in %s""", ([x.name for x in sis],), as_dict=True):
			si_items[i.parent].append(i)
	sos = frappe.db.sql(
		"""select so.name, so.customer, so.customer_name, so.transaction_date as posting_date, so.creation, so.base_net_total,
			so.rounded_total, so.grand_total, so.advance_paid, so.set_warehouse, so.owner,
			ifnull(so.shipping_address_name, so.customer_address) as dir, '' as dian,
			(select st.sales_person from `tabSales Team` st where st.parent = so.name and st.parenttype = 'Sales Order'
				order by st.allocated_percentage desc limit 1) as vendedor,
			(select max(ps.due_date) from `tabPayment Schedule` ps where ps.parent = so.name and ps.parenttype = 'Sales Order') as vence
		from `tabSales Order` so
		where so.docstatus = 1 and so.company = %(c)s and so.status not in ('Closed', 'On Hold', 'Completed')
			and so.per_delivered < 99.99 and ifnull(so.per_billed, 0) = 0""", {"c": cfg.company}, as_dict=True)
	so_items = defaultdict(list)
	if sos:
		for i in frappe.db.sql(
			"""select soi.parent, soi.item_code, soi.stock_qty, soi.delivered_qty * soi.conversion_factor as entregado, soi.warehouse,
				it.has_serial_no
			from `tabSales Order Item` soi join `tabItem` it on it.name = soi.item_code and it.is_stock_item = 1
			where soi.parent in %s""", ([x.name for x in sos],), as_dict=True):
			so_items[i.parent].append(i)
	# lo que despacha un tercero desde su bodega (Mercado Libre Full) no lo prepara la bodega propia
	ter = cfg.get("bodegas_tercero") or set()
	if ter:
		def de_tercero(x, items):
			return all(i.warehouse in ter for i in items) if items else (x.set_warehouse in ter)
		sis = [x for x in sis if not de_tercero(x, si_items.get(x.name))]
		sos = [x for x in sos if not de_tercero(x, so_items.get(x.name))]
	# notas de entrega en borrador de cada documento (una factura también "ve" las de sus órdenes)
	si_sos = {k: {i.sales_order for i in v if i.sales_order} for k, v in si_items.items()}
	borr = _dn_borradores(cfg, [x.name for x in sos] + [o for v in si_sos.values() for o in v], [x.name for x in sis])
	por_so, por_si = defaultdict(list), defaultdict(list)
	for r in borr:
		if r.si:
			por_si[r.si].append(r)
		elif r.so:
			por_so[r.so].append(r)
	# guías: última nota enviada de cada factura (para "falta guía" y DIAN)
	enviadas = {}
	if sis:
		for r in frappe.db.sql(
			"""select dni.against_sales_invoice as si, dn.name, dn.transporter_name, dn.lr_no, dn.e360_rotulo_impreso as rotulo
			from `tabDelivery Note Item` dni join `tabDelivery Note` dn on dn.name = dni.parent
			where dn.docstatus = 1 and dn.is_return = 0 and dni.against_sales_invoice in %s order by dn.creation""",
			([x.name for x in sis],), as_dict=True):
			enviadas[r.si] = r
	ciudad = _ciudades([x.dir for x in sis] + [x.dir for x in sos])
	ahora = now_datetime()
	cola = []

	def fila(doc, dt, lineas, b, pagado, total):
		pend = sum(max(flt(i.stock_qty) - flt(i.entregado), 0) for i in lineas)
		refs = len({i.item_code for i in lineas})
		ser_req = sum(max(flt(i.stock_qty) - flt(i.entregado), 0) for i in lineas if i.has_serial_no)
		ser_ok = sum(min(r.seriales, flt(r.stock_qty)) for r in b if r.has_serial_no)
		env = enviadas.get(doc.name) if dt == "Sales Invoice" else None
		if pend <= 0:
			if dt == "Sales Invoice" and doc.dian is not None and frappe.db.has_column("Sales Invoice", "custom_estado_dian") \
					and (doc.dian or "") not in DIAN_OK and env:
				estado, paso = "dian", "Esperando DIAN"
			else:
				return None
		elif not pagado:
			estado, paso = "pago", "Confirmar pago"
		elif not b:
			estado, paso = "preparar", "Separar mercancía"
		elif ser_req and ser_ok < ser_req:
			estado, paso = "preparar", f"Serializar · {int(ser_ok)}/{int(ser_req)}"
		else:
			estado, paso = "despachar", "Despachar"
		horas = time_diff_in_hours(ahora, get_datetime(doc.creation))
		dn = b[0] if b else env
		transporte = (dn.transporter_name if dn else "") or ""
		cola.append({
			"doctype": dt, "doc": doc.name, "so": doc.name if dt == "Sales Order" else None, "dn": dn.name if env and not b else (b[0].dn if b else None),
			"dn_borrador": bool(b), "cliente": doc.customer_name, "customer": doc.customer, "vendedor": doc.vendedor or "",
			"estado": estado, "paso": paso, "atrasada": estado == "preparar" and horas >= 24,
			"und": pend, "refs": refs, "ser_req": ser_req, "ser_ok": ser_ok, "ser_falta": max(ser_req - ser_ok, 0),
			"transporte": transporte, "falta_guia": bool(transporte) and not (dn and dn.lr_no),
			"rotulo": bool(dn and dn.rotulo), "ciudad": ciudad.get(doc.dir) or "",
			"credito": pagado and not (dt == "Sales Invoice" and flt(doc.outstanding_amount) <= 0), "total": total,
			"creado": str(doc.creation)[:16], "horas": round(horas, 1), "dias": int(horas // 24),
			"origen": _sede(cfg, doc.set_warehouse or (lineas[0].warehouse if lineas else "")),
			"destino": _sede(cfg, b[0].set_target_warehouse) if b and b[0].set_target_warehouse else "",
			"dian": doc.dian or "", "usuario": doc.owner,
		})

	for x in sis:
		lineas = si_items.get(x.name, [])
		if not lineas:
			continue
		b = por_si.get(x.name, []) + [r for o in si_sos.get(x.name, ()) for r in por_so.get(o, [])]
		contado = not x.due_date or getdate(x.due_date) <= getdate(x.posting_date)
		total = flt(x.rounded_total) or flt(x.grand_total)
		fila(x, "Sales Invoice", lineas, b, not contado or flt(x.outstanding_amount) <= 1, total)
	for x in sos:
		lineas = so_items.get(x.name, [])
		if not lineas:
			continue
		total = flt(x.rounded_total) or flt(x.grand_total)
		credito = bool(x.vence and getdate(x.vence) > getdate(x.posting_date))
		fila(x, "Sales Order", lineas, por_so.get(x.name, []), credito or flt(x.advance_paid) >= total - 1, total)
	orden = {"pago": 0, "preparar": 1, "despachar": 2, "dian": 3}
	cola.sort(key=lambda c: (orden[c["estado"]], -c["horas"]))
	return cola


def rotulos_por_gestionar(cfg, cola):
	"""Notas de entrega listas (borrador completo o enviadas hoy/ayer) cuyo rótulo no se ha impreso."""
	out = []
	for c in cola:
		if c["dn"] and not c["rotulo"] and c["estado"] in ("despachar", "dian"):
			out.append({"dn": c["dn"], "doc": c["doc"], "cliente": c["cliente"], "ciudad": c["ciudad"],
						"transporte": c["transporte"] or "Mensajero", "usuario": c["usuario"], "min": int(c["horas"] * 60)})
	for r in frappe.db.sql(
		"""select dn.name, dn.customer_name, dn.transporter_name, dn.owner, dn.creation,
			(select a.city from `tabAddress` a where a.name = ifnull(dn.shipping_address_name, dn.customer_address)) as ciudad,
			(select max(dni.against_sales_invoice) from `tabDelivery Note Item` dni where dni.parent = dn.name) as si
		from `tabDelivery Note` dn
		where dn.docstatus = 1 and dn.is_return = 0 and dn.company = %(c)s and dn.posting_date >= %(d)s
			and dn.e360_rotulo_impreso is null""", {"c": cfg.company, "d": add_days(nowdate(), -1)}, as_dict=True):
		if any(o["dn"] == r.name for o in out):
			continue
		out.append({"dn": r.name, "doc": r.si or r.name, "cliente": r.customer_name, "ciudad": r.ciudad or "",
					"transporte": r.transporter_name or "Mensajero", "usuario": r.owner,
					"min": int(time_diff_in_hours(now_datetime(), get_datetime(r.creation)) * 60)})
	return sorted(out, key=lambda x: -x["min"])[:20]


@frappe.whitelist()
def marcar_rotulo(dn):
	"""El rótulo se imprimió: sale de la cola de rótulos."""
	P.check(PAGE, "e360-bodega", "tablero-gerencial")
	doc = frappe.get_doc("Delivery Note", dn)
	doc.check_permission("read")
	doc.db_set("e360_rotulo_impreso", now_datetime(), update_modified=False)
	return True


@frappe.whitelist()
def poner_guia(dn, guia):
	"""Registra el número de guía de la transportadora en una nota de entrega (también ya enviada)."""
	P.check(PAGE, "e360-bodega", "tablero-gerencial")
	guia = (guia or "").strip()
	if not guia:
		frappe.throw("Escribe el número de guía.")
	doc = frappe.get_doc("Delivery Note", dn)
	doc.check_permission("write")
	if doc.docstatus == 2:
		frappe.throw("La nota de entrega está cancelada.")
	doc.db_set("lr_no", guia)
	if not doc.lr_date:
		doc.db_set("lr_date", nowdate())
	doc.add_comment("Info", f"Número de guía registrado desde Executive 360: {guia}")
	return guia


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
	arts = defaultdict(list)
	if rows:
		for a in frappe.db.sql("""select parent, item_code from `tabPurchase Order Item` where parent in %s
			and received_qty < qty order by idx""", ([r.name for r in rows],), as_dict=True):
			arts[a.parent].append(a.item_code)
	return [{"name": r.name, "proveedor": r.supplier_name, "fecha": str(r.transaction_date), "llega": str(r.schedule_date) if r.schedule_date else None,
			 "atraso": date_diff(hoy, r.schedule_date) if r.schedule_date else 0, "valor": flt(r.base_net_total),
			 "recibido": flt(r.per_received), "pend": flt(r.pend), "dias": date_diff(hoy, r.transaction_date),
			 "items": arts.get(r.name, [])[:2], "mas": max(len(arts.get(r.name, [])) - 2, 0)} for r in rows]


def notas_sin_guia(cfg, dias=30):
	rows = frappe.db.sql(
		"""select name, customer_name, posting_date, transporter_name, base_net_total, creation,
			(select a.city from `tabAddress` a where a.name = ifnull(shipping_address_name, customer_address)) as ciudad,
			(select a.state from `tabAddress` a where a.name = ifnull(shipping_address_name, customer_address)) as depto,
			(select max(dni.against_sales_invoice) from `tabDelivery Note Item` dni where dni.parent = `tabDelivery Note`.name) as si
		from `tabDelivery Note`
		where docstatus = 1 and is_return = 0 and company = %(c)s and posting_date >= %(d)s
			and ifnull(transporter, '') != '' and ifnull(lr_no, '') = ''
		order by posting_date""", {"c": cfg.company, "d": add_days(nowdate(), -dias)}, as_dict=True)
	hoy = getdate(nowdate())
	return [{"name": r.name, "doc": r.si or r.name, "cliente": r.customer_name, "fecha": str(r.posting_date), "transporte": r.transporter_name,
			 "ciudad": ", ".join(x for x in (r.ciudad, r.depto) if x), "valor": flt(r.base_net_total), "dias": date_diff(hoy, r.posting_date),
			 "horas": round(time_diff_in_hours(now_datetime(), get_datetime(r.creation)), 1)} for r in rows]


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
		"fcs": cuenta("Purchase Invoice"),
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
