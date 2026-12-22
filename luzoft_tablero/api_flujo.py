"""Executive 360 · Flujo de Caja Proyectado (Gerencia → Principal).

Pronóstico día a día a 30/60/90 días con el comportamiento de pago real de clientes y proveedores:
- Cartera: cada factura entra en su vencimiento + el atraso promedio real de ese cliente (3+ pagos; si no, el general).
- Cartera vieja (vencida > 60 días): entra al ritmo real con que se ha recaudado cartera vieja (últimos 90 días).
- Ventas de contado: el promedio diario de los últimos 60 días, en días hábiles.
- Ventas a crédito futuras: su promedio diario, cobrado desde hoy + plazo promedio + atraso promedio (tramo "estimado").
- Proveedores: lo que no ha vencido, en su vencimiento; lo vencido, al ritmo real de pago a proveedores.
- Nómina: la última liquidación válida (recibos de nómina), los días 15 y último del mes.
- Pagos recurrentes: los que se registren en la pantalla (arriendos, cuotas, impuestos…).
"""

from collections import defaultdict

import frappe
from frappe.utils import add_days, cint, date_diff, flt, get_last_day, getdate, now_datetime, nowdate

from luzoft_tablero import permisos as P
from luzoft_tablero.api_capital import _bancos
from luzoft_tablero.tablero_gerencial import datos as D

PAGE = "tablero-gerencial"
LABORALES = (0, 1, 2, 3, 4, 5)  # lunes a sábado


def _atrasos(cfg, hoy):
	"""Atraso real (días después del vencimiento) ponderado por valor, por cliente y general (último año)."""
	rows = frappe.db.sql(
		"""select pay.party, pay.posting_date, si.due_date, -pay.amount as valor
		from `tabPayment Ledger Entry` pay join `tabSales Invoice` si on si.name = pay.against_voucher_no
		where pay.company = %(c)s and pay.account_type = 'Receivable' and pay.party_type = 'Customer' and pay.delinked = 0
			and pay.voucher_type != 'Sales Invoice' and pay.against_voucher_type = 'Sales Invoice' and pay.amount < 0
			and pay.posting_date >= %(d)s""", {"c": cfg.company, "d": add_days(hoy, -365)}, as_dict=True)
	por = defaultdict(lambda: [0.0, 0.0, 0])
	tot = [0.0, 0.0]
	for r in rows:
		if not r.due_date:
			continue
		dias = max(date_diff(r.posting_date, r.due_date), -30)
		v = flt(r.valor)
		por[r.party][0] += dias * v
		por[r.party][1] += v
		por[r.party][2] += 1
		tot[0] += dias * v
		tot[1] += v
	general = round(tot[0] / tot[1]) if tot[1] else 0
	clientes = {k: round(a / b) for k, (a, b, n) in por.items() if n >= 3 and b}
	return clientes, general


def _ritmo_pagos(cfg, hoy, party_type, viejo_dias, ventana=90):
	"""$/día pagado (o cobrado) a documentos que ya llevaban más de `viejo_dias` vencidos al momento del pago."""
	acc = "Receivable" if party_type == "Customer" else "Payable"
	dt = "Sales Invoice" if party_type == "Customer" else "Purchase Invoice"
	v = frappe.db.sql(
		f"""select sum(abs(pay.amount)) from `tabPayment Ledger Entry` pay join `tab{dt}` d on d.name = pay.against_voucher_no
		where pay.company = %(c)s and pay.account_type = %(a)s and pay.party_type = %(pt)s and pay.delinked = 0
			and pay.voucher_type != %(dt)s and pay.against_voucher_type = %(dt)s
			and pay.posting_date >= %(d)s and datediff(pay.posting_date, d.due_date) > %(v)s
			{"and pay.amount < 0" if party_type == "Customer" else ""}""",
		{"c": cfg.company, "a": acc, "pt": party_type, "dt": dt, "d": add_days(hoy, -ventana), "v": viejo_dias})[0][0]
	return flt(v) / ventana


def _ventas_ritmo(cfg, hoy, ventana=60):
	"""Promedio por día hábil de ventas de contado y de crédito (con IVA) y el plazo promedio de crédito."""
	rows = frappe.db.sql(
		"""select posting_date, due_date, base_grand_total from `tabSales Invoice`
		where docstatus = 1 and is_return = 0 and company = %s and posting_date between %s and %s""",
		(cfg.company, add_days(hoy, -ventana), add_days(hoy, -1)), as_dict=True)
	habiles = max(D.dias_habiles(add_days(hoy, -ventana), add_days(hoy, -1), LABORALES), 1)
	contado = sum(flt(r.base_grand_total) for r in rows if not r.due_date or r.due_date <= r.posting_date)
	credito = [r for r in rows if r.due_date and r.due_date > r.posting_date]
	monto_cr = sum(flt(r.base_grand_total) for r in credito)
	plazo = round(sum(date_diff(r.due_date, r.posting_date) * flt(r.base_grand_total) for r in credito) / monto_cr) if monto_cr else 30
	return contado / habiles, monto_cr / habiles, plazo


