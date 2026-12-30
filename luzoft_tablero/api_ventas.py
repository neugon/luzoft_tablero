"""Executive 360 · Ventas ("Mi tablero" del vendedor).

Cada vendedor ve sus propios números. Los roles configurados como gerentes de ventas
(y System Manager) pueden elegir cualquier vendedor o ver a todo el equipo.
"""

from collections import defaultdict

import frappe
from frappe.utils import add_days, add_months, cint, date_diff, flt, get_first_day, get_last_day, getdate, nowdate

from luzoft_tablero import permisos as P
from luzoft_tablero.tablero_gerencial import datos as D

PAGE = "e360-ventas"
TODOS = "__todos__"


def _pct(a, b):
	return round(100.0 * flt(a) / flt(b), 1) if flt(b) else None


def _var(a, b):
	return round(100.0 * (flt(a) - flt(b)) / abs(flt(b)), 1) if flt(b) else None


def vendedores_activos():
	return frappe.get_all("Sales Person", filters={"is_group": 0, "enabled": 1}, pluck="name", order_by="name")


def resolver_vendedor(vendedor=None):
	"""Devuelve (vendedor, es_gerente). vendedor = None si el usuario no tiene uno ligado."""
	gerente = P.es_gerente_ventas()
	propio = D.vendedor_por_usuario().get(frappe.session.user)
	if gerente:
		if vendedor:
			return vendedor, True
		return (propio or TODOS), True
	return propio, False


def quien_cotizo(rows):
	"""Vendedor de cada cotización: el de su orden de venta o, si no tiene, el del usuario que la creó."""
	por_usuario = D.vendedor_por_usuario()
	for r in rows:
		r.vendedor = r.vendedor_so or por_usuario.get(r.owner) or "Sin vendedor"
	return rows


def cotizaciones(cfg, desde=None, hasta=None, abiertas=False):
	cond = ""
	p = {"c": cfg.company}
	if desde:
		cond += " and q.transaction_date between %(d)s and %(h)s"
		p.update(d=desde, h=hasta)
	if abiertas:
		cond += " and q.status in ('Open', 'Replied', 'Partially Ordered')"
	rows = frappe.db.sql(
		f"""select q.name, q.transaction_date as fecha, q.valid_till, q.party_name as cliente,
			q.customer_name as cliente_nombre, q.base_net_total as monto, q.status, q.owner,
			(select st.sales_person from `tabSales Order Item` soi join `tabSales Team` st
				on st.parent = soi.parent and st.parenttype = 'Sales Order'
				where soi.prevdoc_docname = q.name and soi.docstatus = 1
				order by st.allocated_percentage desc limit 1) as vendedor_so,
			exists(select 1 from `tabSales Order Item` soi where soi.prevdoc_docname = q.name and soi.docstatus = 1) as convertida
		from `tabQuotation` q
		where q.docstatus = 1 and q.company = %(c)s and q.quotation_to = 'Customer' {cond}""",
		p, as_dict=True)
	return quien_cotizo(rows)


