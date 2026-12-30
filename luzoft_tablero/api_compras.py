"""Executive 360 · Compras ("Centro de Compras"): qué pedir hoy, a quién y cuánto.

Velocidad ponderada (u/día) = 50% últimos 7 días + 30% últimos 30 + 20% últimos 90, según las salidas
reales de inventario por venta (notas de entrega y facturas que mueven inventario).
Mínimo = el mayor entre el nivel de reorden manual del artículo y velocidad × 30 × meses de cobertura.
Sugerencia = mínimo + velocidad × tiempo de entrega − stock − lo que ya viene en OC − lo que viene en traslado.
"""

import math
from collections import defaultdict
from statistics import median

import frappe
from frappe.utils import add_days, cint, date_diff, flt, getdate, nowdate

from luzoft_tablero import permisos as P
from luzoft_tablero.tablero_gerencial import datos as D

PAGE = "e360-compras"


def _cfg():
	cfg = D.config()
	c = frappe.get_cached_doc("Configuracion Tablero")
	cfg.meses = flt(c.get("compras_meses_cobertura")) or 1.5
	cfg.lead = cint(c.get("compras_lead_time")) or 10
	cfg.listas_margen = [l.strip() for l in (c.get("compras_listas_margen") or "").replace(",", "\n").split("\n") if l.strip()][:4]
	return cfg


def _bodegas(cfg, sede=None):
	"""Bodegas de la sede elegida (una bodega o un grupo) o todas las de la empresa, sin tránsito."""
	if sede:
		lft, rgt = frappe.db.get_value("Warehouse", sede, ["lft", "rgt"])
		return frappe.get_all("Warehouse", filters={"lft": [">=", lft], "rgt": ["<=", rgt], "is_group": 0, "company": cfg.company},
							  pluck="name")
	return frappe.get_all("Warehouse", filters={"is_group": 0, "company": cfg.company, "warehouse_type": ["!=", "Transit"]}, pluck="name")


@frappe.whitelist()
def get_compras(sede=None):
	P.check(PAGE)
	cfg = _cfg()
	hoy = getdate(nowdate())
	bodegas = _bodegas(cfg, sede)
	todas = _bodegas(cfg)
	items = _items(cfg, hoy, bodegas, todas)
	activos = [i for i in items if i["estado"] != "inactivo"]
	cont = defaultdict(lambda: {"n": 0, "valor": 0.0})
	for i in activos:
		cont[i["estado"]]["n"] += 1
		cont[i["estado"]]["valor"] += i["inversion"]
	pedir = [i for i in activos if i["sugerencia"] > 0]
	agotados = [i for i in activos if i["estado"] == "sin_stock"]
	oc = ordenes_pendientes(cfg)
	return {
		"config": {"currency": cfg.currency, "meses": cfg.meses, "lead": cfg.lead, "listas": cfg.listas_margen,
				   "sedes": frappe.get_all("Warehouse", filters={"company": cfg.company, "warehouse_type": ["!=", "Transit"]},
										   fields=["name", "is_group"], order_by="lft"), "sede": sede},
		"kpis": {
			"pedir": len(pedir), "inversion": sum(i["inversion"] for i in pedir),
			"agotados": len(agotados), "agotados_por_pedir": len([i for i in agotados if i["sugerencia"] > 0]),
			"poco": cont["poco"]["n"] + cont["ordenar"]["n"], "cubierto": cont["cubierto"]["n"], "sin_demanda": cont["sin_demanda"]["n"],
			"sin_proveedor": len([i for i in pedir if not i["proveedor"]]),
			"en_traslado": len([i for i in activos if i["traslado"] > 0]),
			"en_oc": len([i for i in activos if i["en_oc"] > 0]),
		},
		"oc": oc,
		"decision": _decision(pedir),
		"items": items,
		"niveles": _niveles(items),
		"perdidas": ventas_perdidas(cfg, items),
		"traslados": _traslado_antes(items, sede),
		"matriz": _matriz(activos, cfg),
		"avisos": _avisos(cfg),
		"agotarse": sorted([i for i in activos if i["ritmo"] > 0 and i["stock"] > 0], key=lambda i: i["dias"])[:10],
	}