def _nomina(cfg, hoy):
	"""Neto de la última liquidación válida y su frecuencia (si hay recibos de nómina)."""
	if not frappe.db.table_exists("Salary Slip"):
		return 0.0, None
	ult = frappe.db.sql("""select max(end_date) from `tabSalary Slip` where docstatus = 1 and company = %s""", cfg.company)[0][0]
	if not ult:
		return 0.0, None
	r = frappe.db.sql("""select sum(base_net_pay), max(payroll_frequency) from `tabSalary Slip`
		where docstatus = 1 and company = %s and end_date = %s""", (cfg.company, ult), as_list=True)[0]
	return flt(r[0]), r[1]


def _recurrentes():
	conf = frappe.get_cached_doc("Configuracion Tablero")
	return [frappe._dict(r.as_dict()) for r in (conf.get("flujo_recurrentes") or []) if cint(r.activo)]


def _cae(r, d):
	"""¿El pago recurrente r cae en la fecha d?"""
	dia = min(max(cint(r.dia) or 1, 1), 31)
	fin = get_last_day(d).day
	if r.frecuencia == "Semanal":
		return d.isoweekday() == min(dia, 7)
	if r.frecuencia == "Quincenal":
		return d.day in (min(dia, fin), min(dia + 15, fin)) if dia <= 15 else d.day in (dia - 15, min(dia, fin))
	if r.frecuencia == "Anual":
		return d.month == cint(r.mes or 1) and d.day == min(dia, fin)
	return d.day == min(dia, fin)  # mensual