@frappe.whitelist()
def get_ventas(desde=None, hasta=None, vendedor=None, lista=None, cliente=None, inactividad=60):
	P.check(PAGE, "tablero-gerencial")
	cfg = D.config()
	hoy = getdate(nowdate())
	desde, hasta = getdate(desde or get_first_day(hoy)), getdate(hasta or hoy)
	vend, gerente = resolver_vendedor(vendedor)
	base = {
		"config": {"currency": cfg.currency, "usuario": frappe.utils.get_fullname(frappe.session.user)},
		"gerente": gerente,
		"vendedores": vendedores_activos() if gerente else [],
		"vendedor": vend,
		"rango": {"desde": str(desde), "hasta": str(hasta)},
		"vista_gerencia": gerente and P.puede("tablero-gerencial"),
		"listas": frappe.get_all("Price List", filters={"selling": 1, "enabled": 1}, pluck="name", order_by="name"),
	}
	if not vend:
		base["sin_vendedor"] = True
		return base

	es = (lambda r: True) if vend == TODOS else (lambda r: (r.vendedor or "") == vend)
	ant_desde, ant_hasta = D.periodo_anterior(desde, hasta)
	ini = min(add_days(hoy, -400), ant_desde, getdate(f"{hoy.year - 1}-01-01"))
	todas = D.lineas_venta(ini, max(hasta, hoy), cfg)
	mias = [r for r in todas if es(r)]
	if lista:
		mias = [r for r in mias if r.lista == lista]
	q = (cliente or "").strip().lower()
	if q:
		mias = [r for r in mias if q in f"{r.cliente} {r.cliente_nombre}".lower()]
	inactividad = max(cint(inactividad) or 60, 1)
	en = lambda rows, a, b: [r for r in rows if a <= getdate(r.fecha) <= b]  # noqa: E731
	periodo = en(mias, desde, hasta)
	anterior = en(mias, ant_desde, ant_hasta)

	cxc = [c for c in D.saldos_abiertos("Customer", hoy, cfg) if (vend == TODOS or c.vendedor == vend)
		   and (not q or q in f"{c.tercero} {c.tercero_nombre}".lower())]
	vencida = [c for c in cxc if c.dias_vencido > 0]

	out = dict(base)
	out["lista"] = lista
	out["cliente"] = cliente or ""
	out["inactividad"] = inactividad
	out["kpis"] = _kpis(periodo, mias, vencida, hoy, vend)
	out["carrera"] = _carrera(mias, hoy, vend)
	qts_abiertas = [x for x in cotizaciones(cfg, abiertas=True) if (vend == TODOS or x.vendedor == vend)
					and (not q or q in f"{x.cliente} {x.cliente_nombre}".lower())]
	out["para_cerrar"] = _para_cerrar(qts_abiertas, hoy)
	out["pipeline"] = _pipeline(qts_abiertas, hoy)
	out["llegaron"] = _llegaron(qts_abiertas, cfg)
	out["te_deben"] = _te_deben(vencida, periodo)
	out["recomprar"], out["recuperar"] = _clientes_dormidos(mias, desde, hasta, hoy, inactividad)
	out["posicion"] = _posicion(todas, desde, hasta, vend, gerente, cfg)
	out["top_clientes"] = _top(periodo, "cliente", "cliente_nombre")
	out["top_productos"] = _top(periodo, "item", "item_nombre", qty=True)
	out["categorias"] = _categorias(periodo, anterior)
	out["mejores"] = _mejores(periodo, mias)
	out["comision"] = _comision(mias, cxc, hoy, cfg, vend)
	try:
		from luzoft_tablero.api_areas import avisos_datos

		out["avisos"] = avisos_datos(cfg, out["kpis"].get("meta"), out["kpis"].get("mtd"))
	except Exception:
		out["avisos"] = []
	try:
		from luzoft_tablero.api_areas import vendedor as areas_vendedor

		qts_per = [x for x in cotizaciones(cfg, desde, hasta) if (vend == TODOS or x.vendedor == vend)]
		out["areas"] = areas_vendedor(vend, vend == TODOS, desde, hasta, periodo, cxc, qts_abiertas, qts_per, hoy, cfg)
	except Exception:
		frappe.log_error(title="Executive 360: indicadores del vendedor")
		out["areas"] = []
	out["dias_con_venta"] = len({str(r.fecha) for r in mias if get_first_day(hoy) <= getdate(r.fecha) <= hoy and not r.es_nc})
	return out


# ---------------------------------------------------------------- secciones
def _resumen(rows):
	venta = sum(r.venta for r in rows)
	fact = {r.factura for r in rows if not r.es_nc}
	return {"venta": venta, "facturas": len(fact), "ticket": venta / len(fact) if fact else 0,
			"clientes": len({r.cliente for r in rows if not r.es_nc})}


def _kpis(periodo, mias, vencida, hoy, vend):
	s = _resumen(periodo)
	m_ini, m_fin = get_first_day(hoy), get_last_day(hoy)
	mtd = sum(r.venta for r in mias if m_ini <= getdate(r.fecha) <= hoy)
	meta = D.meta_mes(hoy) if vend == TODOS else D.meta_mes(hoy, vendedor=vend)
	trans = date_diff(hoy, m_ini) + 1
	quedan = date_diff(m_fin, hoy)
	ritmo = mtd / trans if trans else 0
	necesita = max(meta - mtd, 0) / quedan if quedan and meta else 0
	proy = ritmo * (date_diff(m_fin, m_ini) + 1)
	return {
		**s, "mtd": mtd, "meta": meta, "pct_meta": _pct(mtd, meta), "falta": max(meta - mtd, 0) if meta else 0,
		"ritmo": ritmo, "necesita": necesita, "proyeccion": proy, "pct_proyeccion": _pct(proy, meta),
		"quedan": quedan, "te_deben": sum(c.saldo for c in vencida),
		"te_deben_clientes": len({c.tercero for c in vencida}),
	}


