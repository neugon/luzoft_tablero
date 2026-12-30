"""Executive 360 · Comparativo de sucursales (Gerencia → Principal → Comparativo Sucursales).

Una sucursal es una empresa, una sede de una empresa (centro de costo o sucursal, según Configuracion Tablero)
o las dos. Se configuran en Configuracion Tablero → Sucursales a comparar; si no hay ninguna se comparan las
empresas o, si hay una sola, las sedes con ventas en el último año.
"""

from collections import defaultdict
from contextlib import contextmanager

import frappe
from frappe.utils import add_days, add_months, date_diff, flt, get_first_day, getdate, nowdate

from luzoft_tablero import permisos as P
from luzoft_tablero.tablero_gerencial import datos as D

PAGE = "tablero-gerencial"
COLORES = ["#f59e0b", "#3b82f6", "#10b981", "#a855f7", "#ef4444", "#06b6d4"]


@contextmanager
def _empresa(company):
	antes = frappe.flags.get("e360_empresa")
	frappe.flags.e360_empresa = company
	try:
		yield D.config()
	finally:
		frappe.flags.e360_empresa = antes


def sucursales():
	conf = frappe.get_cached_doc("Configuracion Tablero")
	base = D.config()
	filas = [frappe._dict(codigo=s.codigo, nombre=s.nombre or s.codigo, color=s.color, empresa=s.empresa or base.company,
						  sede=(s.sede or "").strip(), bodega=s.bodega) for s in (conf.get("sucursales") or [])]
	if filas:
		modo = "config"
	else:
		empresas = frappe.get_all("Company", pluck="name", order_by="creation")
		if len(empresas) > 1:
			modo = "empresas"
			filas = [frappe._dict(codigo=frappe.get_cached_value("Company", e, "abbr") or e[:4], nombre=e, empresa=e, sede="", bodega=None)
					 for e in empresas]
		else:
			modo = "sedes"
			sedes = sorted({r.sede for r in D.lineas_venta(add_days(nowdate(), -365), nowdate(), base) if r.sede and r.sede != D.SIN_SEDE})
			filas = [frappe._dict(codigo=s[:4].upper(), nombre=s, empresa=base.company, sede=s, bodega=None) for s in sedes]
	for i, f in enumerate(filas):
		f.color = f.color or COLORES[i % len(COLORES)]
	return filas, modo


def _rango(periodo, desde, hasta):
	hoy = getdate(nowdate())
	if periodo == "hoy":
		return hoy, hoy
	if periodo == "anio":
		return getdate(f"{hoy.year}-01-01"), hoy
	if periodo == "historico":
		return getdate("2000-01-01"), hoy
	if periodo == "custom" and desde and hasta:
		return getdate(desde), getdate(hasta)
	return get_first_day(hoy), hoy


def _bodegas(company, bodega):
	if bodega:
		lft, rgt = frappe.db.get_value("Warehouse", bodega, ["lft", "rgt"])
		return frappe.get_all("Warehouse", filters={"lft": [">=", lft], "rgt": ["<=", rgt], "is_group": 0}, pluck="name")
	return frappe.get_all("Warehouse", filters={"company": company, "is_group": 0}, pluck="name")