@frappe.whitelist()
def get_flujo(dias=90):
	P.check(PAGE)
	dias = cint(dias) if cint(dias) in (30, 60, 90) else 90
	cfg = D.config()
	hoy = getdate(nowdate())
	conf = frappe.get_cached_doc("Configuracion Tablero")
	minimo = flt(conf.get("caja_minima"))
	bancos = _bancos(cfg, hoy)
	ent, sal = defaultdict(float), defaultdict(float)
	ent_est = defaultdict(float)

	# --- cartera
	atraso_cli, atraso_gen = _atrasos(cfg, hoy)
	cxc = D.saldos_abiertos("Customer", hoy, cfg)
	viejo_cxc = 0.0
	for r in cxc:
		if r.saldo <= 0:
			continue
		if r.dias_vencido > 60:
			viejo_cxc += r.saldo
			continue
		f = add_days(r.vencimiento or hoy, atraso_cli.get(r.tercero, atraso_gen))
		ent[max(getdate(f), add_days(hoy, 1))] += r.saldo
	ritmo_viejo_cxc = _ritmo_pagos(cfg, hoy, "Customer", 60)
	contado, credito, plazo = _ventas_ritmo(cfg, hoy)
	inicio_est = add_days(hoy, plazo + max(atraso_gen, 0))

	# --- proveedores
	cxp = D.saldos_abiertos("Supplier", hoy, cfg)
	viejo_cxp = 0.0
	for r in cxp:
		s = abs(flt(r.saldo))
		if r.dias_vencido > 0:
			viejo_cxp += s
		else:
			sal[max(getdate(r.vencimiento or hoy), add_days(hoy, 1))] += s
	ritmo_viejo_cxp = _ritmo_pagos(cfg, hoy, "Supplier", 0)
	nomina, frec_nomina = _nomina(cfg, hoy)
	por_pago_nomina = nomina if frec_nomina in ("Fortnightly", "Bimonthly") else nomina / 2
	rec = _recurrentes()

	pend_cxc, pend_cxp = viejo_cxc, viejo_cxp
	serie, saldo = [{"fecha": str(hoy), "saldo": bancos["saldo"], "estimado": False}], bancos["saldo"]
	punto = (saldo, hoy)
	tot = defaultdict(float)
	for i in range(1, dias + 1):
		d = add_days(hoy, i)
		habil = d.weekday() in LABORALES
		e = ent.get(d, 0.0)
		tot["cartera"] += e
		cobro_viejo = min(ritmo_viejo_cxc, pend_cxc)
		pend_cxc -= cobro_viejo
		e += cobro_viejo
		tot["cartera_vieja"] += cobro_viejo
		if habil:
			e += contado
			tot["contado"] += contado
			if d >= inicio_est:
				e += credito
				tot["estimado"] += credito
		s = sal.get(d, 0.0)
		tot["proveedores"] += s
		pago_viejo = min(ritmo_viejo_cxp, pend_cxp)
		pend_cxp -= pago_viejo
		s += pago_viejo
		tot["proveedores"] += pago_viejo
		if por_pago_nomina and d.day in (15, get_last_day(d).day):
			s += por_pago_nomina
			tot["nomina"] += por_pago_nomina
		for r in rec:
			if _cae(r, d):
				if r.tipo == "Entrada":
					e += flt(r.valor)
					tot["rec_entradas"] += flt(r.valor)
				else:
					s += flt(r.valor)
					tot["recurrentes"] += flt(r.valor)
		saldo += e - s
		serie.append({"fecha": str(d), "saldo": saldo, "entradas": e, "salidas": s, "estimado": d >= inicio_est})
		if saldo < punto[0]:
			punto = (saldo, d)

	semanas = []
	for k in range(0, dias, 7):
		tramo = serie[1 + k: 1 + min(k + 7, dias)]
		if not tramo:
			continue
		e = sum(x["entradas"] for x in tramo)
		s = sum(x["salidas"] for x in tramo)
		semanas.append({"desde": tramo[0]["fecha"], "hasta": tramo[-1]["fecha"], "entradas": e, "salidas": s, "neto": e - s, "saldo": tramo[-1]["saldo"]})

	entradas = sum(x.get("entradas", 0) for x in serie)
	salidas = sum(x.get("salidas", 0) for x in serie)
	return {
		"dias": dias, "calculado": str(now_datetime())[:16], "minimo": minimo, "currency": cfg.currency,
		"saldo_hoy": bancos["saldo"], "bancos": bancos, "punto_bajo": punto[0], "fecha_punto_bajo": str(punto[1]),
		"entradas": entradas, "salidas": salidas, "saldo_final": saldo, "inicio_estimado": str(inicio_est) if inicio_est <= add_days(hoy, dias) else None,
		"estado": "riesgo" if punto[0] < 0 else "alerta" if punto[0] < minimo else "sano",
		"serie": serie, "semanas": semanas, "totales": tot,
		"supuestos": {
			"atraso_general": atraso_gen, "clientes_con_historia": len(atraso_cli), "ritmo_cartera_vieja": ritmo_viejo_cxc,
			"cartera_vieja": viejo_cxc, "contado": contado, "credito": credito, "plazo": plazo,
			"deuda_vieja": viejo_cxp, "ritmo_proveedores": ritmo_viejo_cxp, "nomina": nomina, "frecuencia_nomina": frec_nomina,
			"nomina_por_pago": por_pago_nomina,
		},
		"recurrentes": [{"idx": r.idx, "concepto": r.concepto, "valor": flt(r.valor), "frecuencia": r.frecuencia, "dia": cint(r.dia),
						 "tipo": r.tipo, "mes": cint(r.mes)} for r in rec],
	}


# ---------------------------------------------------------------- editar supuestos desde la pantalla (solo Gerencia)
@frappe.whitelist()
def agregar_recurrente(concepto, valor, frecuencia="Mensual", dia=1, tipo="Salida", mes=None):
	P.check(PAGE)
	if not (concepto or "").strip() or flt(valor) <= 0:
		frappe.throw("Escribe el concepto y un valor mayor que cero.")
	if frecuencia not in ("Mensual", "Quincenal", "Semanal", "Anual") or tipo not in ("Salida", "Entrada"):
		frappe.throw("Frecuencia o tipo no válidos.")
	conf = frappe.get_doc("Configuracion Tablero")
	conf.append("flujo_recurrentes", {"concepto": concepto.strip(), "valor": flt(valor), "frecuencia": frecuencia,
									  "dia": min(max(cint(dia) or 1, 1), 31), "tipo": tipo, "mes": cint(mes) or None, "activo": 1})
	conf.save(ignore_permissions=True)
	return True


@frappe.whitelist()
def quitar_recurrente(idx):
	P.check(PAGE)
	conf = frappe.get_doc("Configuracion Tablero")
	conf.flujo_recurrentes = [r for r in conf.flujo_recurrentes if r.idx != cint(idx)]
	conf.save(ignore_permissions=True)
	return True


@frappe.whitelist()
def guardar_minimo(valor):
	P.check(PAGE)
	frappe.db.set_single_value("Configuracion Tablero", "caja_minima", max(flt(valor), 0))
	frappe.clear_document_cache("Configuracion Tablero", "Configuracion Tablero")
	return True