def _salidas(cfg, desde, bodegas):
	"""Unidades vendidas por artículo y ventana (7/30/90 días y los 30 anteriores)."""
	hoy = getdate(nowdate())
	# la demanda sale de lo facturado (aunque la factura no mueva inventario) y de las remisiones aún sin facturar;
	# las devoluciones restan
	rows = frappe.db.sql(
		"""select sii.item_code, si.posting_date, sii.stock_qty as qty from `tabSales Invoice Item` sii
		join `tabSales Invoice` si on si.name = sii.parent
		where si.docstatus = 1 and si.company = %(c)s and si.posting_date >= %(d)s
			and (sii.warehouse in %(w)s or ifnull(sii.warehouse, '') = '')
		union all
		select dni.item_code, dn.posting_date, dni.stock_qty as qty from `tabDelivery Note Item` dni
		join `tabDelivery Note` dn on dn.name = dni.parent
		where dn.docstatus = 1 and dn.is_return = 0 and dn.company = %(c)s and dn.posting_date >= %(d)s
			and dn.status = 'To Bill' and dni.warehouse in %(w)s""",
		{"c": cfg.company, "d": desde, "w": bodegas or ["-"]}, as_dict=True)
	out = defaultdict(lambda: {"d7": 0.0, "d30": 0.0, "d90": 0.0, "p30": 0.0})
	for r in rows:
		dias = date_diff(hoy, r.posting_date)
		x = out[r.item_code]
		if dias < 7:
			x["d7"] += flt(r.qty)
		if dias < 30:
			x["d30"] += flt(r.qty)
		elif dias < 60:
			x["p30"] += flt(r.qty)
		if dias < 90:
			x["d90"] += flt(r.qty)
	return out


