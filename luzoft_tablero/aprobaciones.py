"""Executive 360 · Aprobaciones de Gerencia: margen, venta bajo costo y precio cotizado.

Antes de enviar una cotización, orden o factura de venta se revisa cada línea contra su costo:
  - Venta bajo costo: el precio neto es menor que el costo.
  - Margen: el precio no alcanza el piso = el mayor entre costo / (1 − margen mínimo) y costo × (1 + piso de la categoría).
  - Precio cotizado: el precio está más de la tolerancia por debajo de la lista de precios.
Si alguna línea rompe una regla y no hay una aprobación vigente con las mismas líneas, el envío se detiene.
El vendedor pide la autorización (con su motivo) y Gerencia la aprueba o rechaza desde el Tablero Gerencial.
"""

import hashlib

import frappe
from frappe.utils import add_days, cint, flt, get_fullname, now_datetime

from luzoft_tablero import permisos as P

DOCTYPE = "Autorizacion E360"
GERENCIA = "tablero-gerencial"
CAMPO_ACTIVO = {"Quotation": "aut_cotizacion", "Sales Order": "aut_orden", "Sales Invoice": "aut_factura"}
GRAVEDAD = ["Venta bajo costo", "Margen", "Precio cotizado"]


def _reglas():
	c = frappe.get_cached_doc("Configuracion Tablero")
	return frappe._dict(
		activo=cint(c.get("aut_activo")),
		docs={dt for dt, f in CAMPO_ACTIVO.items() if cint(c.get(f))},
		margen=flt(c.get("aut_margen_min")),
		tolerancia=flt(c.get("aut_tolerancia_lista")) if c.get("aut_tolerancia_lista") is not None else 2,
		vigencia=cint(c.get("aut_vigencia")) or 15,
		pisos={r.lista: flt(r.piso) for r in (c.get("aut_pisos") or [])},
	)


# ------------------------------------------------------------------ análisis de un documento
def _costo(item, bodega, company):
	if bodega:
		v = frappe.db.get_value("Bin", {"item_code": item, "warehouse": bodega}, "valuation_rate")
		if flt(v):
			return flt(v)
	v = frappe.db.sql(
		"""select avg(b.valuation_rate) from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse
		where b.item_code = %s and w.company = %s and b.valuation_rate > 0""", (item, company))[0][0]
	if flt(v):
		return flt(v)
	v = frappe.db.get_value("Item", item, ["valuation_rate", "last_purchase_rate"]) or (0, 0)
	return flt(v[0]) or flt(v[1])


def analizar(doc, reglas=None):
	"""Líneas del documento que rompen alguna regla, con sus cifras (en moneda de la empresa, por unidad de la línea)."""
	r = reglas or _reglas()
	lista = doc.get("selling_price_list")
	piso_cat = r.pisos.get(lista, 0)
	out = []
	for it in doc.get("items") or []:
		if not it.item_code or not frappe.get_cached_value("Item", it.item_code, "is_stock_item"):
			continue
		cf = flt(it.conversion_factor) or 1
		costo = _costo(it.item_code, it.get("warehouse"), doc.company) * cf
		neto = flt(it.base_net_rate)
		precio_lista = flt(it.base_price_list_rate)
		qty = flt(it.qty)
		if costo <= 0 or neto <= 0 or qty <= 0:
			continue
		piso = max(costo / (1 - r.margen / 100) if r.margen < 100 else costo, costo * (1 + piso_cat / 100))
		tipo = None
		if neto < costo - 0.005:
			tipo = "Venta bajo costo"
		elif neto < piso - 0.5:
			tipo = "Margen"
		elif precio_lista and r.tolerancia < 100 and neto < precio_lista * (1 - r.tolerancia / 100) - 0.5:
			tipo = "Precio cotizado"
		if not tipo:
			continue
		out.append(frappe._dict(
			item_code=it.item_code, item_name=it.item_name, tipo=tipo, qty=qty, neto=neto, lista=precio_lista, costo=costo,
			margen_venta=round(100 * (neto - costo) / neto, 2), utilidad_costo=round(100 * (neto - costo) / costo, 2),
			piso_pct=round(100 * (piso - costo) / costo, 2), utilidad_total=(neto - costo) * qty,
			perdida=max(costo - neto, 0) * qty, brecha_piso=max(piso - neto, 0) * qty,
			bajo_lista=max(precio_lista - neto, 0) * qty if precio_lista else 0,
		))
	return out


