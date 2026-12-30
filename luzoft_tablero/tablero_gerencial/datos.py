"""Consultas base del Tablero Gerencial.

Todo lo que el tablero muestra y todo lo que el reporte de detalle lista sale de aquí,
para que un número del tablero y su detalle cuadren siempre.

Criterios (iguales en todas las secciones):
- Por defecto (Total y total neto): venta = Total de la factura con IVA y utilidad = Total neto
  sin IVA, repartidos por línea en proporción a su valor; "costo" = impuestos y cargos.
- Con "Costo de inventario": venta = base_net_amount (sin IVA) y costo = incoming_rate × stock_qty de
  la línea; si la factura no movió inventario se toma el costo de la nota de entrega.
- En los dos casos las notas crédito restan (vienen en negativo). Utilidad = venta − costo.
- Cada línea trae también venta_neta, venta_total y costo_real, para los cálculos que siempre
  necesitan el costo de inventario (ciclo de efectivo, rotación, excepciones).
"""

import frappe
from frappe.utils import add_days, cint, date_diff, flt, get_first_day, get_last_day, getdate, nowdate

SIN_SEGMENTO = "Sin segmento"
SIN_SEDE = "Sin sede"

# Cómo se calculan venta y utilidad (Configuracion Tablero → General):
# - UTIL_TOTALES (por defecto): venta = Total de la factura (con IVA) y utilidad = Total neto (sin IVA),
#   repartidos por línea; lo que se resta ("costo") son los impuestos y cargos de la factura.
# - UTIL_COSTO: venta = Total neto y utilidad = venta − costo de lo vendido (costo de inventario).
UTIL_TOTALES = "Total y total neto"
UTIL_COSTO = "Costo de inventario"


def utilidad_por_totales(cfg=None):
	return (cfg or config()).utilidad_desde != UTIL_COSTO


# ---------------------------------------------------------------- configuración
def config():
	c = frappe.get_cached_doc("Configuracion Tablero")
	company = frappe.flags.get("e360_empresa") or c.company or frappe.defaults.get_user_default("Company") or frappe.db.get_single_value(
		"Global Defaults", "default_company"
	)
	if not company:
		company = frappe.db.get_value("Company", {}, "name")
	abbr = frappe.get_cached_value("Company", company, "abbr") if company else ""
	return frappe._dict(
		company=company,
		abbr=abbr,
		currency=frappe.get_cached_value("Company", company, "default_currency") if company else "COP",
		dimension_sede=c.dimension_sede or "Centro de costo",
		margen_minimo=flt(c.margen_minimo) if c.margen_minimo is not None else 16.67,
		descuento_alto=flt(c.descuento_alto) or 30,
		segmento_desde=c.get("segmento_desde") or "Vendedor",
		utilidad_desde=c.get("utilidad_desde") or UTIL_TOTALES,
	)


def _sede_expr(cfg, alias="sii"):
	"""Expresión SQL de la sede de una línea de venta."""
	if cfg.dimension_sede == "Sucursal (Branch)" and frappe.db.has_column("Sales Invoice Item", "branch"):
		return f"ifnull(nullif({alias}.branch, ''), '{SIN_SEDE}')"
	if cfg.dimension_sede == "Ninguna":
		return f"'{SIN_SEDE}'"
	# centro de costo sin el sufijo " - ABBR"
	suf = f" - {cfg.abbr}" if cfg.abbr else ""
	return (
		f"ifnull(nullif(trim(trailing %(suf)s from coalesce({alias}.cost_center, si.cost_center)), ''), '{SIN_SEDE}')"
		if suf
		else f"ifnull(coalesce({alias}.cost_center, si.cost_center), '{SIN_SEDE}')"
	)


def _vendedor_expr(doctype="Sales Invoice", alias="si"):
	return (
		"(select st.sales_person from `tabSales Team` st where st.parent = {a}.name "
		"and st.parenttype = '{dt}' order by st.allocated_percentage desc, st.idx limit 1)"
	).format(a=alias, dt=doctype)


