"""Tablero Gerencial · Indicadores por área.

Los números que NexControl muestra en sus pantallas de Comercial, Compras, Inventario, Cartera y Contabilidad
y que ERPNext no trae en un solo lugar. Aquí no hay pantallas nuevas: cada indicador abre la pantalla nativa
de ERPNext (lista o reporte) con los filtros que lo explican (clave "ir": [tipo, nombre, filtros]).
"""

from collections import defaultdict

import frappe
from frappe.utils import add_days, cint, add_months, date_diff, flt, get_first_day, get_last_day, getdate

from luzoft_tablero.tablero_gerencial import datos as D

ESTANCADO_DIAS = 90


def _pct(a, b):
	return round(100.0 * flt(a) / flt(b), 1) if flt(b) else 0.0


def _var(a, b):
	return round(100.0 * (flt(a) - flt(b)) / abs(flt(b)), 1) if flt(b) else None


def _lista(dt, **f):
	return ["List", dt, f]


def _rep(nombre, **f):
	return ["query-report", nombre, f]


def _entre(a, b):
	return ["between", [str(a), str(b)]]


def _sql1(q, p):
	return frappe.db.sql(q, p, as_dict=True)[0]


def _m(v):
	"""Plata en formato colombiano: $ 1.234.567."""
	v = flt(v)
	return ("-" if v < 0 else "") + "$ " + f"{abs(v):,.0f}".replace(",", ".")


def _n(v):
	return f"{cint(v):,}".replace(",", ".")


def _p(v):
	return f"{flt(v):.1f}".replace(".", ",")


def tile(titulo, valor, sub, ir, fmt="cur", tono=""):
	return {"titulo": titulo, "valor": valor, "sub": sub, "ir": ir, "fmt": fmt, "tono": tono}


# ---------------------------------------------------------------- Comercial
def comercial(desde, hasta, periodo, hoy, cfg):
	c = cfg.company
	q = _sql1("""select count(*) n, sum(base_net_total) v,
			sum(case when valid_till between %(h)s and %(h7)s then 1 else 0 end) semana
		from `tabQuotation` where docstatus = 1 and company = %(c)s
			and status in ('Open', 'Replied', 'Partially Ordered') and (valid_till is null or valid_till >= %(h)s)""",
			  {"c": c, "h": hoy, "h7": add_days(hoy, 7)})
	conv = _sql1("""select count(*) n, sum(case when status in ('Ordered', 'Partially Ordered') then 1 else 0 end) ok
		from `tabQuotation` where docstatus = 1 and company = %(c)s and transaction_date between %(d)s and %(hs)s""",
				 {"c": c, "d": desde, "hs": hasta})
	so = _sql1("""select count(*) n, sum(base_net_total * (100 - per_billed) / 100) v from `tabSales Order`
		where docstatus = 1 and company = %(c)s and status in ('To Bill', 'To Deliver and Bill')""", {"c": c})
	dn = _sql1("""select count(*) n, sum(base_net_total * (100 - per_billed) / 100) v from `tabDelivery Note`
		where docstatus = 1 and company = %(c)s and is_return = 0 and status = 'To Bill'""", {"c": c})
	venta = sum(r.venta for r in periodo if not r.es_nc)
	nc = -sum(r.venta for r in periodo if r.es_nc)
	n_nc = len({r.factura for r in periodo if r.es_nc})
	tiles = [
		tile("Cotizaciones por convertir", flt(q.v), f"{cint(q.n)} abiertas · {cint(q.semana)} vencen esta semana",
			 _lista("Quotation", docstatus=1, status=["in", ["Open", "Replied", "Partially Ordered"]], valid_till=[">=", str(hoy)])),
		tile("Conversión de cotizaciones", _pct(conv.ok, conv.n), f"{cint(conv.ok)} de {cint(conv.n)} cotizaciones del período terminaron en pedido",
			 _lista("Quotation", docstatus=1, transaction_date=_entre(desde, hasta)), "pct",
			 "bad" if conv.n and _pct(conv.ok, conv.n) < 30 else ""),
		tile("Pedidos por facturar", flt(so.v), f"{cint(so.n)} pedido(s) de venta con saldo por facturar",
			 _lista("Sales Order", docstatus=1, status=["in", ["To Bill", "To Deliver and Bill"]])),
		tile("Remisiones sin facturar", flt(dn.v), f"{cint(dn.n)} remisión(es): mercancía afuera que aún no es venta",
			 _lista("Delivery Note", docstatus=1, is_return=0, status="To Bill"), tono="warn" if dn.n else ""),
		tile("Devoluciones del período", nc, f"{n_nc} nota(s) crédito · {_p(_pct(nc, venta))} % de la venta",
			 _lista("Sales Invoice", docstatus=1, is_return=1, posting_date=_entre(desde, hasta)),
			 tono="bad" if _pct(nc, venta) > 5 else ""),
	]
	if frappe.db.has_column("Sales Invoice", "custom_estado_dian"):
		dian = _sql1("""select count(*) n, sum(base_grand_total) v from `tabSales Invoice` where docstatus = 1 and company = %(c)s
			and ifnull(custom_estado_dian, '') not like 'Autoriz%%' and ifnull(custom_estado_dian, '') not like 'Acept%%'""", {"c": c})
		tiles.append(tile("Pendientes ante la DIAN", cint(dian.n), f"facturas sin autorizar · {_m(flt(dian.v))}",
						  _lista("Sales Invoice", docstatus=1, custom_estado_dian=["not in", ["Autorizada", "Aceptada"]]), "num",
						  "bad" if dian.n else ""))
	return tiles


