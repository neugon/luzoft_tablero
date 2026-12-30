"""API del Tablero Gerencial. Cada sección del tablero es una función; get_tablero las junta."""

from collections import defaultdict
from statistics import median

import frappe
from frappe.utils import add_days, add_months, cint, date_diff, flt, get_first_day, get_last_day, getdate, nowdate

from luzoft_tablero.tablero_gerencial import datos as D

from luzoft_tablero.permisos import check as _check_page


def _check():
	_check_page("tablero-gerencial")


def _sum(rows, key="venta"):
	return sum(flt(r[key]) for r in rows)


def _pct(a, b):
	return round(100.0 * flt(a) / flt(b), 1) if flt(b) else None


def _var(actual, anterior):
	return round(100.0 * (flt(actual) - flt(anterior)) / abs(flt(anterior)), 1) if flt(anterior) else None


def _resumen(rows):
	venta = _sum(rows)
	costo = _sum(rows, "costo")
	utilidad = venta - costo
	facturas = {r.factura for r in rows if not r.es_nc}
	return {
		"venta": venta,
		"costo": costo,
		"utilidad": utilidad,
		"margen": _pct(utilidad, venta),
		"margen_costo": _pct(utilidad, costo),
		"facturas": len(facturas),
		"clientes": len({r.cliente for r in rows if not r.es_nc}),
		"ticket": (venta / len(facturas)) if facturas else 0,
	}


def _agrupar(rows, key):
	g = defaultdict(list)
	for r in rows:
		g[r[key] if not callable(key) else key(r)].append(r)
	return g


# ======================================================================== entrada principal
@frappe.whitelist()
def get_tablero(desde=None, hasta=None, sede=None, comparar=0, ciclo_dias=90):
	_check()
	cfg = D.config()
	hoy = getdate(nowdate())
	desde = getdate(desde or hoy)
	hasta = getdate(hasta or hoy)
	comparar = cint(comparar)

	# Traemos de una vez todas las líneas que necesitan las secciones: 12 meses + el periodo + el anterior.
	ant_desde, ant_hasta = D.periodo_anterior(desde, hasta)
	ini = min(get_first_day(add_months(hoy, -11)), ant_desde, get_first_day(add_months(hoy, -1)))
	fin = max(hasta, hoy)
	w, p = D.filtro_sede(sede)
	todas = D.lineas_venta(ini, fin, cfg, w, p)

	en = lambda a, b: [r for r in todas if a <= getdate(r.fecha) <= b]  # noqa: E731
	periodo = en(desde, hasta)
	anterior = en(ant_desde, ant_hasta)

	out = {
		"config": {
			"company": cfg.company,
			"currency": cfg.currency,
			"margen_minimo": cfg.margen_minimo,
			"descuento_alto": cfg.descuento_alto,
			"segmento_desde": "Canal de venta" if D.segmento_por_canal(cfg) else "Vendedor",
			"utilidad_totales": D.utilidad_por_totales(cfg),
			"usuario": frappe.utils.get_fullname(frappe.session.user),
		},
		"rango": {"desde": str(desde), "hasta": str(hasta), "ant_desde": str(ant_desde), "ant_hasta": str(ant_hasta)},
		"sedes": sorted({r.sede for r in todas}),
	}
	cxc = D.saldos_abiertos("Customer", hoy, cfg, sede)
	cxp = D.saldos_abiertos("Supplier", hoy, cfg) if not sede else []

	out["kpis"] = kpis(periodo, anterior, todas, cxc, hoy, comparar)
	out["mensual"] = mensual(todas, hoy)
	out["segmentos"] = segmentos(periodo, todas, cxc, hoy)
	out["ciclo"] = ciclo(cint(ciclo_dias) or 90, hoy, cfg)
	out["pulso"] = pulso(periodo, anterior, cxc, cxp, hoy, cfg)
	out["embudo"] = embudo(desde, hasta, periodo, cfg)
	out["heatmap"] = heatmap(todas, hoy)
	out["categoria_cliente"] = categoria_cliente(periodo)
	out["condicion"] = condicion(periodo, desde, hasta, hoy, cxc, cfg)
	out["siete_dias"] = siete_dias(todas, hoy)
	out["top"] = top(periodo)
	out["marcas"] = marcas(periodo)
	out["categorias"] = categorias(periodo, anterior, cfg)
	out["sedes_tabla"] = sedes_tabla(periodo)
	out["listas"] = listas(periodo)
	out["rentabilidad"] = rentabilidad(periodo, cfg)
	out["edades"] = edades(cxc, todas, hoy)
	out["flujo"] = flujo(cxc, cxp)
	out["alertas"] = alertas(cfg)
	from luzoft_tablero.api_areas import areas

	try:
		from luzoft_tablero.api_areas import avisos_datos

		out["avisos"] = avisos_datos(cfg, out["kpis"]["proyeccion"]["meta"], out["kpis"]["proyeccion"]["hoy"])
	except Exception:
		out["avisos"] = []
	out["areas"] = areas(desde, hasta, periodo, cxc, cxp, hoy, cfg, con_cxp=not sede)
	out["cartera_top"] = sorted(
		[
			{"cliente": r.tercero_nombre, "documento": r.documento, "tipo": r.tipo, "saldo": r.saldo, "dias": r.dias_vencido}
			for r in cxc
			if r.dias_vencido > 0
		],
		key=lambda x: -x["dias"],
	)[:5]
	return out