def _carrera(mias, hoy, vend):
	m_ini, m_fin = get_first_day(hoy), get_last_day(hoy)
	dias_mes = date_diff(m_fin, m_ini) + 1
	por_dia = defaultdict(float)
	for r in mias:
		f = getdate(r.fecha)
		if m_ini <= f <= hoy:
			por_dia[f.day] += r.venta
	acum, real = 0.0, []
	for d in range(1, hoy.day + 1):
		acum += por_dia.get(d, 0)
		real.append({"x": d, "y": acum})
	meta = D.meta_mes(hoy) if vend == TODOS else D.meta_mes(hoy, vendedor=vend)
	ideal_hoy = meta * hoy.day / dias_mes if meta else 0
	proy = acum / hoy.day * dias_mes if hoy.day else 0
	return {"dias_mes": dias_mes, "hoy": hoy.day, "real": real, "meta": meta, "proyeccion": proy,
			"llevas": acum, "vs_ideal": acum - ideal_hoy if meta else None}


def _para_cerrar(qts, hoy):
	frescas = [q for q in qts if date_diff(hoy, q.fecha) <= 30]
	top = sorted(frescas, key=lambda q: -flt(q.monto))[:5]
	return {
		"frescas": len(frescas), "total": len(qts),
		"monto_frescas": sum(flt(q.monto) for q in frescas),
		"top": [{"name": q.name, "cliente": q.cliente_nombre, "monto": flt(q.monto), "dias": date_diff(hoy, q.fecha)} for q in top],
		"top_suma": sum(flt(q.monto) for q in top),
	}


def _pipeline(qts, hoy):
	b = [("0-15", 0, 15), ("16-30", 16, 30), ("31-60", 31, 60), ("+60", 61, 10**6)]
	out = []
	for k, a, z in b:
		rows = [q for q in qts if a <= date_diff(hoy, q.fecha) <= z]
		out.append({"key": k, "n": len(rows), "monto": sum(flt(q.monto) for q in rows)})
	total = sum(x["monto"] for x in out)
	viejas = sum(x["monto"] for x in out if x["key"] in ("31-60", "+60"))
	n_viejas = sum(x["n"] for x in out if x["key"] in ("31-60", "+60"))
	return {"buckets": out, "total": total, "n": len(qts), "viejas": viejas, "n_viejas": n_viejas,
			"pct_viejas": _pct(n_viejas, len(qts)), "frescas": total - viejas}


def _llegaron(qts, cfg, dias=3):
	"""Cotizaciones abiertas con productos que acaban de entrar al inventario."""
	if not qts:
		return []
	names = [q.name for q in qts]
	rows = frappe.db.sql(
		"""select qi.parent as cotizacion, qi.item_code as item, qi.qty as pedida,
			sum(sle.actual_qty) as llegaron, max(sle.posting_date) as fecha
		from `tabQuotation Item` qi
		join `tabStock Ledger Entry` sle on sle.item_code = qi.item_code and sle.is_cancelled = 0
			and sle.actual_qty > 0 and sle.posting_date >= %(d)s
			and sle.voucher_type in ('Purchase Receipt', 'Purchase Invoice', 'Stock Entry')
		where qi.parent in %(q)s
		group by qi.parent, qi.item_code""",
		{"q": names, "d": add_days(nowdate(), -dias)}, as_dict=True)
	info = {q.name: q for q in qts}
	out = []
	for r in rows:
		q = info[r.cotizacion]
		out.append({"cotizacion": r.cotizacion, "item": r.item, "cliente": q.cliente_nombre, "monto": flt(q.monto),
					"llegaron": flt(r.llegaron), "dias": date_diff(nowdate(), r.fecha)})
	return sorted(out, key=lambda x: -x["monto"])[:8]