# ---------------------------------------------------------------- Compras
def compras(desde, hasta, hoy, cxp, cfg):
	c = cfg.company
	po = _sql1("""select count(*) n, sum(base_net_total * (100 - per_received) / 100) v,
			sum(case when transaction_date < %(h15)s then 1 else 0 end) viejas
		from `tabPurchase Order` where docstatus = 1 and company = %(c)s and status in ('To Receive and Bill', 'To Receive')""",
			   {"c": c, "h15": add_days(hoy, -15)})
	ant_d, ant_h = D.periodo_anterior(desde, hasta)
	comp = lambda a, b: flt(frappe.db.sql(  # noqa: E731
		"""select sum(base_net_total) from `tabPurchase Invoice` where docstatus = 1 and company = %s and posting_date between %s and %s""",
		(c, a, b))[0][0])
	act, ant = comp(desde, hasta), comp(ant_d, ant_h)
	pagos = flt(frappe.db.sql("""select sum(base_paid_amount) from `tabPayment Entry` where docstatus = 1 and company = %s
		and payment_type = 'Pay' and party_type = 'Supplier' and posting_date between %s and %s""", (c, desde, hasta))[0][0])
	total = sum(r.saldo for r in cxp)
	venc = sum(r.saldo for r in cxp if r.dias_vencido > 0)
	semana = sum(r.saldo for r in cxp if -7 <= r.dias_vencido <= 0)
	v = _var(act, ant)
	return [
		tile("Órdenes de compra por recibir", flt(po.v), f"{cint(po.n)} orden(es) · {cint(po.viejas)} con más de 15 días sin llegar",
			 _lista("Purchase Order", docstatus=1, status=["in", ["To Receive and Bill", "To Receive"]]), tono="warn" if po.viejas else ""),
		tile("Compras del período", act, ("el período anterior no tuvo compras" if v is None else f"{'↑' if v >= 0 else '↓'} {_p(abs(v))} % vs período anterior"),
			 _lista("Purchase Invoice", docstatus=1, posting_date=_entre(desde, hasta))),
		tile("Cuentas por pagar", total, f"vencido {_m(venc)} ({_p(_pct(venc, total))} %) · vence en 7 días {_m(semana)}",
			 _rep("Accounts Payable", company=c), tono="bad" if venc else ""),
		tile("Pagos a proveedores del período", pagos, "pagos registrados a proveedores",
			 _lista("Payment Entry", docstatus=1, payment_type="Pay", posting_date=_entre(desde, hasta))),
	]