def _items(cfg, hoy, bodegas, todas):
	it = frappe.db.sql(
		"""select i.name, i.item_name, i.brand, i.item_group, i.disabled, ifnull(i.lead_time_days, 0) as lead,
			i.valuation_rate, i.last_purchase_rate,
			(select idf.default_supplier from `tabItem Default` idf where idf.parent = i.name and idf.company = %(c)s limit 1) as proveedor,
			(select max(ir.warehouse_reorder_level) from `tabItem Reorder` ir where ir.parent = i.name) as reorden
		from `tabItem` i where i.is_stock_item = 1 and i.has_variants = 0""", {"c": cfg.company}, as_dict=True)
	stock = defaultdict(float)
	stock_otras = defaultdict(lambda: defaultdict(float))
	valor = {}
	for b in frappe.db.sql("select item_code, warehouse, actual_qty, valuation_rate from `tabBin` where warehouse in %s", (todas or ["-"],), as_dict=True):
		if b.warehouse in bodegas:
			stock[b.item_code] += flt(b.actual_qty)
		elif flt(b.actual_qty) > 0:
			stock_otras[b.item_code][b.warehouse] += flt(b.actual_qty)
		if flt(b.valuation_rate):
			valor[b.item_code] = flt(b.valuation_rate)
	transito = defaultdict(float)
	for r in frappe.db.sql(
		"""select sed.item_code, sum(sed.transfer_qty - ifnull(sed.transferred_qty, 0)) from `tabStock Entry Detail` sed
		join `tabStock Entry` se on se.name = sed.parent
		where se.docstatus = 1 and se.add_to_transit = 1 and ifnull(se.per_transferred, 0) < 100 and se.company = %s
		group by sed.item_code""", cfg.company):
		transito[r[0]] = flt(r[1])
	en_oc, oc_doc, ult_prov = defaultdict(float), {}, {}
	for r in frappe.db.sql(
		"""select poi.item_code, poi.parent, po.supplier, (poi.stock_qty - poi.received_qty * poi.conversion_factor) as pend
		from `tabPurchase Order Item` poi join `tabPurchase Order` po on po.name = poi.parent
		where po.docstatus = 1 and po.company = %s and po.status in ('To Receive and Bill', 'To Receive')
			and poi.received_qty * poi.conversion_factor < poi.stock_qty""", cfg.company, as_dict=True):
		en_oc[r.item_code] += flt(r.pend)
		oc_doc[r.item_code] = r.parent
	for r in frappe.db.sql(
		"""select poi.item_code, po.supplier from `tabPurchase Order Item` poi join `tabPurchase Order` po on po.name = poi.parent
		where po.docstatus = 1 and po.company = %s order by po.transaction_date asc""", cfg.company):
		ult_prov[r[0]] = r[1]
	sal = _salidas(cfg, add_days(hoy, -90), bodegas)
	precios = defaultdict(dict)
	if cfg.listas_margen:
		for r in frappe.db.sql("select item_code, price_list, price_list_rate from `tabItem Price` where price_list in %s",
							   (cfg.listas_margen,), as_dict=True):
			precios[r.item_code][r.price_list] = flt(r.price_list_rate)
	out = []
	for i in it:
		s = sal.get(i.name, {"d7": 0, "d30": 0, "d90": 0, "p30": 0})
		ritmo = 0.5 * s["d7"] / 7 + 0.3 * s["d30"] / 30 + 0.2 * s["d90"] / 90
		lead = cint(i.lead) or cfg.lead
		minimo = max(flt(i.reorden), ritmo * 30 * cfg.meses)
		st = stock.get(i.name, 0.0)
		viene = en_oc.get(i.name, 0) + transito.get(i.name, 0)
		sug = max(0, math.ceil(minimo + ritmo * lead - max(st, 0) - viene)) if ritmo > 0 or flt(i.reorden) > 0 else 0
		dias = max(st, 0) / ritmo if ritmo > 0 else None
		if i.disabled:
			estado = "inactivo"
		elif ritmo <= 0 and flt(i.reorden) <= 0:
			estado = "sin_demanda"
		elif st <= 0:
			estado = "sin_stock"
		elif dias is not None and dias <= lead:
			estado = "ordenar"
		elif st < minimo:
			estado = "poco"
		else:
			estado = "cubierto"
		if s["d30"] > s["p30"] * 1.15:
			tend = "creciendo"
		elif s["d30"] < s["p30"] * 0.85:
			tend = "decreciendo"
		elif s["d30"] or s["p30"]:
			tend = "estable"
		else:
			tend = "sin_datos"
		costo = flt(i.last_purchase_rate) or valor.get(i.name) or flt(i.valuation_rate)
		margenes = {l: (round(100 * (p - costo) / p, 1) if p and costo else None) for l, p in precios.get(i.name, {}).items()}
		otras = stock_otras.get(i.name, {})
		out.append({
			"item": i.name, "nombre": i.item_name, "marca": i.brand or "", "grupo": i.item_group,
			"stock": st, "d7": s["d7"], "d30": s["d30"], "ritmo": round(ritmo, 2), "minimo": math.ceil(minimo),
			"dias": round(dias, 1) if dias is not None else None, "lead": lead, "sugerencia": sug,
			"inversion": sug * costo, "costo": costo, "estado": estado, "tendencia": tend,
			"proveedor": i.proveedor or ult_prov.get(i.name) or "", "en_oc": en_oc.get(i.name, 0), "oc": oc_doc.get(i.name),
			"traslado": transito.get(i.name, 0), "otras_sedes": round(sum(otras.values())),
			"otras": [{"bodega": k.replace(f" - {cfg.abbr}", "") if cfg.abbr else k, "qty": v} for k, v in sorted(otras.items(), key=lambda x: -x[1])][:3],
			"margenes": margenes,
		})
	orden = {"sin_stock": 0, "ordenar": 1, "poco": 2, "cubierto": 3, "sin_demanda": 4, "inactivo": 5}
	out.sort(key=lambda x: (orden[x["estado"]], -x["ritmo"]))
	return out