def _metricas(s, desde, hasta, ant_desde, ant_hasta, hoy):
	with _empresa(s.empresa) as cfg:
		ini = min(ant_desde, getdate(get_first_day(add_months(hoy, -5))))
		lineas = [r for r in D.lineas_venta(ini, max(hasta, hoy), cfg) if not s.sede or r.sede == s.sede]
		per = [r for r in lineas if desde <= getdate(r.fecha) <= hasta]
		ant = [r for r in lineas if ant_desde <= getdate(r.fecha) <= ant_hasta]
		venta = sum(r.venta for r in per)
		costo = sum(r.costo for r in per)
		facturas = {r.factura for r in per if not r.es_nc}
		# facturado con IVA (para la efectividad de recaudo)
		con_iva = 0.0
		if facturas:
			con_iva = flt(frappe.db.sql("select sum(base_grand_total) from `tabSales Invoice` where name in %s", (list(facturas),))[0][0])
		# recaudo: abonos aplicados a facturas de la sucursal en el período (Payment Ledger)
		rec = frappe.db.sql(
			"""select ple.against_voucher_no as factura, -sum(ple.amount) as valor from `tabPayment Ledger Entry` ple
			where ple.company = %(c)s and ple.party_type = 'Customer' and ple.account_type = 'Receivable' and ple.delinked = 0
				and ple.voucher_type != 'Sales Invoice' and ple.against_voucher_type = 'Sales Invoice' and ple.amount < 0
				and ple.posting_date between %(d)s and %(h)s
			group by ple.against_voucher_no""", {"c": cfg.company, "d": desde, "h": hasta}, as_dict=True)
		if s.sede and rec:
			sede_de = _sede_facturas(cfg, [r.factura for r in rec])
			rec = [r for r in rec if sede_de.get(r.factura) == s.sede]
		recaudo = sum(flt(r.valor) for r in rec)
		cxc = D.saldos_abiertos("Customer", hoy, cfg, s.sede or None)
		cartera = sum(c.saldo for c in cxc)
		vencida = sum(c.saldo for c in cxc if c.dias_vencido > 0)
		edades = defaultdict(float)
		for c in cxc:
			edades[D.bucket_edad(c.dias_vencido)] += c.saldo
		cxp_rows = D.saldos_abiertos("Supplier", hoy, cfg)
		if s.sede:
			cc = _sede_compras(cfg, [c.documento for c in cxp_rows if c.tipo == "Purchase Invoice"])
			cxp_rows = [c for c in cxp_rows if cc.get(c.documento) == s.sede]
		cxp = sum(-c.saldo if c.saldo < 0 else c.saldo for c in cxp_rows)
		inventario = None
		if s.bodega or not s.sede:
			bods = _bodegas(cfg.company, s.bodega)
			inventario = flt(frappe.db.sql("select sum(stock_value) from `tabBin` where warehouse in %s", (bods or ["-"],))[0][0])
		mensual = defaultdict(float)
		for r in lineas:
			f = getdate(r.fecha)
			mensual[f"{f.year}-{f.month:02d}"] += r.venta
		dias = max(date_diff(hasta, desde) + 1, 1)
		venta_ant = sum(r.venta for r in ant)
		return {
			"codigo": s.codigo, "nombre": s.nombre, "color": s.color, "empresa": cfg.company, "sede": s.sede,
			"venta": venta, "utilidad": venta - costo, "costo": costo, "margen": round(100 * (venta - costo) / venta, 1) if venta else None,
			"facturas": len(facturas), "ticket": venta / len(facturas) if facturas else 0,
			"recaudo": recaudo, "cartera": cartera, "vencida": vencida, "cxp": cxp, "inventario": inventario,
			"crecimiento": round(100 * (venta - venta_ant) / abs(venta_ant), 1) if venta_ant else None, "venta_ant": venta_ant,
			"dso": round(cartera / venta * dias) if venta > 0 else None,
			"rotacion": round(sum(r.costo_real for r in per) / inventario, 2) if inventario else None,
			"efectividad": round(100 * recaudo / con_iva, 1) if con_iva else None,
			"edades": {k: edades.get(k, 0) for k in ("por_vencer", "1-30", "31-60", "61-90", "90+")},
			"mensual": mensual,
		}


def _sede_facturas(cfg, facturas):
	if not facturas:
		return {}
	return dict(frappe.db.sql(
		f"""select si.name, (select {D._sede_expr(cfg)} from `tabSales Invoice Item` sii where sii.parent = si.name order by sii.idx limit 1)
		from `tabSales Invoice` si where si.name in %(n)s""", {"n": facturas, "suf": f" - {cfg.abbr}"}))


def _sede_compras(cfg, docs):
	"""Sede de las facturas de compra: centro de costo (sin el sufijo de la empresa) o sucursal de la primera línea."""
	if not docs:
		return {}
	campo = "pii.branch" if cfg.dimension_sede == "Sucursal (Branch)" and frappe.db.has_column("Purchase Invoice Item", "branch") \
		else "pii.cost_center"
	out = {}
	for n, v in frappe.db.sql(f"""select pii.parent, {campo} from `tabPurchase Invoice Item` pii where pii.parent in %s
		and pii.idx = 1""", (docs,)):
		v = v or ""
		out[n] = v[: -len(f" - {cfg.abbr}")] if cfg.abbr and v.endswith(f" - {cfg.abbr}") else v
	return out


@frappe.whitelist()
def get_comparativo(periodo="mes", desde=None, hasta=None):
	P.check(PAGE)
	hoy = getdate(nowdate())
	desde, hasta = _rango(periodo, desde, hasta)
	ant_desde, ant_hasta = D.periodo_anterior(desde, hasta) if periodo != "historico" else (desde, add_days(desde, -1))
	filas, modo = sucursales()
	datos = [_metricas(s, desde, hasta, ant_desde, ant_hasta, hoy) for s in filas]
	total = sum(x["venta"] for x in datos)
	meses = [str(get_first_day(add_months(hoy, -i)))[:7] for i in range(5, -1, -1)]
	for x in datos:
		x["participacion"] = round(100 * x["venta"] / total, 1) if total else None
		x["tendencia"] = [round(x["mensual"].get(m, 0)) for m in meses]
		del x["mensual"]
	return {"modo": modo, "sucursales": datos, "meses": meses, "rango": {"desde": str(desde), "hasta": str(hasta)},
			"anterior": {"desde": str(ant_desde), "hasta": str(ant_hasta)}, "periodo": periodo,
			"currency": D.config().currency}