def _te_deben(vencida, periodo):
	g = defaultdict(lambda: {"saldo": 0.0, "dias": 0, "nombre": "", "docs": 0})
	for c in vencida:
		x = g[c.tercero]
		x["saldo"] += c.saldo
		x["dias"] = max(x["dias"], c.dias_vencido)
		x["nombre"] = c.tercero_nombre
		x["docs"] += 1
	compras = defaultdict(float)
	for r in periodo:
		compras[r.cliente] += r.venta
	filas = sorted(({"cliente": k, **v, "compro": compras.get(k, 0)} for k, v in g.items()), key=lambda x: -x["saldo"])
	alerta = max((f for f in filas if f["compro"] > 0), key=lambda f: f["compro"], default=None)
	viejo = max(filas, key=lambda f: f["dias"], default=None)
	return {"total": sum(f["saldo"] for f in filas), "clientes": len(filas), "top": filas[:5],
			"alerta": alerta, "mas_viejo": viejo}


def _clientes_dormidos(mias, desde, hasta, hoy, inactividad=60):
	"""Por recomprar: compran seguido y ya pasaron del doble de su ritmo.
	Por recuperar: le compraron antes y no han comprado en el periodo."""
	hist = defaultdict(lambda: {"fechas": set(), "venta": 0.0, "nombre": "", "lista": "", "mes": defaultdict(float), "anio": defaultdict(float)})
	hace12 = get_first_day(add_months(hoy, -11))
	for r in mias:
		f = getdate(r.fecha)
		x = hist[r.cliente]
		x["anio"][f.year] += r.venta
		if f >= hace12:
			x["mes"][f"{f.year}-{f.month:02d}"] += r.venta
		if r.es_nc:
			continue
		x["fechas"].add(f)
		x["venta"] += r.venta
		x["nombre"] = r.cliente_nombre
		x["lista"] = r.lista
	recomprar, recuperar = [], []
	en_periodo = {r.cliente for r in mias if desde <= getdate(r.fecha) <= hasta and not r.es_nc}
	meses = [str(get_first_day(add_months(hoy, -i)))[:7] for i in range(11, -1, -1)]
	for c, x in hist.items():
		fechas = sorted(x["fechas"])
		if not fechas:
			continue
		ultima = fechas[-1]
		sin = date_diff(hoy, ultima)
		ritmo = (date_diff(fechas[-1], fechas[0]) / (len(fechas) - 1)) if len(fechas) > 1 else None
		n_meses = max(1, date_diff(hoy, fechas[0]) / 30.0)
		mensual = x["venta"] / n_meses if len(fechas) > 1 else x["venta"]
		fila = {"cliente": c, "nombre": x["nombre"], "lista": x["lista"], "ultima": str(ultima), "sin_comprar": sin,
				"ritmo": round(ritmo) if ritmo else None, "veces": round(sin / ritmo, 1) if ritmo else None,
				"mensual": mensual, "compras": len(fechas), "total": x["venta"],
				"serie": [round(x["mes"].get(m, 0)) for m in meses],
				"anio_ant": x["anio"].get(hoy.year - 1, 0), "anio_act": x["anio"].get(hoy.year, 0)}
		if ritmo and len(fechas) >= 3 and sin > 2 * max(ritmo, 3) and sin <= 180:
			recomprar.append(fila)
		if c not in en_periodo and ultima < desde and sin >= inactividad:
			recuperar.append(fila)
	recomprar.sort(key=lambda f: -f["mensual"])
	recuperar.sort(key=lambda f: -f["mensual"])
	recuperar = recuperar[:200]
	if recuperar:
		contactos = {c.name: c for c in frappe.get_all("Customer", filters={"name": ("in", [f["cliente"] for f in recuperar])},
													   fields=["name", "mobile_no", "email_id"])}
		for f in recuperar:
			c = contactos.get(f["cliente"]) or {}
			f["tel"] = (c.get("mobile_no") or "").strip()
			f["email"] = (c.get("email_id") or "").strip()
	resumen_recuperar = {
		"dormida": sum(f["mensual"] for f in recuperar if f["compras"] > 1),
		"clientes": len(recuperar),
		"fuera_ritmo": len([f for f in recuperar if f["veces"] and f["veces"] >= 3]),
		"b60": len([f for f in recuperar if f["sin_comprar"] < 180]),
		"b180": len([f for f in recuperar if f["sin_comprar"] >= 180]),
	}
	return ({"n": len(recomprar), "top": recomprar[:5]},
			{"resumen": resumen_recuperar, "filas": recuperar, "anio": hoy.year})