def _firma(doc, lineas):
	base = "|".join([doc.get("party_name") or doc.get("customer") or "", doc.get("selling_price_list") or ""] +
					sorted(f"{l.item_code}:{flt(l.qty, 3)}:{flt(l.neto, 2)}" for l in lineas))
	return hashlib.sha1(base.encode()).hexdigest()[:20]


def _cliente(doc):
	if doc.doctype == "Quotation":
		return doc.party_name if doc.quotation_to == "Customer" else None
	return doc.customer


def _aprobada(doc, firma, r):
	"""Aprobación del mismo documento, o de otro del mismo cliente con las mismas líneas y aún vigente."""
	a = frappe.db.get_value(DOCTYPE, {"reference_doctype": doc.doctype, "reference_name": doc.name, "firma": firma, "estado": "Aprobada"})
	if a:
		return a
	return frappe.db.get_value(DOCTYPE, {"firma": firma, "estado": "Aprobada", "fecha_decision": [">=", add_days(now_datetime(), -r.vigencia)]})


# ------------------------------------------------------------------ control al enviar
def validar_envio(doc, method=None):
	"""doc_events before_submit de Quotation / Sales Order / Sales Invoice."""
	if doc.get("is_return") or frappe.flags.in_install or frappe.flags.in_migrate or frappe.flags.in_patch:
		return
	r = _reglas()
	if not r.activo or doc.doctype not in r.docs:
		return
	lineas = analizar(doc, r)
	if not lineas:
		return
	firma = _firma(doc, lineas)
	if _aprobada(doc, firma, r):
		return
	pend = frappe.db.get_value(DOCTYPE, {"reference_doctype": doc.doctype, "reference_name": doc.name, "estado": ["in", ["Pendiente", "Rechazada"]]},
							   ["name", "estado", "firma", "comentario"], as_dict=True, order_by="creation desc")
	filas = "".join(
		f"<li><b>{frappe.utils.escape_html(l.item_code)}</b> · {l.tipo} · neto {frappe.format(l.neto, {'fieldtype': 'Currency'})}"
		f" · costo {frappe.format(l.costo, {'fieldtype': 'Currency'})} · margen {l.margen_venta}%</li>" for l in lineas[:8])
	if pend and pend.firma == firma and pend.estado == "Pendiente":
		msg = f"La solicitud <b>{pend.name}</b> está esperando la decisión de Gerencia."
		boton = ""
	elif pend and pend.firma == firma and pend.estado == "Rechazada":
		msg = f"Gerencia <b>rechazó</b> la solicitud {pend.name}" + (f": <i>{frappe.utils.escape_html(pend.comentario)}</i>" if pend.comentario else ".") + \
			  " Corrige los precios o pide una nueva autorización."
		boton = _boton(doc)
	else:
		msg = "Pide la autorización y Gerencia la verá en su tablero."
		boton = _boton(doc)
	frappe.throw(f"Este documento necesita autorización de Gerencia:<ul>{filas}</ul>{msg}{boton}",
				 title="Requiere autorización de Gerencia")


def _boton(doc):
	# el mensaje de error se limpia de onclick/botones: un enlace con este href lo atiende e360_aut.js
	from urllib.parse import quote

	return (f'<p style="margin-top:12px"><a class="btn btn-primary btn-sm" href="#e360-solicitar/{quote(doc.doctype)}/{quote(doc.name)}">'
			"Solicitar autorización</a></p>")