# ---------------------------------------------------------------- Inventario
def inventario(hoy, cfg):
	c = cfg.company
	bins = frappe.db.sql("""select b.item_code, sum(b.actual_qty) qty, sum(b.stock_value) valor
		from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse where w.company = %s group by b.item_code""", c, as_dict=True)
	lista = frappe.db.get_single_value("Selling Settings", "selling_price_list") or "Standard Selling"
	precio = dict(frappe.db.sql("select item_code, max(price_list_rate) from `tabItem Price` where price_list = %s group by item_code", lista))
	if not precio:
		precio = dict(frappe.db.sql("select item_code, max(price_list_rate) from `tabItem Price` where selling = 1 group by item_code"))
	con = [b for b in bins if flt(b.qty) > 0]
	valor = sum(flt(b.valor) for b in con)
	potencial = sum(flt(b.qty) * flt(precio.get(b.item_code)) for b in con)
	desde = add_days(hoy, -ESTANCADO_DIAS)
	vendidos = {r[0] for r in frappe.db.sql("""select distinct sle.item_code from `tabStock Ledger Entry` sle
		where sle.company = %s and sle.is_cancelled = 0 and sle.actual_qty < 0 and sle.posting_date >= %s
			and sle.voucher_type in ('Sales Invoice', 'Delivery Note')""", (c, desde))}
	qty = {b.item_code: flt(b.qty) for b in bins}
	sin_stock = [i for i in vendidos if qty.get(i, 0) <= 0]
	estancado = [b for b in con if b.item_code not in vendidos]
	v_est = sum(flt(b.valor) for b in estancado)
	neg = _sql1("""select count(*) n from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse
		where w.company = %s and b.actual_qty < 0""", c)
	tr = _sql1("""select count(*) n, sum(total_outgoing_value) v from `tabStock Entry` where docstatus = 1 and company = %s
		and add_to_transit = 1 and ifnull(per_transferred, 0) < 100""", c)
	return [
		tile("Valor del inventario (costo)", valor, f"{len(con)} referencias con existencias",
			 _rep("Stock Balance", company=c)),
		tile("Potencial de venta", potencial, f"utilidad potencial {_m(potencial - valor)} ({_p(_pct(potencial - valor, potencial))} % margen) a precio de lista",
			 _rep("Stock Balance", company=c), tono="good"),
		tile("Sin stock con demanda", len(sin_stock), f"referencias vendidas en {ESTANCADO_DIAS} días que hoy están en cero",
			 _rep("Stock Projected Qty", company=c), "num", "bad" if sin_stock else ""),
		tile("Inventario estancado", v_est, f"{len(estancado)} referencias sin venta en {ESTANCADO_DIAS} días · {_p(_pct(v_est, valor))} % del inventario",
			 _rep("Stock Ageing", company=c, to_date=str(hoy)), tono="warn" if v_est else ""),
		tile("Stock negativo", cint(neg.n), "referencia·bodega con existencia menor a cero",
			 _lista("Bin", actual_qty=["<", 0]), "num", "bad" if neg.n else ""),
		tile("Traslados en tránsito", flt(tr.v), f"{cint(tr.n)} traslado(s) enviados que no se han recibido",
			 _lista("Stock Entry", docstatus=1, add_to_transit=1, per_transferred=["<", 100]), tono="warn" if tr.n else ""),
	]