# ======================================================================== secciones
def kpis(periodo, anterior, todas, cxc, hoy, comparar):
	a, b = _resumen(periodo), _resumen(anterior)
	por_sede = []
	for sede, rows in sorted(_agrupar(periodo, "sede").items(), key=lambda x: -_sum(x[1])):
		s = _resumen(rows)
		por_sede.append(
			{"sede": sede, "venta": s["venta"], "utilidad": s["utilidad"], "margen": s["margen"],
			 "pct": _pct(s["venta"], a["venta"]), "pct_utilidad": _pct(s["utilidad"], a["utilidad"])}
		)
	diario = defaultdict(float)
	for r in periodo:
		diario[str(r.fecha)] += r.venta
	pendiente = sum(r.saldo for r in cxc)
	vencida = [r for r in cxc if r.dias_vencido > 0]
	# proyección del mes en curso
	m_ini, m_fin = get_first_day(hoy), get_last_day(hoy)
	mtd = _sum([r for r in todas if m_ini <= getdate(r.fecha) <= hoy])
	dias_trans = date_diff(hoy, m_ini) + 1
	dias_mes = date_diff(m_fin, m_ini) + 1
	ritmo = mtd / dias_trans if dias_trans else 0
	proy = ritmo * dias_mes
	ant_ini = get_first_day(add_months(hoy, -1))
	ant_total = _sum([r for r in todas if ant_ini <= getdate(r.fecha) <= get_last_day(ant_ini)])
	meta = D.meta_mes(hoy)
	return {
		"ventas": {"valor": a["venta"], "anterior": b["venta"] if comparar or True else None,
				   "var": _var(a["venta"], b["venta"]), "por_sede": por_sede,
				   "diario": sorted(diario.items())},
		"utilidad": {"valor": a["utilidad"], "anterior": b["utilidad"], "var": _var(a["utilidad"], b["utilidad"]),
					 "margen": a["margen"], "por_sede": por_sede},
		"cartera": {"valor": pendiente, "facturas": len(cxc),
					"pct_al_dia": _pct(pendiente - sum(r.saldo for r in vencida), pendiente)},
		"vencida": {"valor": sum(r.saldo for r in vencida), "facturas": len(vencida),
					"pct": _pct(sum(r.saldo for r in vencida), pendiente)},
		"proyeccion": {"valor": proy, "hoy": mtd, "ritmo": ritmo, "quedan": date_diff(m_fin, hoy),
					   "mes_anterior": ant_total, "var": _var(proy, ant_total), "meta": meta,
					   "pct_meta": _pct(proy, meta)},
		"periodo": {"actual": a, "anterior": b},
	}


def mensual(todas, hoy, meses=12):
	out = []
	for i in range(meses - 1, -1, -1):
		ini = get_first_day(add_months(hoy, -i))
		fin = get_last_day(ini)
		rows = [r for r in todas if ini <= getdate(r.fecha) <= fin]
		s = _resumen(rows)
		out.append({"mes": str(ini), "venta": s["venta"], "costo": s["costo"], "utilidad": s["utilidad"],
					"margen": s["margen"], "meta": D.meta_mes(ini), "facturas": s["facturas"]})
	return out