CAMPO_CANAL = "custom_canal_de_venta"


def segmento_por_canal(cfg=None):
	"""True si el segmento sale del Canal de venta de la factura (campo propio de la cuenta)."""
	cfg = cfg or config()
	return cfg.segmento_desde == "Canal de venta" and frappe.db.has_column("Sales Invoice", CAMPO_CANAL)


def _segmento_expr(cfg=None, alias="si"):
	"""Segmento de una factura: su Canal de venta, o el segmento del vendedor (según Configuracion Tablero)."""
	if segmento_por_canal(cfg):
		return f"ifnull(nullif({alias}.{CAMPO_CANAL}, ''), '{SIN_SEGMENTO}')"
	return (
		"ifnull((select sp.tablero_segmento from `tabSales Person` sp where sp.name = "
		+ _vendedor_expr(alias=alias)
		+ f"), '{SIN_SEGMENTO}')"
	)


# ---------------------------------------------------------------- líneas de venta
def lineas_venta(desde, hasta, cfg=None, extra_where="", params=None, select_extra="", real=False):
	"""Una fila por línea de factura de venta enviada en el rango.

	Columnas: factura, fecha, cliente, cliente_nombre, vendedor, segmento, sede, item, item_nombre,
	grupo, marca, lista, qty, venta, costo, utilidad, descuento, es_nc, contado.
	"""
	cfg = cfg or config()
	p = {"desde": desde, "hasta": hasta, "company": cfg.company, "suf": f" - {cfg.abbr}"}
	p.update(params or {})
	has_brand = frappe.db.has_column("Sales Invoice Item", "brand")
	q = f"""
		select
			si.name as factura, si.posting_date as fecha, si.customer as cliente, si.customer_name as cliente_nombre,
			{_vendedor_expr()} as vendedor,
			{_segmento_expr(cfg)} as segmento,
			{_sede_expr(cfg)} as sede,
			sii.item_code as item, sii.item_name as item_nombre,
			ifnull(sii.item_group, it.item_group) as grupo,
			ifnull(nullif({'sii.brand' if has_brand else 'it.brand'}, ''), ifnull(nullif(it.brand, ''), 'Sin marca')) as marca,
			ifnull(nullif(cu.default_price_list, ''), si.selling_price_list) as lista,
			sii.stock_qty as qty,
			sii.base_net_amount as venta_neta,
			sii.base_net_amount * (case when si.base_net_total <> 0 then si.base_grand_total / si.base_net_total else 1 end) as venta_total,
			(case when sii.incoming_rate > 0 then sii.incoming_rate
				when dni.incoming_rate > 0 then dni.incoming_rate else 0 end) * sii.stock_qty as costo_real,
			(case when sii.incoming_rate > 0 or dni.incoming_rate > 0 then 0 else 1 end) as sin_costo,
			sii.discount_percentage as descuento,
			(case when sii.base_price_list_rate > 0 then 100 * (1 - sii.base_net_rate / sii.base_price_list_rate) else 0 end) as descuento_lista,
			si.is_return as es_nc, ifnull(it.is_stock_item, 0) as es_inventario,
			(case when si.is_pos = 1 or si.due_date <= si.posting_date then 1 else 0 end) as contado
			{select_extra}
		from `tabSales Invoice` si
		join `tabSales Invoice Item` sii on sii.parent = si.name and sii.parenttype = 'Sales Invoice'
		left join `tabDelivery Note Item` dni on dni.name = sii.dn_detail
		left join `tabItem` it on it.name = sii.item_code
		left join `tabCustomer` cu on cu.name = si.customer
		where si.docstatus = 1 and si.company = %(company)s
			and si.posting_date between %(desde)s and %(hasta)s
			{extra_where}
	"""
	rows = frappe.db.sql(q, p, as_dict=True)
	totales = not real and utilidad_por_totales(cfg)
	for r in rows:
		r.venta_neta = flt(r.venta_neta)
		r.venta_total = flt(r.venta_total)
		r.costo_real = flt(r.costo_real)
		if totales:
			r.venta = r.venta_total
			r.costo = r.venta_total - r.venta_neta
		else:
			r.venta = r.venta_neta
			r.costo = r.costo_real
		r.utilidad = r.venta - r.costo
	return rows