# ---------------------------------------------------------------- Cartera
def cartera(desde, hasta, hoy, cxc, cfg):
	c = cfg.company
	rec = lambda a, b: flt(frappe.db.sql(  # noqa: E731
		"""select sum(base_received_amount) from `tabPayment Entry` where docstatus = 1 and company = %s and payment_type = 'Receive'
		and party_type = 'Customer' and posting_date between %s and %s""", (c, a, b))[0][0])
	recaudo = rec(desde, hasta)
	m_ini = get_first_day(hoy)
	prom6 = sum(rec(get_first_day(add_months(hoy, -i)), get_last_day(add_months(hoy, -i))) for i in range(1, 7)) / 6
	rec_mes = rec(m_ini, hoy)
	total = sum(r.saldo for r in cxc)
	venc = sum(r.saldo for r in cxc if r.dias_vencido > 0)
	# efectividad: lo cobrado este mes frente a lo que tenía que entrar (lo vencido + lo que vence en el mes)
	debia = sum(r.saldo for r in cxc if getdate(r.vencimiento) <= get_last_day(hoy)) + rec_mes
	clientes_mora = {r.tercero for r in cxc if r.dias_vencido > 0}
	saldo_cli = defaultdict(float)
	for r in cxc:
		saldo_cli[r.tercero] += r.saldo
	cupos = dict(frappe.db.sql("""select parent, credit_limit from `tabCustomer Credit Limit` where parenttype = 'Customer'
		and company = %s and credit_limit > 0""", c))
	sobre = [k for k, v in saldo_cli.items() if cupos.get(k) and v > flt(cupos[k])]
	v = _var(rec_mes, prom6)
	return [
		tile("Recaudo del período", recaudo, ("" if v is None else f"este mes {'↑' if v >= 0 else '↓'} {_p(abs(v))} % vs promedio de 6 meses"),
			 _lista("Payment Entry", docstatus=1, payment_type="Receive", posting_date=_entre(desde, hasta)), tono="good"),
		tile("Índice de morosidad", _pct(venc, total), f"{_m(venc)} vencido de {_m(total)}",
			 _rep("Accounts Receivable", company=c), "pct", "bad" if _pct(venc, total) > 20 else ""),
		tile("Efectividad de recaudo (mes)", _pct(rec_mes, debia), "lo cobrado este mes ÷ lo vencido + lo que vence en el mes",
			 _rep("Accounts Receivable", company=c), "pct", "bad" if _pct(rec_mes, debia) < 60 else "good"),
		tile("Clientes en mora", len(clientes_mora), f"{len(sobre)} cliente(s) por encima de su cupo de crédito",
			 _rep("Accounts Receivable", company=c), "num", "bad" if clientes_mora else ""),
	]


# ---------------------------------------------------------------- Contabilidad
def contabilidad(hoy, cfg):
	c = cfg.company
	fy = frappe.db.sql("""select fy.year_start_date from `tabFiscal Year` fy join `tabFiscal Year Company` fyc on fyc.parent = fy.name
		where fyc.company = %s and %s between fy.year_start_date and fy.year_end_date limit 1""", (c, hoy))
	ini = fy[0][0] if fy else hoy.replace(month=1, day=1)
	s = dict(frappe.db.sql("""select acc.root_type, sum(gle.debit - gle.credit) from `tabGL Entry` gle
		join `tabAccount` acc on acc.name = gle.account
		where gle.company = %s and gle.is_cancelled = 0 and gle.posting_date <= %s group by acc.root_type""", (c, hoy)))
	pyg = dict(frappe.db.sql("""select acc.root_type, sum(gle.debit - gle.credit) from `tabGL Entry` gle
		join `tabAccount` acc on acc.name = gle.account
		where gle.company = %s and gle.is_cancelled = 0 and gle.posting_date between %s and %s
			and acc.root_type in ('Income', 'Expense') group by acc.root_type""", (c, ini, hoy)))
	activo = flt(s.get("Asset"))
	pasivo = -flt(s.get("Liability"))
	resultado_acum = -(flt(s.get("Income")) + flt(s.get("Expense")))
	patrimonio = -flt(s.get("Equity")) + resultado_acum
	ingresos, gastos = -flt(pyg.get("Income")), flt(pyg.get("Expense"))
	utilidad = ingresos - gastos
	return [
		tile("Activos", activo, f"pasivos {_m(pasivo)} · patrimonio {_m(patrimonio)}",
			 _rep("Balance Sheet", company=c)),
		tile("Utilidad del año", utilidad, f"ingresos {_m(ingresos)} · gastos y costos {_m(gastos)} · margen {_p(_pct(utilidad, ingresos))} %",
			 _rep("Profit and Loss Statement", company=c), tono="good" if utilidad >= 0 else "bad"),
		tile("Endeudamiento", _pct(pasivo, activo), "pasivo total ÷ activo total", _rep("Balance Sheet", company=c), "pct",
			 "bad" if _pct(pasivo, activo) > 70 else ""),
		tile("Rentabilidad del patrimonio (ROE)", _pct(utilidad, patrimonio), f"ROA {_p(_pct(utilidad, activo))} % · utilidad del año ÷ patrimonio",
			 _rep("Profit and Loss Statement", company=c), "pct"),
	]