@frappe.whitelist()
def get_dia_a_dia(mes, sede=None):
	"""Clic en un mes de la gráfica de 12 meses: ventas y utilidad por día."""
	_check()
	cfg = D.config()
	ini, fin = D.rango_mes(mes)
	w, p = D.filtro_sede(sede)
	rows = D.lineas_venta(ini, fin, cfg, w, p)
	out = []
	d = ini
	while d <= fin:
		r = [x for x in rows if getdate(x.fecha) == d]
		s = _resumen(r)
		out.append({"fecha": str(d), "venta": s["venta"], "utilidad": s["utilidad"], "facturas": s["facturas"]})
		d = add_days(d, 1)
	return out


def segmentos(periodo, todas, cxc, hoy):
	total = _sum(periodo)
	nombres = [s.name for s in frappe.get_all("Segmento Comercial", fields=["name", "orden"], order_by="orden asc, name asc")]
	colores = dict(frappe.get_all("Segmento Comercial", fields=["name", "color"], as_list=True))
	presentes = {r.segmento for r in todas}
	if D.SIN_SEGMENTO in presentes:
		nombres.append(D.SIN_SEGMENTO)
	m_ini, m_fin = get_first_day(hoy), get_last_day(hoy)
	ant_ini, ant_fin = get_first_day(add_months(hoy, -1)), get_last_day(add_months(hoy, -1))
	corte_ant = min(add_days(ant_ini, date_diff(hoy, m_ini)), ant_fin)
	dias_trans = date_diff(hoy, m_ini) + 1
	dias_mes = date_diff(m_fin, m_ini) + 1
	hab_rest = D.dias_habiles(add_days(hoy, 1), m_fin)
	out = []
	for seg in nombres:
		rows = [r for r in periodo if r.segmento == seg]
		hist = [r for r in todas if r.segmento == seg]
		if not rows and not hist:
			continue
		s = _resumen(rows)
		mtd = _sum([r for r in hist if m_ini <= getdate(r.fecha) <= hoy])
		ant = _sum([r for r in hist if ant_ini <= getdate(r.fecha) <= ant_fin])
		ant_corte = _sum([r for r in hist if ant_ini <= getdate(r.fecha) <= corte_ant])
		proy = mtd / dias_trans * dias_mes if dias_trans else 0
		meta = D.meta_mes(hoy, seg) if seg != D.SIN_SEGMENTO else 0
		falta = max(meta - mtd, 0) if meta else 0
		tendencia = []
		for i in range(5, -1, -1):
			a = get_first_day(add_months(hoy, -i))
			tendencia.append({"mes": str(a), "venta": _sum([r for r in hist if a <= getdate(r.fecha) <= get_last_day(a)])})
		venc = [c for c in cxc if c.segmento == seg and c.dias_vencido > 0]
		vendedores = sorted({r.vendedor for r in hist if r.vendedor and getdate(r.fecha) >= add_months(hoy, -6)})
		out.append({
			"segmento": seg, "color": colores.get(seg), "vendedores": vendedores,
			"pct_total": _pct(s["venta"], total), **s,
			"mtd": mtd, "proyeccion": proy, "var_mes_anterior": _var(proy, ant),
			"mismo_corte": ant_corte, "var_mismo_corte": _var(mtd, ant_corte),
			"meta": meta, "va_pct": _pct(mtd, meta), "proy_pct": _pct(proy, meta), "falta": falta,
			"por_dia_habil": (falta / hab_rest) if hab_rest and falta else 0,
			"vencida": sum(c.saldo for c in venc), "vencida_facturas": len(venc),
			"tendencia": tendencia,
		})
	return out