def ordenes_pendientes(cfg):
	hoy = getdate(nowdate())
	rows = frappe.db.sql(
		"""select po.name, po.supplier_name, po.transaction_date, po.schedule_date, po.base_net_total, po.per_received
		from `tabPurchase Order` po where po.docstatus = 1 and po.company = %s and po.status in ('To Receive and Bill', 'To Receive')
		order by po.transaction_date""", cfg.company, as_dict=True)
	filas = [{"name": r.name, "proveedor": r.supplier_name, "fecha": str(r.transaction_date), "llega": str(r.schedule_date) if r.schedule_date else None,
			  "dias": date_diff(hoy, r.transaction_date), "atraso": date_diff(hoy, r.schedule_date) if r.schedule_date else 0,
			  "valor": flt(r.base_net_total) * (1 - flt(r.per_received) / 100), "recibido": flt(r.per_received)} for r in rows]
	items_oc = {x[0] for x in frappe.db.sql(
		"""select distinct poi.item_code from `tabPurchase Order Item` poi join `tabPurchase Order` po on po.name = poi.parent
		where po.docstatus = 1 and po.company = %s and po.status in ('To Receive and Bill', 'To Receive')""", cfg.company)}
	esperan = 0
	if items_oc:
		esperan = cint(frappe.db.sql(
			"""select count(distinct so.name) from `tabSales Order` so join `tabSales Order Item` soi on soi.parent = so.name
			where so.docstatus = 1 and so.company = %(c)s and so.per_delivered < 100 and so.status not in ('Closed', 'On Hold')
				and soi.item_code in %(i)s and so.advance_paid >= so.rounded_total - 1""", {"c": cfg.company, "i": list(items_oc)})[0][0])
	dias = [f["dias"] for f in filas]
	return {"filas": filas, "n": len(filas), "valor": sum(f["valor"] for f in filas),
			"min": min(dias) if dias else 0, "max": max(dias) if dias else 0, "viejas": len([d for d in dias if d > 15]),
			"ventas_esperan": esperan}


def _decision(pedir):
	g = defaultdict(lambda: {"refs": 0, "valor": 0.0, "items": [], "sin_stock": 0})
	for i in pedir:
		x = g[i["proveedor"] or ""]
		x["refs"] += 1
		x["valor"] += i["inversion"]
		x["sin_stock"] += 1 if i["estado"] == "sin_stock" else 0
		x["items"].append({"item": i["item"], "qty": i["sugerencia"], "costo": i["costo"]})
	nombres = dict(frappe.get_all("Supplier", fields=["name", "supplier_name"], as_list=True))
	filas = sorted(({"proveedor": k, "nombre": nombres.get(k, k) if k else "Sin proveedor", **v} for k, v in g.items()), key=lambda x: -x["valor"])
	return {"proveedores": len([f for f in filas if f["proveedor"]]), "refs": sum(f["refs"] for f in filas),
			"valor": sum(f["valor"] for f in filas), "filas": filas}


def _niveles(items):
	niv = [("sin_stock", "🚨 Sin stock"), ("ordenar", "⚠️ Ordenar ya"), ("poco", "⏳ Alcanza para poco"),
		   ("cubierto", "✅ Stock saludable"), ("sin_demanda", "🐢 Sin movimiento"), ("inactivo", "⚫ Inactivo")]
	out = []
	for k, l in niv:
		x = [i for i in items if i["estado"] == k]
		out.append({"key": k, "label": l, "n": len(x), "valor": sum(i["inversion"] for i in x)})
	return out


def ventas_perdidas(cfg, items, dias=30):
	"""Cotizaciones vivas (últimos 30 días, sin orden) que piden referencias hoy sin stock."""
	sin = {i["item"] for i in items if i["stock"] <= 0}
	if not sin:
		return {"total": 0, "refs": 0, "unidades": 0, "filas": []}
	rows = frappe.db.sql(
		"""select qi.item_code, qi.item_name, sum(qi.stock_qty) as qty, sum(qi.base_net_amount) as valor, count(distinct q.name) as cot
		from `tabQuotation Item` qi join `tabQuotation` q on q.name = qi.parent
		where q.docstatus = 1 and q.company = %(c)s and q.status in ('Open', 'Replied', 'Partially Ordered')
			and q.transaction_date >= %(d)s and qi.item_code in %(i)s
		group by qi.item_code order by valor desc""", {"c": cfg.company, "d": add_days(nowdate(), -dias), "i": list(sin)}, as_dict=True)
	return {"total": sum(flt(r.valor) for r in rows), "refs": len(rows), "unidades": sum(flt(r.qty) for r in rows),
			"filas": [{"item": r.item_code, "nombre": r.item_name, "qty": flt(r.qty), "valor": flt(r.valor), "cot": cint(r.cot)} for r in rows[:10]]}