# ------------------------------------------------------------------ vendedor: pedir
@frappe.whitelist()
def solicitar(doctype, name, motivo=None):
	if doctype not in CAMPO_ACTIVO:
		frappe.throw("Documento no soportado.")
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("write")
	if doc.docstatus != 0:
		frappe.throw("Solo se pide autorización para documentos en borrador.")
	r = _reglas()
	lineas = analizar(doc, r)
	if not lineas:
		return {"estado": "sin_reglas", "msg": "Este documento no rompe ninguna regla; ya lo puedes enviar."}
	firma = _firma(doc, lineas)
	if _aprobada(doc, firma, r):
		return {"estado": "Aprobada", "msg": "Ya está aprobado; lo puedes enviar."}
	# una sola solicitud viva por documento: si cambiaron las líneas, la anterior se anula
	for v in frappe.get_all(DOCTYPE, filters={"reference_doctype": doctype, "reference_name": name, "estado": "Pendiente"}, fields=["name", "firma"]):
		if v.firma == firma:
			if motivo:
				frappe.db.set_value(DOCTYPE, v.name, "motivo", motivo)
			return {"estado": "Pendiente", "name": v.name, "msg": f"La solicitud {v.name} ya está en manos de Gerencia."}
		frappe.db.set_value(DOCTYPE, v.name, {"estado": "Anulada", "comentario": "Cambiaron las líneas del documento."})
	vendedor = ", ".join(x.sales_person for x in (doc.get("sales_team") or []) if x.sales_person)
	cliente = _cliente(doc)
	a = frappe.get_doc({
		"doctype": DOCTYPE, "estado": "Pendiente", "company": doc.company,
		"tipo": min((l.tipo for l in lineas), key=GRAVEDAD.index),
		"reference_doctype": doctype, "reference_name": name,
		"cliente": cliente, "cliente_nombre": doc.get("customer_name") or doc.get("party_name") or cliente,
		"lista": doc.get("selling_price_list"), "solicitado_por": frappe.session.user, "vendedor": vendedor,
		"motivo": motivo, "firma": firma,
		"perdida": sum(l.perdida for l in lineas), "utilidad": sum(l.utilidad_total for l in lineas),
		"bajo_lista": sum(l.bajo_lista for l in lineas), "brecha_piso": sum(l.brecha_piso for l in lineas),
		"lineas": lineas,
	})
	a.insert(ignore_permissions=True)
	_avisar(_aprobadores(), f"Autorización {a.name}: {a.tipo} · {a.cliente_nombre}", a.name)
	frappe.publish_realtime("e360_aprobaciones", {"accion": "nueva", "name": a.name})
	return {"estado": "Pendiente", "name": a.name, "msg": f"Solicitud {a.name} enviada a Gerencia."}


@frappe.whitelist()
def estado_documento(doctype, name):
	"""Para el formulario: ¿rompe reglas? ¿hay solicitud y en qué va?"""
	if doctype not in CAMPO_ACTIVO or not frappe.has_permission(doctype, "read", name):
		return None
	r = _reglas()
	if not r.activo or doctype not in r.docs:
		return None
	doc = frappe.get_doc(doctype, name)
	if doc.docstatus != 0:
		return None
	lineas = analizar(doc, r)
	if not lineas:
		return {"estado": "ok"}
	firma = _firma(doc, lineas)
	ap = _aprobada(doc, firma, r)
	if ap:
		return {"estado": "Aprobada", "name": ap}
	s = frappe.db.get_value(DOCTYPE, {"reference_doctype": doctype, "reference_name": name, "firma": firma, "estado": ["in", ["Pendiente", "Rechazada"]]},
							["name", "estado", "comentario"], as_dict=True, order_by="creation desc")
	return {"estado": s.estado if s else "Requiere", "name": s and s.name, "comentario": s and s.comentario,
			"lineas": len(lineas), "tipo": min((l.tipo for l in lineas), key=GRAVEDAD.index)}


# ------------------------------------------------------------------ Gerencia: bandeja y decisión
def _check_gerencia():
	P.check(GERENCIA)


def _aprobadores():
	page = "tablero-gerencial"
	roles = frappe.get_all("Has Role", filters={"parent": page, "parenttype": "Custom Role"}, pluck="role") if frappe.db.exists(
		"Custom Role", {"page": page}) else []
	if not roles:
		roles = frappe.get_all("Has Role", filters={"parent": page, "parenttype": "Page"}, pluck="role")
	roles = set(roles) | {"System Manager"}
	users = frappe.get_all("Has Role", filters={"role": ["in", list(roles)], "parenttype": "User"}, pluck="parent", distinct=True)
	return [u for u in users if u not in ("Administrator", "Guest") and frappe.db.get_value("User", u, ["enabled", "user_type"]) == (1, "System User")]