def ciclo(dias, hoy, cfg):
	"""Ciclo de conversión de efectivo con saldos contables promedio (inicio y fin de la ventana)."""
	def calc(fin, n):
		ini = add_days(fin, -n + 1)
		inv = (D.saldo_cuentas("Stock", add_days(ini, -1), cfg) + D.saldo_cuentas("Stock", fin, cfg)) / 2
		cxc = (D.saldo_cuentas("Receivable", add_days(ini, -1), cfg) + D.saldo_cuentas("Receivable", fin, cfg)) / 2
		cxp = -(D.saldo_cuentas("Payable", add_days(ini, -1), cfg) + D.saldo_cuentas("Payable", fin, cfg)) / 2
		lin = D.lineas_venta(ini, fin, cfg)
		# el ciclo usa siempre el costo de inventario y la venta a crédito con IVA (como queda en la cartera)
		costo = _sum(lin, "costo_real")
		credito = _sum([r for r in lin if not r.contado], "venta_total")
		compras = flt(frappe.db.sql(
			"""select sum(base_grand_total) from `tabPurchase Invoice` where docstatus=1 and company=%s
			and posting_date between %s and %s""", (cfg.company, ini, fin))[0][0])
		dio = inv / costo * n if costo else 0
		dso = cxc / credito * n if credito else 0
		dpo = cxp / compras * n if compras else 0
		return {
			"desde": str(ini), "hasta": str(fin),
			"dio": round(dio, 1), "dso": round(dso, 1), "dpo": round(dpo, 1), "ccc": round(dio + dso - dpo, 1),
			"inv_prom": inv, "cxc_prom": cxc, "cxp_prom": cxp, "costo": costo, "credito": credito, "compras": compras,
			"dia_inv": costo / n if n else 0, "dia_cxc": credito / n if n else 0, "dia_cxp": compras / n if n else 0,
		}

	act = calc(hoy, dias)
	ant = calc(add_days(hoy, -dias), dias)
	act["var"] = round(act["ccc"] - ant["ccc"], 1)
	act["var_dio"] = round(act["dio"] - ant["dio"], 1)
	act["var_dso"] = round(act["dso"] - ant["dso"], 1)
	act["var_dpo"] = round(act["dpo"] - ant["dpo"], 1)
	act["caja_financiada"] = -act["ccc"] * (act["dia_inv"] + act["dia_cxc"]) / 2 if act["ccc"] < 0 else act["ccc"] * act["dia_cxc"]
	act["palancas"] = sorted([
		{"accion": "Cobrar 5 días antes", "valor": 5 * act["dia_cxc"]},
		{"accion": "Pagar 5 días después a proveedores", "valor": 5 * act["dia_cxp"]},
		{"accion": "Vender 5 días más rápido el inventario", "valor": 5 * act["dia_inv"]},
	], key=lambda x: -x["valor"])
	act["mes_a_mes"] = []
	for i in range(5, -1, -1):
		f = get_last_day(add_months(hoy, -i)) if i else hoy
		n = date_diff(f, get_first_day(f)) + 1
		act["mes_a_mes"].append({"mes": str(get_first_day(f)), "ccc": calc(f, n)["ccc"], "en_curso": i == 0})
	act["dias"] = dias
	act["sin_costo"] = act["costo"] <= 0 and act["inv_prom"] <= 0
	return act


def proyeccion_caja(cxc, cxp, hoy, cfg, dias=90):
	"""Caja de hoy + lo que se cobra − lo que se paga, día a día según vencimientos (lo vencido cae hoy)."""
	caja = D.saldo_caja(hoy, cfg)
	mov = defaultdict(float)
	for r in cxc:
		mov[max(r.vencimiento, hoy)] += r.saldo
	for r in cxp:
		mov[max(r.vencimiento, hoy)] -= r.saldo
	serie, saldo = [], caja
	minimo = (caja, hoy)
	for i in range(dias + 1):
		d = add_days(hoy, i)
		saldo += mov.get(d, 0)
		serie.append({"fecha": str(d), "saldo": saldo})
		if saldo < minimo[0]:
			minimo = (saldo, d)
	return {"caja_hoy": caja, "minimo": minimo[0], "fecha_minimo": str(minimo[1]), "serie": serie}


def pulso(periodo, anterior, cxc, cxp, hoy, cfg):
	a, b = _resumen(periodo), _resumen(anterior)
	stock = frappe.db.sql(
		"""select sum(case when b.actual_qty > 0 then b.actual_qty else 0 end) as und,
			count(distinct case when b.actual_qty > 0 then b.item_code end) as refs,
			sum(b.stock_value) as valor
		from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse where w.company = %s""",
		cfg.company, as_dict=True)[0]
	total_clientes = frappe.db.count("Customer", {"disabled": 0})
	return {
		"caja": proyeccion_caja(cxc, cxp, hoy, cfg),
		"facturas": a["facturas"], "facturas_ant": b["facturas"],
		"ticket": a["ticket"], "ticket_ant": b["ticket"],
		"clientes": a["clientes"], "clientes_total": total_clientes,
		"unidades": flt(stock.und), "referencias": cint(stock.refs), "valor_inventario": flt(stock.valor),
	}


