"""Executive 360 · Capital de Trabajo (Gerencia → Principal): cartera por cobrar vs cuentas por pagar y flujo del mes."""

import re
from collections import defaultdict

import frappe
from frappe.utils import flt, get_first_day, getdate, nowdate

from luzoft_tablero import permisos as P
from luzoft_tablero.tablero_gerencial import datos as D

PAGE = "tablero-gerencial"
TARJETA = re.compile(r"tarjeta|credit\s*card|\btdc\b", re.I)
EDADES = (("0-30", "0–30 d"), ("31-60", "31–60 d"), ("61-90", "61–90 d"), ("90+", "+90 d"))


def _lado(party_type, hoy, cfg):
	rows = D.saldos_abiertos(party_type, hoy, cfg)
	for r in rows:
		r.saldo = abs(flt(r.saldo)) if party_type == "Supplier" else flt(r.saldo)
	edades = defaultdict(float)
	por_tercero = defaultdict(lambda: {"saldo": 0.0, "docs": 0, "nombre": "", "vencido": 0.0})
	for r in rows:
		b = D.bucket_edad(r.dias_vencido)
		edades["0-30" if b in ("por_vencer", "1-30") else b] += r.saldo
		x = por_tercero[r.tercero]
		x["saldo"] += r.saldo
		x["docs"] += 1
		x["nombre"] = r.tercero_nombre or r.tercero
		x["vencido"] += r.saldo if r.dias_vencido > 0 else 0
	top = sorted(({"tercero": k, **v} for k, v in por_tercero.items()), key=lambda x: -x["saldo"])[:5]
	return {
		"total": sum(r.saldo for r in rows), "vencida": sum(r.saldo for r in rows if r.dias_vencido > 0),
		"docs": len(rows), "terceros": len(por_tercero),
		"edades": [{"key": k, "label": l, "valor": edades.get(k, 0)} for k, l in EDADES], "top": top,
	}


def _bancos(cfg, hoy):
	cuentas = frappe.db.sql(
		"""select acc.name, acc.account_name, acc.account_number, acc.account_type,
			(select sum(gle.debit - gle.credit) from `tabGL Entry` gle where gle.account = acc.name and gle.is_cancelled = 0
				and gle.posting_date <= %(h)s) as saldo
		from `tabAccount` acc where acc.company = %(c)s and acc.is_group = 0 and acc.account_type in ('Bank', 'Cash')""",
		{"c": cfg.company, "h": hoy}, as_dict=True)
	usadas = [a for a in cuentas if not TARJETA.search(f"{a.account_name} {a.name}")]
	prefijos = sorted({(a.account_number or "")[:2] for a in usadas if a.account_number})
	return {"saldo": sum(flt(a.saldo) for a in usadas), "cuentas": len(usadas), "excluidas": len(cuentas) - len(usadas),
			"prefijo": prefijos[0] + "xx" if len(prefijos) == 1 else ""}


@frappe.whitelist()
def get_capital():
	P.check(PAGE)
	cfg = D.config()
	hoy = getdate(nowdate())
	cxc, cxp = _lado("Customer", hoy, cfg), _lado("Supplier", hoy, cfg)
	bancos = _bancos(cfg, hoy)
	inventario = flt(frappe.db.sql("""select sum(b.stock_value) from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse
		where w.company = %s""", cfg.company)[0][0])
	# capital de trabajo = lo que se convierte en caja pronto (bancos + cartera + inventario) − lo que se debe a proveedores
	corriente = flt(bancos.get("saldo")) + cxc["total"] + inventario
	neto = corriente - cxp["total"]
	ratio = round(corriente / cxp["total"], 2) if cxp["total"] else None
	estado = "sano" if ratio is None or ratio >= 1.5 else "ajustado" if ratio >= 1 else "riesgo"
	m_ini = get_first_day(hoy)
	pe = frappe.db.sql(
		"""select payment_type, sum(base_received_amount) as recibido, sum(base_paid_amount) as pagado, count(*) as n
		from `tabPayment Entry` where docstatus = 1 and company = %s and posting_date between %s and %s
			and payment_type in ('Receive', 'Pay') group by payment_type""", (cfg.company, m_ini, hoy), as_dict=True)
	cobros = sum(flt(r.recibido) for r in pe if r.payment_type == "Receive")
	pagos = sum(flt(r.pagado) for r in pe if r.payment_type == "Pay")
	return {
		"currency": cfg.currency, "neto": neto, "ratio": ratio, "estado": estado, "cxc": cxc, "cxp": cxp,
		"flujo": {"mes": str(m_ini), "cobros": cobros, "pagos": pagos, "neto": cobros - pagos,
				  "n_cobros": sum(r.n for r in pe if r.payment_type == "Receive"), "n_pagos": sum(r.n for r in pe if r.payment_type == "Pay")},
		"bancos": bancos,
		"corriente": {"bancos": flt(bancos.get("saldo")), "cxc": cxc["total"], "inventario": inventario, "total": corriente},
	}