def filtro_sede(sede):
	"""Cláusula extra para filtrar por sede (se aplica sobre la expresión de sede)."""
	if not sede:
		return "", {}
	cfg = config()
	return f" and {_sede_expr(cfg)} = %(sede_f)s", {"sede_f": sede}


# ---------------------------------------------------------------- cartera (CxC / CxP)
def saldos_abiertos(party_type="Customer", al=None, cfg=None, sede=None):
	"""Saldo pendiente por documento con su vencimiento, desde el Payment Ledger.

	party_type Customer → cuentas por cobrar; Supplier → cuentas por pagar.
	Devuelve: documento, tipo, tercero, tercero_nombre, fecha, vencimiento, saldo, dias_vencido.
	"""
	cfg = cfg or config()
	al = getdate(al or nowdate())
	acc_type = "Receivable" if party_type == "Customer" else "Payable"
	rows = frappe.db.sql(
		"""
		select ple.against_voucher_type as tipo, ple.against_voucher_no as documento, ple.party as tercero,
			sum(ple.amount) as saldo,
			max(case when ple.voucher_no = ple.against_voucher_no then ple.due_date end) as vencimiento,
			min(case when ple.voucher_no = ple.against_voucher_no then ple.posting_date end) as fecha
		from `tabPayment Ledger Entry` ple
		where ple.company = %(company)s and ple.party_type = %(pt)s and ple.account_type = %(at)s
			and ple.delinked = 0 and ple.posting_date <= %(al)s
		group by ple.against_voucher_type, ple.against_voucher_no, ple.party
		having abs(sum(ple.amount)) > 0.5
		""",
		{"company": cfg.company, "pt": party_type, "at": acc_type, "al": al},
		as_dict=True,
	)
	name_field = "customer_name" if party_type == "Customer" else "supplier_name"
	names = {}
	if rows:
		for n, nm in frappe.get_all(
			party_type, filters={"name": ("in", list({r.tercero for r in rows}))}, fields=["name", name_field], as_list=True
		):
			names[n] = nm
	vendedores = {}
	if party_type == "Customer":
		sis = [r.documento for r in rows if r.tipo == "Sales Invoice"]
		if sis:
			for d in frappe.db.sql(
				f"""select si.name, {_vendedor_expr()} as vendedor, {_segmento_expr(cfg)} as segmento,
					(select {_sede_expr(cfg)} from `tabSales Invoice Item` sii where sii.parent = si.name order by sii.idx limit 1) as sede
				from `tabSales Invoice` si where si.name in %(n)s""",
				{"n": sis, "suf": f" - {cfg.abbr}"},
				as_dict=True,
			):
				vendedores[d.name] = d
	out = []
	for r in rows:
		saldo = flt(r.saldo)
		# saldos a favor del tercero (anticipos, notas crédito sin aplicar) no son cartera ni deuda
		if saldo <= 0:
			continue
		ven = getdate(r.vencimiento or r.fecha or al)
		v = vendedores.get(r.documento) or {}
		if sede and v.get("sede") != sede:
			continue
		out.append(
			frappe._dict(
				documento=r.documento,
				tipo=r.tipo,
				tercero=r.tercero,
				tercero_nombre=names.get(r.tercero, r.tercero),
				fecha=r.fecha,
				vencimiento=ven,
				saldo=saldo,
				dias_vencido=date_diff(al, ven),
				vendedor=v.get("vendedor"),
				segmento=v.get("segmento") or SIN_SEGMENTO,
				sede=v.get("sede"),
			)
		)
	return out


BUCKETS_FLUJO = [
	("vencido", "Vencido"),
	("0-7", "≤ 7 días"),
	("8-15", "8–15 días"),
	("16-30", "16–30 días"),
	("30+", "+30 días"),
]
BUCKETS_EDAD = [
	("por_vencer", "Por vencer / al día"),
	("1-30", "1–30 días vencido"),
	("31-60", "31–60 días"),
	("61-90", "61–90 días"),
	("90+", "+90 días"),
]