def embudo(desde, hasta, periodo, cfg):
	"""Cotizaciones del periodo, cuántas terminaron en orden/factura y el resultado por vendedor."""
	qts = frappe.db.sql(
		"""select q.name, q.base_net_total as monto, q.owner, q.status,
			(select st.sales_person from `tabSales Order Item` soi join `tabSales Team` st
				on st.parent = soi.parent and st.parenttype = 'Sales Order'
				where soi.prevdoc_docname = q.name and soi.docstatus = 1 order by st.allocated_percentage desc limit 1) as vendedor_so,
			exists(select 1 from `tabSales Order Item` soi where soi.prevdoc_docname = q.name and soi.docstatus = 1) as convertida
		from `tabQuotation` q
		where q.docstatus = 1 and q.company = %(c)s and q.transaction_date between %(d)s and %(h)s
			and q.quotation_to = 'Customer'""",
		{"c": cfg.company, "d": desde, "h": hasta}, as_dict=True)
	# vendedor de cotizaciones no convertidas: por el usuario que la creó
	por_usuario = D.vendedor_por_usuario()
	if D.segmento_por_canal(cfg):
		# con segmento por canal, el del vendedor es el canal donde más vendió en el período
		por_canal = defaultdict(lambda: defaultdict(float))
		for r in periodo:
			por_canal[r.vendedor or "Sin vendedor"][r.segmento] += r.venta
		seg = {v: max(c, key=c.get) for v, c in por_canal.items() if c}
	else:
		seg = dict(frappe.get_all("Sales Person", fields=["name", "tablero_segmento"], as_list=True))
	vend = defaultdict(lambda: {"cotizado": 0, "cotizaciones": 0, "convertidas": 0, "facturado": 0, "costo": 0, "facturas": set()})
	for q in qts:
		v = q.vendedor_so or por_usuario.get(q.owner) or "Sin vendedor"
		x = vend[v]
		x["cotizado"] += flt(q.monto)
		x["cotizaciones"] += 1
		x["convertidas"] += cint(q.convertida)
	for r in periodo:
		x = vend[r.vendedor or "Sin vendedor"]
		x["facturado"] += r.venta
		x["costo"] += r.costo
		if not r.es_nc:
			x["facturas"].add(r.factura)
	filas = []
	for v, x in vend.items():
		util = x["facturado"] - x["costo"]
		filas.append({
			"vendedor": v, "segmento": seg.get(v), "cotizado": x["cotizado"], "cotizaciones": x["cotizaciones"],
			"convertidas": x["convertidas"], "conversion": _pct(x["convertidas"], x["cotizaciones"]),
			"facturado": x["facturado"], "facturas": len(x["facturas"]), "utilidad": util,
			"margen": _pct(util, x["facturado"]),
		})
	filas.sort(key=lambda f: -f["facturado"])
	tot_c = len(qts)
	tot_conv = sum(cint(q.convertida) for q in qts)
	s = _resumen(periodo)
	return {
		"cotizaciones": tot_c, "convertidas": tot_conv, "conversion": _pct(tot_conv, tot_c),
		"cotizado": sum(flt(q.monto) for q in qts), "filas": filas,
		"total": {"facturado": s["venta"], "facturas": s["facturas"], "utilidad": s["utilidad"], "margen": s["margen"]},
	}


def heatmap(todas, hoy):
	ini = add_days(hoy, -27)
	rows = [r for r in todas if ini <= getdate(r.fecha) <= hoy]
	dia = defaultdict(lambda: {"venta": 0.0, "facturas": set()})
	for r in rows:
		dia[getdate(r.fecha)]["venta"] += r.venta
		if not r.es_nc:
			dia[getdate(r.fecha)]["facturas"].add(r.factura)
	celdas = []
	for i in range(28):
		d = add_days(ini, i)
		x = dia.get(d)
		celdas.append({"fecha": str(d), "dow": (d.weekday() + 1) % 7, "semana": i // 7 + 1,
					   "venta": x["venta"] if x else 0, "facturas": len(x["facturas"]) if x else 0})
	prom = defaultdict(list)
	for c in celdas:
		prom[c["dow"]].append(c["venta"])
	promedio = [{"dow": k, "venta": sum(v) / len(v)} for k, v in sorted(prom.items())]
	return {"celdas": celdas, "promedio": promedio}