def areas(desde, hasta, periodo, cxc, cxp, hoy, cfg, con_cxp=True):
	grupos = [
		("comercial", "Comercial", "shopping-cart", "#10b981", lambda: comercial(desde, hasta, periodo, hoy, cfg)),
		("compras", "Compras", "shopping-bag", "#f59e0b", lambda: compras(desde, hasta, hoy, cxp, cfg) if con_cxp else []),
		("inventario", "Inventario", "boxes", "#8b5cf6", lambda: inventario(hoy, cfg)),
		("cartera", "Cuentas por cobrar", "hand-coins", "#ef4444", lambda: cartera(desde, hasta, hoy, cxc, cfg)),
		("contabilidad", "Contabilidad", "calculator", "#0ea5e9", lambda: contabilidad(hoy, cfg)),
	]
	out = []
	for key, titulo, icon, color, fn in grupos:
		try:
			tiles = fn()
		except Exception:
			frappe.log_error(title=f"Executive 360: indicadores de {titulo}")
			tiles = []
		if tiles:
			out.append({"key": key, "titulo": titulo, "icon": icon, "color": color, "tiles": tiles})
	return out


# ================================================================ Dashboard de Ventas (por vendedor)
def _usuarios_de(vend):
	"""Usuarios ligados a un vendedor (para filtrar cotizaciones, que no llevan equipo de ventas)."""
	return [u for u, v in D.vendedor_por_usuario().items() if v == vend]