def _avisar(usuarios, asunto, name):
	for u in set(usuarios):
		try:
			frappe.get_doc({"doctype": "Notification Log", "for_user": u, "type": "Alert", "subject": asunto,
							"document_type": DOCTYPE, "document_name": name, "from_user": frappe.session.user}).insert(ignore_permissions=True)
		except Exception:
			frappe.log_error(title="Executive 360: aviso de autorización")


@frappe.whitelist()
def contar():
	if not P.puede(GERENCIA):
		return None
	return frappe.db.count(DOCTYPE, {"estado": "Pendiente"})


def _fila(a):
	return {"name": a.name, "tipo": a.tipo, "estado": a.estado, "cliente": a.cliente_nombre or a.cliente,
			"doc": a.reference_name, "doctype": a.reference_doctype, "pide": get_fullname(a.solicitado_por) if a.solicitado_por else "",
			"vendedor": a.vendedor, "motivo": a.motivo, "lineas": a.n or 0, "fecha": str(a.creation),
			"perdida": flt(a.perdida), "bajo_lista": flt(a.bajo_lista), "brecha_piso": flt(a.brecha_piso), "utilidad": flt(a.utilidad),
			"decidio": get_fullname(a.decidido_por) if a.decidido_por else "", "fecha_decision": str(a.fecha_decision or ""), "comentario": a.comentario}


@frappe.whitelist()
def bandeja(historial=0):
	_check_gerencia()
	cond = "a.estado = 'Pendiente'" if not cint(historial) else "a.estado in ('Aprobada', 'Rechazada') and a.fecha_decision >= %(d)s"
	rows = frappe.db.sql(
		f"""select a.*, (select count(*) from `tabAutorizacion E360 Linea` l where l.parent = a.name) as n
		from `tabAutorizacion E360` a where {cond} order by {"a.creation asc" if not cint(historial) else "a.fecha_decision desc"} limit 300""",
		{"d": add_days(now_datetime(), -60)}, as_dict=True)
	return {"filas": [_fila(a) for a in rows], "currency": frappe.get_cached_value("Company", rows[0].company, "default_currency") if rows else None}


@frappe.whitelist()
def detalle(name):
	_check_gerencia()
	a = frappe.get_doc(DOCTYPE, name)
	r = _reglas()
	vigente = None
	if a.estado == "Pendiente" and frappe.db.exists(a.reference_doctype, a.reference_name):
		doc = frappe.get_doc(a.reference_doctype, a.reference_name)
		vigente = doc.docstatus == 0 and _firma(doc, analizar(doc, r)) == a.firma
	return {**_fila(frappe._dict(a.as_dict(), n=len(a.lineas))), "lista": a.lista, "vigente": vigente,
			"lineas_det": [l.as_dict() for l in a.lineas], "url": f"/app/{frappe.scrub(a.reference_doctype).replace('_', '-')}/{a.reference_name}"}


@frappe.whitelist()
def decidir(name, decision, comentario=None):
	_check_gerencia()
	if decision not in ("Aprobada", "Rechazada"):
		frappe.throw("Decisión no válida.")
	if decision == "Rechazada" and not (comentario or "").strip():
		frappe.throw("Escribe el motivo del rechazo para el vendedor.")
	a = frappe.get_doc(DOCTYPE, name)
	if a.estado != "Pendiente":
		frappe.throw(f"Esta solicitud ya está {a.estado.lower()}.")
	a.estado, a.decidido_por, a.fecha_decision, a.comentario = decision, frappe.session.user, now_datetime(), comentario
	a.save(ignore_permissions=True)
	if a.solicitado_por:
		_avisar([a.solicitado_por], f"Gerencia {'aprobó' if decision == 'Aprobada' else 'rechazó'} {a.name} · {a.reference_name}"
				+ (f": {comentario}" if comentario else ""), a.name)
	frappe.publish_realtime("e360_aprobaciones", {"accion": "decision", "name": a.name})
	return a.estado


@frappe.whitelist()
def reglas():
	_check_gerencia()
	r = _reglas()
	return {**r, "docs": sorted(r.docs), "pisos": [{"lista": k, "piso": v} for k, v in r.pisos.items()]}