def categoria_cliente(periodo):
	total = _sum(periodo)
	por_lista = {k: _sum(v) for k, v in _agrupar(periodo, "lista").items()}
	vend = []
	for v, rows in _agrupar(periodo, lambda r: r.vendedor or "Sin vendedor").items():
		venta = _sum(rows)
		mix = {k: _sum(x) for k, x in _agrupar(rows, "lista").items()}
		vend.append({"vendedor": v, "venta": venta, "mix": mix, "negativo": any(x < 0 for x in mix.values())})
	vend.sort(key=lambda x: -x["venta"])
	return {"total": total,
			"listas": [{"lista": k or "Sin lista", "venta": v, "pct": _pct(v, total)} for k, v in sorted(por_lista.items(), key=lambda x: -x[1])],
			"vendedores": vend}


def condicion(periodo, desde, hasta, hoy, cxc, cfg):
	por = defaultdict(lambda: {"venta": 0.0, "facturas": set()})
	for r in periodo:
		k = "contado" if r.contado else "credito"
		por[k]["venta"] += r.venta
		if not r.es_nc:
			por[k]["facturas"].add(r.factura)
	total = sum(x["venta"] for x in por.values())
	fact_credito = {r.factura for r in periodo if not r.contado}
	recaudo = lambda a, b: flt(frappe.db.sql(  # noqa: E731
		"""select sum(base_received_amount) from `tabPayment Entry` where docstatus = 1 and company = %s
		and payment_type = 'Receive' and party_type = 'Customer' and posting_date between %s and %s""",
		(cfg.company, a, b))[0][0])
	rec = recaudo(desde, hasta)
	return {
		"total": total,
		"contado": {"venta": por["contado"]["venta"], "facturas": len(por["contado"]["facturas"]), "pct": _pct(por["contado"]["venta"], total)},
		"credito": {"venta": por["credito"]["venta"], "facturas": len(por["credito"]["facturas"]), "pct": _pct(por["credito"]["venta"], total)},
		"pendiente_rango": sum(c.saldo for c in cxc if c.documento in fact_credito or c.documento in {r.factura for r in periodo}),
		"recaudo": rec, "recuperacion": _pct(rec, total), "recaudo_hoy": recaudo(hoy, hoy),
	}


def siete_dias(todas, hoy):
	out = []
	for i in range(6, -1, -1):
		d = add_days(hoy, -i)
		out.append({"fecha": str(d), "venta": _sum([r for r in todas if getdate(r.fecha) == d])})
	return out


def top(periodo):
	cli = []
	for c, rows in _agrupar(periodo, "cliente").items():
		vend = defaultdict(float)
		for r in rows:
			vend[r.vendedor or "Sin vendedor"] += r.venta
		cli.append({"cliente": c, "nombre": rows[0].cliente_nombre, "venta": _sum(rows),
					"facturas": len({r.factura for r in rows if not r.es_nc}),
					"vendedor": max(vend.items(), key=lambda x: x[1])[0]})
	refs = []
	for it, rows in _agrupar(periodo, "item").items():
		refs.append({"item": it, "nombre": rows[0].item_nombre, "venta": _sum(rows), "qty": _sum(rows, "qty")})
	return {"clientes": sorted(cli, key=lambda x: -x["venta"])[:10], "referencias": sorted(refs, key=lambda x: -x["venta"])[:10]}


def marcas(periodo):
	total = _sum(periodo)
	out = []
	for m, rows in _agrupar(periodo, "marca").items():
		s = _resumen(rows)
		out.append({"marca": m, "venta": s["venta"], "qty": _sum(rows, "qty"), "utilidad": s["utilidad"],
					"margen": s["margen"], "pct": _pct(s["venta"], total)})
	return {"total": total, "filas": sorted(out, key=lambda x: -x["venta"])}


def _rotacion_grupos(cfg):
	"""Días de inventario por grupo: valor en bodega / costo diario vendido en los últimos 90 días."""
	val = dict(frappe.db.sql(
		"""select it.item_group, sum(b.stock_value) from `tabBin` b join `tabItem` it on it.name = b.item_code
		join `tabWarehouse` w on w.name = b.warehouse where w.company = %s group by it.item_group""", cfg.company))
	hoy = getdate(nowdate())
	rows = D.lineas_venta(add_days(hoy, -89), hoy, cfg)
	costo = defaultdict(float)
	for r in rows:
		costo[r.grupo] += r.costo_real
	return {g: (flt(val.get(g)) / (costo[g] / 90)) if costo.get(g) else None for g in set(val) | set(costo)}