def vendedor(vend, todos, desde, hasta, periodo, cxc, qts_abiertas, qts_periodo, hoy, cfg):
	"""Los mismos indicadores por área, pero solo de lo del vendedor (o de todo el equipo si es "Todos")."""
	c = cfg.company
	equipo = {} if todos else {"Sales Team.sales_person": vend}
	cond_st = "" if todos else """ and exists(select 1 from `tabSales Team` st where st.parent = d.name
		and st.parenttype = %(dt)s and st.sales_person = %(v)s)"""
	usuarios = [] if todos else _usuarios_de(vend)
	f_q = {} if todos else ({"owner": ["in", usuarios]} if usuarios else {})

	def pend(dt, extra, campo):
		return _sql1(f"""select count(*) n, sum(d.base_net_total * (100 - d.{campo}) / 100) v from `tab{dt}` d
			where d.docstatus = 1 and d.company = %(c)s {extra}{cond_st}""", {"c": c, "dt": dt, "v": vend})

	sem = add_days(hoy, 7)
	abiertas = [q for q in qts_abiertas if not q.valid_till or getdate(q.valid_till) >= hoy]
	conv = sum(1 for q in qts_periodo if q.convertida)
	so = pend("Sales Order", "and d.status in ('To Bill', 'To Deliver and Bill')", "per_billed")
	dn = pend("Delivery Note", "and d.is_return = 0 and d.status = 'To Bill'", "per_billed")
	venta = sum(r.venta for r in periodo if not r.es_nc)
	nc = -sum(r.venta for r in periodo if r.es_nc)
	total = sum(r.saldo for r in cxc)
	venc = [r for r in cxc if r.dias_vencido > 0]
	comercial = [
		tile("Cotizaciones por convertir", sum(flt(q.monto) for q in abiertas),
			 f"{len(abiertas)} abiertas · {sum(1 for q in abiertas if q.valid_till and getdate(q.valid_till) <= sem)} vencen esta semana",
			 _lista("Quotation", docstatus=1, status=["in", ["Open", "Replied", "Partially Ordered"]], valid_till=[">=", str(hoy)], **f_q)),
		tile("Conversión de cotizaciones", _pct(conv, len(qts_periodo)), f"{conv} de {len(qts_periodo)} cotizaciones del período terminaron en pedido",
			 _lista("Quotation", docstatus=1, transaction_date=_entre(desde, hasta), **f_q), "pct",
			 "bad" if qts_periodo and _pct(conv, len(qts_periodo)) < 30 else ""),
		tile("Pedidos por facturar", flt(so.v), f"{cint(so.n)} pedido(s) de venta con saldo por facturar",
			 _lista("Sales Order", docstatus=1, status=["in", ["To Bill", "To Deliver and Bill"]], **equipo)),
		tile("Remisiones sin facturar", flt(dn.v), f"{cint(dn.n)} remisión(es): mercancía afuera que aún no es venta",
			 _lista("Delivery Note", docstatus=1, is_return=0, status="To Bill", **equipo), tono="warn" if dn.n else ""),
		tile("Facturas por cobrar", total, f"{len(venc)} vencida(s) por {_m(sum(r.saldo for r in venc))}",
			 _rep("Accounts Receivable", company=c, **({} if todos else {"sales_person": vend})), tono="bad" if venc else ""),
		tile("Devoluciones del período", nc, f"{len({r.factura for r in periodo if r.es_nc})} nota(s) crédito · {_p(_pct(nc, venta))} % de la venta",
			 _lista("Sales Invoice", docstatus=1, is_return=1, posting_date=_entre(desde, hasta), **equipo),
			 tono="bad" if _pct(nc, venta) > 5 else ""),
	]
	if frappe.db.has_column("Sales Invoice", "custom_estado_dian"):
		dian = _sql1(f"""select count(*) n from `tabSales Invoice` d where d.docstatus = 1 and d.company = %(c)s
			and ifnull(d.custom_estado_dian, '') not like 'Autoriz%%' and ifnull(d.custom_estado_dian, '') not like 'Acept%%'{cond_st}""",
					 {"c": c, "dt": "Sales Invoice", "v": vend})
		comercial.append(tile("Pendientes ante la DIAN", cint(dian.n), "facturas sin autorizar",
							  _lista("Sales Invoice", docstatus=1, custom_estado_dian=["not in", ["Autorizada", "Aceptada"]], **equipo), "num",
							  "bad" if dian.n else ""))

	# productos: lo que el vendedor vendió en 90 días y hoy no hay
	vendidos = {r.item for r in periodo if r.item and r.es_inventario} | {
		r.item for r in D.lineas_venta(add_days(hoy, -90), hoy, cfg) if r.item and r.es_inventario and (todos or r.vendedor == vend)}
	stock = dict(frappe.db.sql("""select b.item_code, sum(b.actual_qty) from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse
		where w.company = %s group by b.item_code""", c))
	agotados = [i for i in vendidos if flt(stock.get(i)) <= 0]
	productos = [tile("Lo que vendes y está agotado", len(agotados), f"de {len(vendidos)} referencias que vendiste en 90 días",
					  _rep("Stock Projected Qty", company=c), "num", "bad" if agotados else "good")]

	# clientes: los asignados al vendedor (ficha del cliente) o los que le compraron en el último año
	if todos:
		mios = set(frappe.get_all("Customer", filters={"disabled": 0}, pluck="name"))
	else:
		mios = set(frappe.db.sql_list("select parent from `tabSales Team` where parenttype = 'Customer' and sales_person = %s", vend))
		mios |= {r.cliente for r in D.lineas_venta(add_days(hoy, -365), hoy, cfg) if r.vendedor == vend}
	cupos = dict(frappe.db.sql("select parent, credit_limit from `tabCustomer Credit Limit` where parenttype = 'Customer' and company = %s and credit_limit > 0", c))
	con_saldo = {r.tercero for r in cxc}
	en_mora = {r.tercero for r in venc}
	clientes = [
		tile("Mis clientes", len(mios), f"{sum(1 for x in mios if x in cupos)} con cupo de crédito · {len(con_saldo)} con saldo pendiente",
			 _lista("Customer", disabled=0, **({} if todos else ({"name": ["in", sorted(mios)]} if len(mios) <= 300 else equipo))), "num"),
		tile("Clientes en mora", len(en_mora), f"{_m(sum(r.saldo for r in venc))} vencido · {_p(_pct(sum(r.saldo for r in venc), total))} % de su cartera",
			 _rep("Accounts Receivable", company=c, **({} if todos else {"sales_person": vend})), "num", "bad" if en_mora else ""),
	]
	return [
		{"key": "comercial", "titulo": "Comercial", "icon": "shopping-cart", "color": "#10b981", "tiles": comercial},
		{"key": "productos", "titulo": "Productos", "icon": "boxes", "color": "#8b5cf6", "tiles": productos},
		{"key": "clientes", "titulo": "Clientes", "icon": "users", "color": "#3b82f6", "tiles": clientes},
	]