def _traslado_antes(items, sede):
	"""Críticos en la sede elegida que tienen stock en otras bodegas."""
	if not sede:
		return {"sede": None, "n": 0, "filas": []}
	crit = [i for i in items if i["estado"] in ("sin_stock", "ordenar", "poco") and i["otras_sedes"] > 0]
	crit.sort(key=lambda i: -i["ritmo"])
	origen = defaultdict(int)
	for i in crit:
		for o in i["otras"][:1]:
			origen[o["bodega"]] += 1
	return {"sede": sede, "n": len(crit), "filas": crit[:10], "origenes": sorted(origen.items(), key=lambda x: -x[1])}


def _matriz(activos, cfg):
	vend = [i for i in activos if i["ritmo"] > 0]
	if not vend:
		return {"corte": 0, "cuadros": {}}
	corte = median([i["ritmo"] * 7 for i in vend])
	q = defaultdict(list)
	for i in vend:
		imp = i["ritmo"] * 7 >= corte
		urg = i["dias"] is None or i["dias"] <= i["lead"]
		k = "urgente_importante" if imp and urg else "urgente" if urg else "importante" if imp else "baja"
		q[k].append(i)
	for k in q:
		q[k].sort(key=lambda i: -i["ritmo"])
	return {"corte": round(corte, 1), "cuadros": {k: {"n": len(v), "top": v[:5]} for k, v in q.items()}}


@frappe.whitelist()
def armar_oc(proveedor, items):
	"""Crea una Orden de Compra en BORRADOR con las sugerencias de un proveedor (no la envía)."""
	P.check(PAGE)
	items = frappe.parse_json(items)
	cfg = D.config()
	if not proveedor:
		frappe.throw("Primero asigna un proveedor a estas referencias.")
	po = frappe.get_doc({
		"doctype": "Purchase Order", "supplier": proveedor, "company": cfg.company,
		"transaction_date": nowdate(), "schedule_date": add_days(nowdate(), _cfg().lead),
		"items": [{"item_code": i["item"], "qty": i["qty"], "rate": flt(i.get("costo")), "schedule_date": add_days(nowdate(), _cfg().lead)}
				  for i in items if flt(i.get("qty")) > 0],
	})
	po.insert()  # respeta los permisos del usuario
	return po.name


@frappe.whitelist()
def proyeccion(item, sede=None, dias=60):
	"""Stock día a día si no se compra nada (lo que viene en OC entra en su fecha de llegada)."""
	P.check(PAGE)
	cfg = _cfg()
	bodegas = _bodegas(cfg, sede)
	fila = next((i for i in _items(cfg, getdate(nowdate()), bodegas, _bodegas(cfg)) if i["item"] == item), None)
	if not fila:
		return None
	llegadas = defaultdict(float)
	for r in frappe.db.sql(
		"""select ifnull(poi.schedule_date, po.schedule_date) as f, sum(poi.stock_qty - poi.received_qty * poi.conversion_factor) as q
		from `tabPurchase Order Item` poi join `tabPurchase Order` po on po.name = poi.parent
		where po.docstatus = 1 and po.company = %s and poi.item_code = %s and po.status in ('To Receive and Bill', 'To Receive')
		group by f""", (cfg.company, item), as_dict=True):
		llegadas[max(date_diff(r.f, nowdate()), 0)] += flt(r.q)
	serie, st, agota = [], max(fila["stock"], 0), None
	for d in range(cint(dias) + 1):
		st = max(st + llegadas.get(d, 0) - (fila["ritmo"] if d else 0), 0)
		serie.append(round(max(st, 0), 2))
		if agota is None and st <= 0 and fila["ritmo"] > 0:
			agota = d
	return {**fila, "serie": serie, "agota": agota, "fecha_agota": str(add_days(nowdate(), agota)) if agota is not None else None,
			"llegadas": [{"dia": k, "qty": v} for k, v in sorted(llegadas.items())]}



def _avisos(cfg):
	try:
		from luzoft_tablero.api_areas import avisos_datos

		return avisos_datos(cfg)
	except Exception:
		return []