def _posicion(todas, desde, hasta, vend, gerente, cfg):
	tot = defaultdict(float)
	for r in todas:
		if desde <= getdate(r.fecha) <= hasta and r.vendedor:
			tot[r.vendedor] += r.venta
	for v in vendedores_activos():
		tot.setdefault(v, 0.0)
	ranking = sorted(tot.items(), key=lambda x: -x[1])
	pos = next((i + 1 for i, (v, _) in enumerate(ranking) if v == vend), None)
	arriba = ranking[pos - 2] if pos and pos > 1 else None
	qts = [q for q in cotizaciones(cfg, desde, hasta) if vend == TODOS or q.vendedor == vend]
	conv = len([q for q in qts if q.convertida])
	return {
		"posicion": pos, "total": len(ranking),
		"ranking": [{"vendedor": v, "venta": x if (gerente or v == vend) else None, "yo": v == vend} for v, x in ranking[:10]],
		"brecha": (arriba[1] - tot.get(vend, 0)) if arriba else None,
		"cotizaciones": len(qts), "convertidas": conv, "conversion": _pct(conv, len(qts)),
	}


def _top(periodo, key, nombre, qty=False):
	g = defaultdict(lambda: {"venta": 0.0, "qty": 0.0, "nombre": ""})
	for r in periodo:
		x = g[r[key]]
		x["venta"] += r.venta
		x["qty"] += flt(r.qty)
		x["nombre"] = r[nombre]
	total = sum(x["venta"] for x in g.values())
	filas = sorted(({"id": k, **v, "pct": _pct(v["venta"], total)} for k, v in g.items()), key=lambda x: -x["venta"])
	top = filas[:10]
	return {"filas": top, "total": total, "n": len(filas), "pct_top": _pct(sum(f["venta"] for f in top), total),
			"max_pct": max((f["pct"] or 0 for f in top), default=0)}


def _categorias(periodo, anterior):
	def agrupar(rows):
		g = defaultdict(lambda: {"venta": 0.0, "clientes": set(), "facturas": set(), "nc": set(), "por_cliente": defaultdict(float)})
		for r in rows:
			x = g[r.lista or "Sin lista"]
			x["venta"] += r.venta
			x["clientes"].add(r.cliente)
			(x["nc"] if r.es_nc else x["facturas"]).add(r.factura)
			x["por_cliente"][r.cliente_nombre] += r.venta
		return g
	a, b = agrupar(periodo), agrupar(anterior)
	total = sum(x["venta"] for x in a.values())
	filas = []
	for k, x in a.items():
		mayor = max(x["por_cliente"].items(), key=lambda kv: kv[1], default=(None, 0))
		antes = b[k]["venta"] if k in b else 0
		filas.append({"lista": k, "venta": x["venta"], "antes": antes, "var": _var(x["venta"], antes), "pct": _pct(x["venta"], total),
					  "clientes": len(x["clientes"]), "facturas": len(x["facturas"]), "nc": len(x["nc"]),
					  "mayor": mayor[0], "mayor_pct": _pct(mayor[1], x["venta"])})
	filas.sort(key=lambda f: -f["venta"])
	antes_total = sum(x["venta"] for x in b.values())
	return {"total": total, "antes": antes_total, "var": _var(total, antes_total), "filas": filas}


def _mejores(periodo, mias):
	ultima = {}
	for r in mias:
		if not r.es_nc:
			ultima[r.cliente] = max(ultima.get(r.cliente, getdate("1900-01-01")), getdate(r.fecha))
	g = defaultdict(lambda: {"vendido": 0.0, "devoluciones": 0.0, "facturas": set(), "nc": set(), "nombre": "", "lista": ""})
	for r in periodo:
		x = g[r.cliente]
		if r.es_nc:
			x["devoluciones"] += r.venta
			x["nc"].add(r.factura)
		else:
			x["vendido"] += r.venta
			x["facturas"].add(r.factura)
		x["nombre"] = r.cliente_nombre
		x["lista"] = r.lista
	total = sum(x["vendido"] + x["devoluciones"] for x in g.values())
	filas = []
	for k, x in g.items():
		neto = x["vendido"] + x["devoluciones"]
		filas.append({"cliente": k, "nombre": x["nombre"], "lista": x["lista"], "facturas": len(x["facturas"]),
					  "nc": len(x["nc"]), "vendido": x["vendido"], "devoluciones": x["devoluciones"], "neto": neto,
					  "pct": _pct(neto, total), "ultima": str(ultima.get(k)) if k in ultima else None})
	filas.sort(key=lambda f: -f["neto"])
	return {"filas": filas, "total": total,
			"vendido": sum(f["vendido"] for f in filas), "devoluciones": sum(f["devoluciones"] for f in filas),
			"facturas": sum(f["facturas"] for f in filas)}