# ================================================================ Dashboard de Bodega / Logística
def bodega(cfg, hoy, t, traslados, por_llegar, devoluciones, recepciones, por_facturar):
	"""Indicadores de bodega. Reutiliza lo que el tablero de Logística ya calculó (t = sus tiles) y suma
	recepción, inventario, traslados y conteo; cada cifra abre la lista o el reporte de ERPNext."""
	c = cfg.company
	m_ini = get_first_day(hoy)
	prep = _sql1("select count(*) n, sum(base_net_total) v from `tabDelivery Note` where docstatus = 0 and is_return = 0 and company = %s", c)
	despachos = [
		tile("Remisiones en preparación", cint(prep.n), f"remisiones en borrador por {_m(prep.v)}: se están alistando",
			 _lista("Delivery Note", docstatus=0, is_return=0), "num", "warn" if prep.n else ""),
		tile("Remisiones por facturar", len(por_facturar), f"{_m(sum(x['valor'] for x in por_facturar))} de mercancía afuera sin factura",
			 _lista("Delivery Note", docstatus=1, is_return=0, status="To Bill"), "num", "warn" if por_facturar else ""),
		tile("Devoluciones por recibir", len(devoluciones), f"{_m(sum(x['valor'] for x in devoluciones))} que el cliente devuelve y aún no entra a bodega",
			 _lista("Sales Invoice", docstatus=1, is_return=1, update_stock=0, posting_date=[">=", str(add_days(hoy, -90))]), "num",
			 "bad" if devoluciones else ""),
	]
	if t.get("hay_dian"):
		despachos.append(tile("Pendientes ante la DIAN", cint(t.get("pend_dian")), "facturas de los últimos 60 días sin autorizar: no despachar",
							  _lista("Sales Invoice", docstatus=1, custom_estado_dian=["not in", ["Autorizada", "Autorizada en pruebas"]],
									 posting_date=[">=", str(add_days(hoy, -60))]), "num", "bad" if t.get("pend_dian") else ""))

	atrasadas = [x for x in por_llegar if x["atraso"] > 0]
	recibido = _sql1("""select count(*) n, sum(v) v from (
			select base_net_total v from `tabPurchase Receipt` where docstatus = 1 and is_return = 0 and company = %(c)s and posting_date >= %(d)s
			union all select base_net_total v from `tabPurchase Invoice` where docstatus = 1 and is_return = 0 and update_stock = 1
				and company = %(c)s and posting_date >= %(d)s) x""", {"c": c, "d": m_ini})
	recepcion = [
		tile("Órdenes de compra por recibir", sum(x["valor"] for x in por_llegar), f"{len(por_llegar)} orden(es) · {len(atrasadas)} pasaron su fecha de llegada",
			 _lista("Purchase Order", docstatus=1, status=["in", ["To Receive and Bill", "To Receive"]]), tono="bad" if atrasadas else ""),
		tile("Recepciones por serializar", len(recepciones), f"borradores con {_n(sum(x['ser_req'] for x in recepciones))} unidades que piden serial",
			 _lista("Purchase Receipt", docstatus=0), "num", "warn" if recepciones else ""),
		tile("Recibido este mes", flt(recibido.v), f"{cint(recibido.n)} entrada(s) de mercancía de proveedores",
			 _lista("Purchase Receipt", docstatus=1, is_return=0, posting_date=[">=", str(m_ini)])
			 if frappe.db.count("Purchase Receipt", {"docstatus": 1, "company": c, "posting_date": (">=", m_ini)})
			 else _lista("Purchase Invoice", docstatus=1, is_return=0, update_stock=1, posting_date=[">=", str(m_ini)]), tono="good"),
	]

	inv = {x["titulo"]: x for x in inventario(hoy, cfg)}
	seriales = cint(frappe.db.sql("""select count(*) from `tabSerial No` sn join `tabWarehouse` w on w.name = sn.warehouse
		where w.company = %s and sn.status = 'Active'""", c)[0][0])
	inventario_t = [inv["Valor del inventario (costo)"], inv["Sin stock con demanda"], inv["Stock negativo"],
					tile("Seriales disponibles", seriales, "unidades serializadas en bodega", _lista("Serial No", status="Active"), "num")]

	viejos = [x for x in traslados if x["dias"] > cint(cfg.get("dias_traslado") or 3)]
	mes = _sql1("""select count(*) n, sum(se.total_outgoing_value) v,
			sum((select sum(sed.transfer_qty) from `tabStock Entry Detail` sed where sed.parent = se.name)) und
		from `tabStock Entry` se where se.docstatus = 1 and se.company = %s and se.purpose = 'Material Transfer' and se.posting_date >= %s""",
				(c, m_ini))
	traslado = [
		tile("Traslados sin recibir", len(traslados), f"{_m(sum(x['valor'] for x in traslados))} en camino · {len(viejos)} con más de {cint(cfg.get('dias_traslado') or 3)} días",
			 _lista("Stock Entry", docstatus=1, add_to_transit=1, per_transferred=["<", 100]), "num", "bad" if viejos else ("warn" if traslados else "")),
		tile("Traslados del mes", cint(mes.n), f"{_n(mes.und)} unidades · {_m(mes.v)}",
			 _lista("Stock Entry", docstatus=1, purpose="Material Transfer", posting_date=[">=", str(m_ini)]), "num"),
	]

	mov = _sql1("""select count(*) n, sum(case when actual_qty > 0 then actual_qty else 0 end) ent,
			sum(case when actual_qty < 0 then -actual_qty else 0 end) sal
		from `tabStock Ledger Entry` where company = %s and is_cancelled = 0 and posting_date >= %s""", (c, add_days(hoy, -30)))
	ult = frappe.db.sql("""select max(posting_date) from `tabStock Reconciliation` where docstatus = 1 and company = %s
		and purpose = 'Stock Reconciliation'""", c)[0][0]
	dias_conteo = date_diff(hoy, ult) if ult else None
	control = [
		tile("Movimientos de 30 días", cint(mov.n), f"entraron {_n(mov.ent)} y salieron {_n(mov.sal)} unidades",
			 _rep("Stock Ledger", company=c, from_date=str(add_days(hoy, -30)), to_date=str(hoy)), "num"),
		tile("Última toma física", dias_conteo,
			 f"días desde el último conteo ({ult})" if ult else "todavía no hay tomas físicas registradas",
			 _lista("Stock Reconciliation", docstatus=1), "num", "bad" if dias_conteo is None or dias_conteo > 90 else ""),
	]
	return [
		{"key": "despachos", "titulo": "Despachos", "icon": "truck", "color": "#10b981", "tiles": despachos},
		{"key": "recepcion", "titulo": "Recepción", "icon": "package-check", "color": "#f59e0b", "tiles": recepcion},
		{"key": "inventario", "titulo": "Inventario", "icon": "boxes", "color": "#8b5cf6", "tiles": inventario_t},
		{"key": "traslados", "titulo": "Traslados", "icon": "arrow-left-right", "color": "#0ea5e9", "tiles": traslado},
		{"key": "control", "titulo": "Movimientos y conteo", "icon": "clipboard-check", "color": "#64748b", "tiles": control},
	]



# ================================================================ Avisos de datos
def avisos_datos(cfg, meta=None, venta_mes=None):
	"""Frases cortas cuando los datos de ERPNext todavía no alcanzan para que una cifra sea real."""
	c = cfg.company
	out = []
	movs = cint(frappe.db.sql("select count(*) from `tabStock Ledger Entry` where company = %s and is_cancelled = 0", c)[0][0])
	ventas = cint(frappe.db.sql("select count(*) from `tabSales Invoice` where company = %s and docstatus = 1", c)[0][0])
	if ventas and movs < max(20, ventas // 10):
		out.append(f"ERPNext casi no tiene movimientos de inventario ({movs} en total): existencias, agotados, días de inventario "
				   "y rotación todavía no reflejan la bodega real. Se corrige al cargar los saldos iniciales y despachar con remisión.")
	if meta and venta_mes and meta < venta_mes / 20:
		out.append(f"La meta del mes es de {_m(meta)}, muy por debajo de lo que ya se vendió ({_m(venta_mes)}). Revísala en Meta Tablero.")
	return out