def categorias(periodo, anterior, cfg):
	total = _sum(periodo)
	util_total = total - _sum(periodo, "costo")
	rot = _rotacion_grupos(cfg)
	ant = {k: _resumen(v) for k, v in _agrupar(anterior, "grupo").items()}
	filas = []
	for g, rows in _agrupar(periodo, "grupo").items():
		s = _resumen(rows)
		a = ant.get(g)
		filas.append({"grupo": g, "venta": s["venta"], "utilidad": s["utilidad"], "margen": s["margen"],
					  "rotacion": round(rot[g]) if rot.get(g) else None,
					  "var": _var(s["venta"], a["venta"]) if a else None, "nuevo": not a})
	filas.sort(key=lambda x: -x["venta"])
	acum = 0
	for f in filas:
		acum += f["venta"]
		f["acum"] = _pct(acum, total)
	n80 = next((i + 1 for i, f in enumerate(filas) if (f["acum"] or 0) >= 80), len(filas))
	u_sorted = sorted(filas, key=lambda x: -x["utilidad"])
	acum_u, n80u = 0, len(u_sorted)
	for i, f in enumerate(u_sorted):
		acum_u += f["utilidad"]
		if util_total and acum_u / util_total >= 0.8:
			n80u = i + 1
			break
	return {"total": total, "utilidad": util_total, "margen": _pct(util_total, total),
			"margen_costo": _pct(util_total, total - util_total), "n80": n80, "n80_utilidad": n80u, "filas": filas}


def sedes_tabla(periodo):
	return [{"sede": k, **_resumen(v)} for k, v in sorted(_agrupar(periodo, "sede").items(), key=lambda x: -_sum(x[1]))]


def listas(periodo):
	total = _sum(periodo)
	return [{"lista": k or "Sin lista", "pct": _pct(_sum(v), total), **_resumen(v)}
			for k, v in sorted(_agrupar(periodo, "lista").items(), key=lambda x: -_sum(x[1]))]


def rentabilidad(periodo, cfg):
	umbral = cfg.margen_minimo
	s = _resumen(periodo)
	prod = []
	for it, rows in _agrupar(periodo, "item").items():
		x = _resumen(rows)
		prod.append({"item": it, "nombre": rows[0].item_nombre, "qty": _sum(rows, "qty"), **x})
	fac = []
	for f, rows in _agrupar(periodo, "factura").items():
		x = _resumen(rows)
		fac.append({"factura": f, "cliente": rows[0].cliente_nombre, "es_nc": rows[0].es_nc, **x})
	cli = []
	for c, rows in _agrupar(periodo, "cliente").items():
		x = _resumen(rows)
		cli.append({"cliente": c, "nombre": rows[0].cliente_nombre, **x})
	bajo = lambda arr: [a for a in arr if a["venta"] > 0 and (a["margen"] if a["margen"] is not None else 0) < umbral]  # noqa: E731
	p_bajo, f_bajo, c_bajo = bajo(prod), bajo(fac), bajo(cli)
	# matriz rotación (unidades) × margen, cortes en la mediana
	vend = [p for p in prod if p["venta"] > 0 and p["qty"] > 0]
	matriz = {"estrella": [], "volumen": [], "nicho": [], "problema": [], "corte_qty": 0, "corte_margen": 0}
	if vend:
		cq = median([p["qty"] for p in vend])
		cm = median([p["margen"] or 0 for p in vend])
		matriz.update(corte_qty=cq, corte_margen=cm)
		for p in sorted(vend, key=lambda x: -x["utilidad"]):
			alta_r, alto_m = p["qty"] >= cq, (p["margen"] or 0) >= cm
			k = "estrella" if alta_r and alto_m else "volumen" if alta_r else "nicho" if alto_m else "problema"
			matriz[k].append({"item": p["item"], "nombre": p["nombre"]})
	return {
		"umbral": umbral, "margen": s["margen"], "utilidad": s["utilidad"],
		"productos_bajo": len(p_bajo), "productos_total": len([p for p in prod if p["venta"] > 0]),
		"facturas_bajo": len(f_bajo), "facturas_total": len([f for f in fac if not f["es_nc"]]),
		"utilidad_bajo": sum(f["utilidad"] for f in f_bajo),
		"productos": sorted(p_bajo, key=lambda x: x["margen"] or 0),
		"facturas": sorted(f_bajo, key=lambda x: x["margen"] or 0),
		"clientes": sorted(c_bajo, key=lambda x: x["margen"] or 0),
		"top_productos": sorted(prod, key=lambda x: -x["utilidad"])[:8],
		"top_clientes": sorted(cli, key=lambda x: -x["utilidad"])[:8],
		"matriz": {k: (v[:3] if isinstance(v, list) else v) for k, v in matriz.items()},
		"matriz_n": {k: len(v) for k, v in matriz.items() if isinstance(v, list)},
		"fugas": fugas(periodo, cfg),
	}