def bucket_flujo(dias_vencido):
	if dias_vencido > 0:
		return "vencido"
	falta = -dias_vencido
	if falta <= 7:
		return "0-7"
	if falta <= 15:
		return "8-15"
	if falta <= 30:
		return "16-30"
	return "30+"


def bucket_edad(dias_vencido):
	if dias_vencido <= 0:
		return "por_vencer"
	if dias_vencido <= 30:
		return "1-30"
	if dias_vencido <= 60:
		return "31-60"
	if dias_vencido <= 90:
		return "61-90"
	return "90+"


# ---------------------------------------------------------------- saldos contables
def saldo_cuentas(account_type, al, cfg=None):
	"""Saldo (debe − haber) de todas las cuentas de un tipo a una fecha."""
	cfg = cfg or config()
	return flt(
		frappe.db.sql(
			"""select sum(gle.debit - gle.credit) from `tabGL Entry` gle
			join `tabAccount` acc on acc.name = gle.account
			where gle.company = %(c)s and gle.is_cancelled = 0 and gle.posting_date <= %(al)s
				and acc.account_type = %(t)s""",
			{"c": cfg.company, "al": al, "t": account_type},
		)[0][0]
	)


def saldo_caja(al=None, cfg=None):
	al = al or nowdate()
	return saldo_cuentas("Bank", al, cfg) + saldo_cuentas("Cash", al, cfg)


def rango_mes(fecha):
	f = getdate(fecha)
	return get_first_day(f), get_last_day(f)


def dias_habiles(desde, hasta, dias_laborales=(0, 1, 2, 3, 4, 5)):
	"""Días hábiles (lun–sáb por defecto) entre dos fechas, ambas incluidas."""
	d, h, n = getdate(desde), getdate(hasta), 0
	while d <= h:
		if d.weekday() in dias_laborales:
			n += 1
		d = add_days(d, 1)
	return n


def periodo_anterior(desde, hasta):
	desde, hasta = getdate(desde), getdate(hasta)
	n = date_diff(hasta, desde) + 1
	return add_days(desde, -n), add_days(desde, -1)


def meta_mes(mes, segmento=None, vendedor=None):
	f = get_first_day(mes)
	if vendedor:
		return flt(frappe.db.get_value("Meta Tablero", {"mes": f, "vendedor": vendedor}, "monto"))
	if segmento:
		return flt(frappe.db.get_value("Meta Tablero", {"mes": f, "segmento": segmento, "vendedor": ("is", "not set")}, "monto"))
	emp = frappe.db.get_value("Meta Tablero", {"mes": f, "segmento": ("is", "not set"), "vendedor": ("is", "not set")}, "monto")
	if emp:
		return flt(emp)
	return flt(frappe.db.sql(
		"select sum(monto) from `tabMeta Tablero` where mes = %s and ifnull(segmento, '') != '' and ifnull(vendedor, '') = ''", f)[0][0])


def as_int(v):
	return cint(v)


def vendedor_por_usuario():
	"""Usuario → vendedor: por el empleado vinculado al vendedor, o si el nombre completo coincide."""
	m = dict(frappe.db.sql(
		"""select e.user_id, sp.name from `tabSales Person` sp join `tabEmployee` e on e.name = sp.employee
		where ifnull(e.user_id, '') != ''"""))
	if frappe.db.has_column("Sales Person", "tablero_usuario"):
		m.update(dict(frappe.db.sql(
			"select tablero_usuario, name from `tabSales Person` where ifnull(tablero_usuario, '') != ''")))
	nombres = {n.lower(): n for n in frappe.get_all("Sales Person", filters={"is_group": 0}, pluck="name")}
	for u, nombre in frappe.db.sql("select name, full_name from `tabUser` where enabled = 1"):
		if u not in m and nombre and nombre.lower() in nombres:
			m[u] = nombres[nombre.lower()]
	return m