def tramo_meta(conf, cumplimiento):
	"""(% de la tasa que se paga, tramo siguiente) según el cumplimiento de la meta. Sin tramos = 100 %."""
	tramos = sorted(((flt(t.desde), flt(t.pago)) for t in (conf.get("comision_tramos") or [])), key=lambda t: t[0])
	if not tramos or cumplimiento is None:
		return 100.0, None
	pago = 0.0
	for desde, p in tramos:
		if cumplimiento >= desde:
			pago = p
	sig = next(({"desde": d, "pago": p} for d, p in tramos if d > cumplimiento and p > pago), None)
	return pago, sig


def _comision(mias, cxc, hoy, cfg, vend=None):
	"""Comisión del mes por categoría de cliente (lista de precios) y la que queda retenida por facturas vencidas."""
	conf = frappe.get_cached_doc("Configuracion Tablero")
	tasas = {t.lista: flt(t.tasa) for t in (conf.get("comision_tasas") or [])}
	if not tasas:
		return None
	solo_inv = cint(conf.get("comision_solo_inventario"))
	m_ini = get_first_day(hoy)
	lineas = [r for r in mias if m_ini <= getdate(r.fecha) <= hoy and (r.es_inventario or not solo_inv)]
	# cumplimiento de la meta del mes (venta del mes, misma base que la meta) → qué parte de la tasa se paga
	meta = D.meta_mes(hoy) if vend in (None, TODOS) else D.meta_mes(hoy, vendedor=vend)
	venta_meta = sum(r.venta for r in mias if m_ini <= getdate(r.fecha) <= hoy)
	cumplimiento = round(100.0 * venta_meta / meta, 1) if meta else None
	pago, siguiente = tramo_meta(conf, cumplimiento)
	factor = pago / 100
	g = defaultdict(float)
	por_factura = defaultdict(float)
	for r in lineas:
		g[r.lista or "Sin lista"] += r.venta
		por_factura[r.factura] += r.venta * tasas.get(r.lista, 0) * factor / 100
	total = sum(g.values())
	filas = []
	for lista, venta in sorted(g.items(), key=lambda x: -x[1]):
		tasa = tasas.get(lista, 0)
		filas.append({"lista": lista, "venta": venta, "pct": _pct(venta, total), "tasa_base": tasa, "tasa": tasa * factor,
					  "comision": venta * tasa * factor / 100})
	if siguiente and meta:
		siguiente["falta"] = max(meta * siguiente["desde"] / 100 - venta_meta, 0)
		siguiente["comision"] = sum(f["venta"] * f["tasa_base"] * siguiente["pago"] / 10000 for f in filas)
	causada = sum(f["comision"] for f in filas)
	# retenida: la parte de la comisión de facturas del mes que hoy están vencidas, en proporción al saldo
	totales = dict(frappe.db.sql(
		"select name, base_net_total from `tabSales Invoice` where name in %s", (list(por_factura) or ["-"],)))
	retenida, n_ret = 0.0, 0
	for c in cxc:
		if c.dias_vencido > 0 and c.documento in por_factura and flt(totales.get(c.documento)):
			retenida += por_factura[c.documento] * min(c.saldo / flt(totales[c.documento]), 1)
			n_ret += 1
	return {"mes": str(m_ini), "filas": filas, "venta": total, "causada": causada, "tasa_prom": _pct(causada, total),
			"retenida": retenida, "facturas_retenidas": n_ret, "a_pagar": causada - retenida, "solo_inventario": bool(solo_inv),
			"meta": meta, "venta_meta": venta_meta, "cumplimiento": cumplimiento, "pago": pago, "siguiente": siguiente,
			"tramos": [{"desde": flt(t.desde), "pago": flt(t.pago)} for t in sorted(conf.get("comision_tramos") or [], key=lambda t: flt(t.desde))]}