def fugas(periodo, cfg):
	perdida = defaultdict(lambda: {"venta": 0.0, "costo": 0.0, "cliente": ""})
	for r in periodo:
		if not r.es_nc:
			x = perdida[r.factura]
			x["venta"] += r.venta
			x["costo"] += r.costo
			x["cliente"] = r.cliente_nombre
	con_perdida = [{"factura": f, "cliente": x["cliente"], "margen": _pct(x["venta"] - x["costo"], x["venta"])}
				   for f, x in perdida.items() if x["venta"] > 0 and x["venta"] < x["costo"]]
	sin_costo = defaultdict(lambda: {"qty": 0.0, "venta": 0.0, "nombre": ""})
	for r in periodo:
		if r.sin_costo and r.venta > 0:
			x = sin_costo[r.item]
			x["qty"] += flt(r.qty)
			x["venta"] += r.venta
			x["nombre"] = r.item_nombre
	desc = [{"factura": r.factura, "item": r.item, "nombre": r.item_nombre,
			 "descuento": round(max(flt(r.descuento), flt(r.descuento_lista)), 1)}
			for r in periodo if not r.es_nc and max(flt(r.descuento), flt(r.descuento_lista)) >= cfg.descuento_alto]
	return {"perdida": con_perdida, "sin_costo": [{"item": k, **v} for k, v in sin_costo.items()],
			"descuentos": sorted(desc, key=lambda x: -x["descuento"])}


def edades(cxc, todas, hoy):
	b = defaultdict(float)
	for r in cxc:
		b[D.bucket_edad(r.dias_vencido)] += r.saldo
	total = sum(b.values())
	ventas_credito_90 = _sum([r for r in todas if not r.contado and getdate(r.fecha) >= add_days(hoy, -89)])
	dso = total / ventas_credito_90 * 90 if ventas_credito_90 else None
	return {"buckets": [{"key": k, "label": lbl, "valor": b[k]} for k, lbl in D.BUCKETS_EDAD],
			"total": total, "dso": round(dso) if dso is not None else None}


def flujo(cxc, cxp):
	def bk(rows):
		b = defaultdict(lambda: {"valor": 0.0, "docs": 0})
		for r in rows:
			x = b[D.bucket_flujo(r.dias_vencido)]
			x["valor"] += r.saldo
			x["docs"] += 1
		return [{"key": k, "label": lbl, **b[k]} for k, lbl in D.BUCKETS_FLUJO]
	tc, tp = sum(r.saldo for r in cxc), sum(r.saldo for r in cxp)
	return {"cxc": bk(cxc), "cxp": bk(cxp), "total_cxc": tc, "total_cxp": tp, "neto": tc - tp}


def alertas(cfg, limite=8):
	"""Referencias que se vendieron en los últimos 90 días y hoy están sin stock o con 2 o menos."""
	rows = frappe.db.sql(
		"""select it.name as item, it.item_name as nombre, ifnull(sum(b.actual_qty), 0) as qty,
			(select max(ir.warehouse_reorder_level) from `tabItem Reorder` ir where ir.parent = it.name) as reorden
		from `tabItem` it
		left join `tabBin` b on b.item_code = it.name
		where it.is_stock_item = 1 and it.disabled = 0 and exists (
			select 1 from `tabSales Invoice Item` sii join `tabSales Invoice` si on si.name = sii.parent
			where sii.item_code = it.name and si.docstatus = 1 and si.company = %(c)s
				and si.posting_date >= %(d)s)
		group by it.name
		having qty <= greatest(2, ifnull(reorden, 0))
		order by qty asc limit %(l)s""",
		{"c": cfg.company, "d": add_days(nowdate(), -90), "l": limite}, as_dict=True)
	return [{"item": r.item, "nombre": r.nombre, "qty": flt(r.qty), "tipo": "sin_stock" if flt(r.qty) <= 0 else "bajo"} for r in rows]
