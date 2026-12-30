"""Executive 360 · Centro de Excepciones (Gerencia → Principal y página e360-excepciones).

Compras y ventas que se salieron de lo normal y alguien debe mirar. Cada caso = un documento + un motivo:

Compras (facturas de compra enviadas):
  mejor_vez        se pagó más que el mejor precio pagado en los últimos N días (a cualquier proveedor)
  costumbre        se pagó más que el costo promedio de las compras de los últimos N días
  primera_vez      nunca se había comprado esa referencia: nadie ha validado el costo
  lista_proveedor  se pagó más que la lista de precios acordada con el proveedor
Ventas (facturas de venta enviadas):
  margen_factura   la ganancia de toda la factura quedó por debajo del X %
  bajo_costo       una línea se vendió por debajo del costo
  bajo_lista       una línea se vendió por debajo del precio de lista (más allá de la tolerancia)
  descuento        descuento mayor al permitido

Flujo: Compras escribe la explicación · quien aprueba (Gerencia; en ventas también la dirección comercial)
devuelve con observación o aprueba con nota (la nota queda escrita en el documento).
La detección corre sola cada 15 minutos y con el botón "Actualizar ahora".
"""

import json
from collections import defaultdict

import frappe
from frappe.utils import add_days, cint, flt, get_datetime, getdate, now_datetime, nowdate

from luzoft_tablero import permisos as P
from luzoft_tablero.aprobaciones import _costo
from luzoft_tablero.tablero_gerencial import datos as D

DT = "Excepcion E360"
MOTIVOS = {
	"mejor_vez": ("🥇", "Se pagó más que la mejor vez", "Compras", "Ya se había comprado más barato en los últimos meses, a este o a otro proveedor", "Se pagó de más"),
	"costumbre": ("📈", "Se pagó más caro que de costumbre", "Compras", "El costo de esta compra quedó por encima del promedio que traía el producto", "Se pagó de más"),
	"primera_vez": ("🆕", "Primera vez que se compra", "Compras", "No hay compras anteriores de esta referencia, así que nadie ha validado el costo", "Valor de la compra"),
	"lista_proveedor": ("📋", "Se pagó más que la lista del proveedor", "Compras", "El precio de la factura quedó por encima de la lista acordada con el proveedor", "Se pagó de más"),
	"margen_factura": ("📉", "Factura que dejó menos del {m}%", "Ventas", "La ganancia de toda la factura quedó por debajo del {m}%", "Se dejó de ganar"),
	"bajo_costo": ("⚠️", "Se vendió por debajo del costo", "Ventas", "Al menos un producto se vendió por menos de lo que costó", "Pérdida"),
	"bajo_lista": ("💲", "Se vendió por debajo del precio de lista", "Ventas", "El precio quedó por debajo de la lista de precios del cliente", "Bajo la lista"),
	"descuento": ("🎫", "Descuento mayor al permitido", "Ventas", "Se dio un descuento mayor al que permite la política", "Descuento dado"),
}


def _reglas():
	c = frappe.get_cached_doc("Configuracion Tablero")
	excl = {x.strip().lower() for x in (c.get("exc_excluir") or "").replace(",", "\n").split("\n") if x.strip()}
	return frappe._dict(
		tol=flt(c.get("exc_tolerancia_compra")) or 3, dias=cint(c.get("exc_dias_historia")) or 180,
		margen=flt(c.get("exc_margen_factura")) or 10, tol_lista=flt(c.get("exc_tolerancia_lista")) or 2,
		descuento=flt(c.get("descuento_alto")) or 30, excluir=excl,
		pisos={r.lista: flt(r.piso) for r in (c.get("aut_pisos") or [])}, margen_min=flt(c.get("aut_margen_min")),
		listas=[l.strip() for l in (c.get("compras_listas_margen") or "").replace(",", "\n").split("\n") if l.strip()][:4],
	)


def puede_aprobar(area):
	if P.puede("tablero-gerencial"):
		return True
	return area == "Ventas" and P.es_gerente_ventas()


def puede_explicar():
	roles = set(frappe.get_roles())
	return P.puede("tablero-gerencial") or P.puede("e360-excepciones") or bool(roles & {"Purchase User", "Purchase Manager", "E360 Compras"})


def _check_ver():
	P.check("tablero-gerencial", "e360-excepciones", "e360-compras")


# ---------------------------------------------------------------- detección
def _guardar(cfg, clave, motivo, doc, lineas, monto, tercero, tercero_nombre, vendedor=None):
	if not lineas:
		return 0
	if frappe.db.exists(DT, {"clave": clave}):
		return 0
	frappe.get_doc({
		"doctype": DT, "clave": clave, "motivo": motivo, "area": MOTIVOS[motivo][2], "estado": "Sin aprobar", "monto": monto,
		"reference_doctype": doc.doctype, "reference_name": doc.name, "company": cfg.company,
		"fecha_documento": get_datetime(f"{doc.posting_date} {doc.posting_time or '00:00:00'}"),
		"tercero": tercero, "tercero_nombre": tercero_nombre, "vendedor": vendedor, "usuario": doc.owner,
		"lineas_json": json.dumps(lineas, default=str), "conversacion": "[]",
	}).insert(ignore_permissions=True)
	return 1


def _detectar_compras(cfg, r, desde):
	pis = frappe.db.sql(
		"""select pi.name, pi.supplier, pi.supplier_name, pi.posting_date, pi.posting_time, pi.owner, pi.buying_price_list,
			(select default_price_list from `tabSupplier` s where s.name = pi.supplier) as lista_prov
		from `tabPurchase Invoice` pi where pi.docstatus = 1 and pi.is_return = 0 and pi.company = %s and pi.posting_date >= %s""",
		(cfg.company, desde), as_dict=True)
	if not pis:
		return 0
	lineas = frappe.db.sql(
		"""select pii.parent, pii.item_code, pii.item_name, pii.stock_qty as qty, pii.base_net_amount as valor,
			pii.base_net_rate / ifnull(nullif(pii.conversion_factor, 0), 1) as costo, it.brand
		from `tabPurchase Invoice Item` pii join `tabItem` it on it.name = pii.item_code and it.is_stock_item = 1
		where pii.parent in %s and pii.stock_qty > 0""", ([p.name for p in pis],), as_dict=True)
	items = list({l.item_code for l in lineas})
	hist = defaultdict(list)
	if items:
		for h in frappe.db.sql(
			"""select pii.item_code, pi.name, pi.supplier_name, pi.posting_date, pii.stock_qty as qty,
				pii.base_net_rate / ifnull(nullif(pii.conversion_factor, 0), 1) as costo
			from `tabPurchase Invoice Item` pii join `tabPurchase Invoice` pi on pi.name = pii.parent
			where pi.docstatus = 1 and pi.is_return = 0 and pi.company = %s and pii.item_code in %s and pii.stock_qty > 0
			order by pi.posting_date, pi.posting_time""", (cfg.company, items), as_dict=True):
			hist[h.item_code].append(h)
	por_doc = defaultdict(list)
	for l in lineas:
		por_doc[l.parent].append(l)
	n = 0
	for pi in pis:
		casos = defaultdict(list)
		for l in por_doc.get(pi.name, []):
			antes = [h for h in hist[l.item_code] if h.name != pi.name and getdate(h.posting_date) <= getdate(pi.posting_date)]
			base = {"item": l.item_code, "nombre": l.item_name, "marca": l.brand or "", "qty": flt(l.qty), "costo": flt(l.costo)}
			if not antes:
				casos["primera_vez"].append({**base, "monto": flt(l.valor), "texto": "nunca se había comprado, no hay con qué comparar el costo"})
				continue
			ventana = [h for h in antes if (getdate(pi.posting_date) - getdate(h.posting_date)).days <= r.dias] or antes[-3:]
			mejor = min(ventana, key=lambda h: flt(h.costo))
			if flt(l.costo) > flt(mejor.costo) * (1 + r.tol / 100):
				dif = (flt(l.costo) - flt(mejor.costo)) * flt(l.qty)
				casos["mejor_vez"].append({**base, "monto": dif, "ref": flt(mejor.costo),
					"texto": f"el mejor precio que hemos pagado fue {_cop(mejor.costo)} a {mejor.supplier_name} (factura {mejor.name}, {mejor.posting_date}), "
							 f"así que se pagó {_pct(l.costo, mejor.costo)}: {_cop(dif)} de más"})
			qty = sum(flt(h.qty) for h in ventana)
			prom = sum(flt(h.costo) * flt(h.qty) for h in ventana) / qty if qty else 0
			if prom and flt(l.costo) > prom * (1 + r.tol / 100):
				dif = (flt(l.costo) - prom) * flt(l.qty)
				casos["costumbre"].append({**base, "monto": dif, "ref": prom,
					"texto": f"antes costaba en promedio {_cop(prom)}, así que se pagó {_pct(l.costo, prom)}: {_cop(dif)} de más"})
			acordado = _precio_acordado(l.item_code, pi)
			if acordado and flt(l.costo) > acordado * (1 + r.tol / 100):
				dif = (flt(l.costo) - acordado) * flt(l.qty)
				casos["lista_proveedor"].append({**base, "monto": dif, "ref": acordado,
					"texto": f"la lista acordada con el proveedor dice {_cop(acordado)}, así que se pagó {_pct(l.costo, acordado)}: {_cop(dif)} de más"})
		for motivo, ls in casos.items():
			n += _guardar(cfg, f"{pi.name}|{motivo}", motivo, frappe._dict(pi, doctype="Purchase Invoice"), ls,
						  sum(x["monto"] for x in ls), pi.supplier, pi.supplier_name)
	return n


def _precio_acordado(item, pi):
	listas = [x for x in (pi.lista_prov, pi.buying_price_list) if x]
	filtros = {"item_code": item, "buying": 1}
	for lista in listas:
		v = frappe.db.get_value("Item Price", {**filtros, "price_list": lista}, "price_list_rate", order_by="valid_from desc")
		if flt(v):
			return flt(v)
	v = frappe.db.get_value("Item Price", {**filtros, "supplier": pi.supplier}, "price_list_rate", order_by="valid_from desc")
	return flt(v)


def _detectar_ventas(cfg, r, desde):
	canal = frappe.db.has_column("Sales Invoice", "custom_canal_de_venta")
	extra = ", si.owner as usuario, si.posting_time as hora, sii.base_price_list_rate * sii.qty as lista_monto, sii.warehouse as bodega"
	extra += ", si.custom_canal_de_venta as canal" if canal else ", '' as canal"
	# las excepciones de venta comparan contra el costo de inventario, sin importar cómo se muestre la utilidad
	rows = [x for x in D.lineas_venta(desde, nowdate(), cfg, select_extra=extra, real=True) if not x.es_nc and x.es_inventario]
	autorizadas = set(frappe.get_all("Autorizacion E360", filters={"estado": "Aprobada", "reference_doctype": "Sales Invoice"},
									 pluck="reference_name")) if frappe.db.table_exists("Autorizacion E360") else set()
	por_fact = defaultdict(list)
	for x in rows:
		if (x.canal or "").lower() in r.excluir or (x.cliente or "").lower() in r.excluir or (x.cliente_nombre or "").lower() in r.excluir:
			continue
		if x.factura in autorizadas:
			continue
		if x.sin_costo:
			x.costo = _costo(x.item, x.bodega, cfg.company) * flt(x.qty)
		por_fact[x.factura].append(x)
	n = 0
	for fac, ls in por_fact.items():
		f0 = ls[0]
		doc = frappe._dict(doctype="Sales Invoice", name=fac, posting_date=f0.fecha, posting_time=f0.hora, owner=f0.usuario)
		venta, costo = sum(x.venta for x in ls), sum(x.costo for x in ls)
		casos = defaultdict(list)
		for x in ls:
			q = flt(x.qty) or 1
			base = {"item": x.item, "nombre": x.item_nombre, "marca": x.marca, "qty": flt(x.qty), "costo": x.costo / q,
					"precio": x.venta / q, "lista": x.lista}
			if x.costo > 0 and x.venta < x.costo:
				casos["bajo_costo"].append({**base, "monto": x.costo - x.venta,
					"texto": f"costó {_cop(x.costo / q)} y se vendió a {_cop(x.venta / q)}: se pierden {_cop(x.costo - x.venta)}"})
			if flt(x.lista_monto) > 0 and x.venta < flt(x.lista_monto) * (1 - r.tol_lista / 100):
				casos["bajo_lista"].append({**base, "monto": flt(x.lista_monto) - x.venta, "ref": flt(x.lista_monto) / q,
					"texto": f"la lista dice {_cop(flt(x.lista_monto) / q)} y se vendió a {_cop(x.venta / q)} ({_pct(x.venta, x.lista_monto)})"})
			if flt(x.descuento_lista) > r.descuento:
				casos["descuento"].append({**base, "monto": flt(x.lista_monto) - x.venta,
					"texto": f"descuento de {flt(x.descuento_lista):.1f}% sobre la lista; lo permitido es {r.descuento:.0f}%"})
		if venta > 0 and costo > 0 and 100 * (venta - costo) / venta < r.margen:
			for x in ls:
				q = flt(x.qty) or 1
				piso = r.pisos.get(x.lista, r.margen_min)
				minimo = x.costo * (1 + piso / 100)
				if x.venta < minimo or (x.venta - x.costo) / (x.venta or 1) * 100 < r.margen:
					casos["margen_factura"].append({"item": x.item, "nombre": x.item_nombre, "marca": x.marca, "qty": flt(x.qty),
						"costo": x.costo / q, "precio": x.venta / q, "lista": x.lista, "monto": max(minimo - x.venta, 0),
						"texto": f"se vendió a {_cop(x.venta / q)}, o sea que la empresa gana {100 * (x.venta - x.costo) / (x.venta or 1):.1f}%"})
		for motivo, cs in casos.items():
			n += _guardar(cfg, f"{fac}|{motivo}", motivo, doc, cs, sum(c["monto"] for c in cs), f0.cliente, f0.cliente_nombre, f0.vendedor)
	return n


def detectar(dias=30):
	cfg = D.config()
	r = _reglas()
	desde = add_days(nowdate(), -cint(dias))
	return _detectar_compras(cfg, r, desde) + _detectar_ventas(cfg, r, desde)


def detectar_programado():
	"""scheduler_events: cada 15 minutos revisa los últimos 3 días."""
	try:
		detectar(3)
		frappe.db.commit()
	except Exception:
		frappe.log_error(title="Executive 360: Centro de Excepciones")


def _cop(v):
	return "$ " + f"{flt(v):,.0f}".replace(",", ".")


def _pct(a, b):
	return f"{'+' if flt(a) >= flt(b) else ''}{100 * (flt(a) - flt(b)) / flt(b):.1f}%".replace(".", ",") if flt(b) else ""


# ---------------------------------------------------------------- consulta
@frappe.whitelist()
def get_excepciones(estado="Sin aprobar", area=None, motivo=None, desde=None, hasta=None, buscar=None, pagina=1, actualizar=0):
	_check_ver()
	if cint(actualizar):
		detectar(30)
		frappe.db.commit()
	cfg = D.config()
	r = _reglas()
	solo_compras = not P.puede("tablero-gerencial") and not P.es_gerente_ventas()
	cond = ["company = %(c)s"]
	p = {"c": cfg.company}
	if desde:
		cond.append("date(fecha_documento) between %(d)s and %(h)s")
		p.update(d=desde, h=hasta or nowdate())
	if area or solo_compras:
		cond.append("area = %(a)s")
		p["a"] = "Compras" if solo_compras else area
	if motivo:
		cond.append("motivo = %(m)s")
		p["m"] = motivo
	if buscar:
		cond.append("(reference_name like %(q)s or tercero_nombre like %(q)s or vendedor like %(q)s or usuario like %(q)s or lineas_json like %(q)s)")
		p["q"] = f"%{buscar}%"
	base = " and ".join(cond)
	todos = frappe.db.sql(f"select name, estado, area, motivo, monto, lineas_json, explicacion from `tab{DT}` where {base}", p, as_dict=True)
	cuenta = defaultdict(int)
	for x in todos:
		cuenta[x.estado] += 1
	sel = [x for x in todos if estado in (None, "", "Todas") or x.estado == estado]
	sin = [x for x in todos if x.estado == "Sin aprobar"]
	kpis = {
		"sin_aprobar": len(sin), "por_motivo": {k: len([x for x in sin if x.motivo == k]) for k in MOTIVOS if any(x.motivo == k for x in sin)},
		"plata": sum(flt(x.monto) for x in sin if x.motivo != "primera_vez"),
		"primera_vez": sum(flt(x.monto) for x in sin if x.motivo == "primera_vez"), "n_primera": len([x for x in sin if x.motivo == "primera_vez"]),
		"ventas": len([x for x in sin if x.area == "Ventas"]), "compras": len([x for x in sin if x.area == "Compras"]),
		"sobrecosto": sum(flt(x.monto) for x in sin if x.area == "Compras" and x.motivo != "primera_vez"),
		"sin_explicar": len([x for x in sel if not x.explicacion]),
		"sin_lista": _compras_sin_lista(cfg, desde or add_days(nowdate(), -30), hasta or nowdate()),
	}
	nombres = [x.name for x in sorted(sel, key=lambda x: x.name)]
	docs = frappe.get_all(DT, filters={"name": ("in", nombres or ["-"])}, fields=["*"], order_by="fecha_documento desc")
	por_pag = 15
	pagina = max(cint(pagina), 1)
	tot_pag = max((len(docs) + por_pag - 1) // por_pag, 1)
	docs = docs[(pagina - 1) * por_pag: pagina * por_pag]
	veces = _veces_tercero(cfg)
	casos = []
	for d in docs:
		lineas = json.loads(d.lineas_json or "[]")
		_enriquecer(cfg, r, lineas)
		emo, titulo, area_, desc, etiqueta = MOTIVOS[d.motivo]
		casos.append({
			"name": d.name, "motivo": d.motivo, "emoji": emo, "titulo": titulo.format(m=f"{r.margen:g}"), "descripcion": desc.format(m=f"{r.margen:g}"),
			"etiqueta": etiqueta, "area": d.area, "estado": d.estado, "monto": flt(d.monto), "doctype": d.reference_doctype, "doc": d.reference_name,
			"tercero": d.tercero_nombre, "vendedor": d.vendedor, "usuario": frappe.utils.get_fullname(d.usuario) if d.usuario else "",
			"fecha": str(d.fecha_documento)[:16], "veces": veces.get((d.area, d.tercero), 1), "lineas": lineas,
			"explicacion": d.explicacion, "conversacion": json.loads(d.conversacion or "[]"),
			"aprobado_por": frappe.utils.get_fullname(d.aprobado_por) if d.aprobado_por else "", "nota": d.nota_aprobacion,
			"puede_aprobar": puede_aprobar(d.area),
		})
	return {"casos": casos, "cuenta": {"Sin aprobar": cuenta["Sin aprobar"], "Devuelta": cuenta["Devuelta"], "Aprobada": cuenta["Aprobada"], "Todas": len(todos)},
			"kpis": kpis, "pagina": pagina, "paginas": tot_pag, "total": len(sel), "puede_explicar": puede_explicar(),
			"motivos": [{"key": k, "emoji": v[0], "titulo": v[1].format(m=f"{r.margen:g}")} for k, v in MOTIVOS.items()],
			"reglas": {"tol": r.tol, "dias": r.dias, "margen": r.margen, "pisos": r.pisos, "listas": r.listas, "excluir": sorted(r.excluir)},
			"solo_compras": solo_compras}


def _veces_tercero(cfg):
	return {(a, t): n for a, t, n in frappe.db.sql(
		f"select area, tercero, count(distinct reference_name) from `tab{DT}` where company = %s group by area, tercero", cfg.company)}


def _enriquecer(cfg, r, lineas):
	"""Para cada producto: movimiento del año, existencias, lista acordada y cuánto se gana en cada lista de precios."""
	items = list({l["item"] for l in lineas})
	if not items:
		return
	anio = f"{getdate(nowdate()).year}-01-01"
	compras = {i: (n, q) for i, n, q in frappe.db.sql(
		"""select pii.item_code, count(distinct pi.name), sum(pii.stock_qty) from `tabPurchase Invoice Item` pii
		join `tabPurchase Invoice` pi on pi.name = pii.parent where pi.docstatus = 1 and pi.is_return = 0 and pi.company = %s
		and pi.posting_date >= %s and pii.item_code in %s group by pii.item_code""", (cfg.company, anio, items))}
	ventas = dict(frappe.db.sql(
		"""select sii.item_code, sum(sii.stock_qty) from `tabSales Invoice Item` sii join `tabSales Invoice` si on si.name = sii.parent
		where si.docstatus = 1 and si.company = %s and si.posting_date >= %s and sii.item_code in %s group by sii.item_code""", (cfg.company, anio, items)))
	stock = dict(frappe.db.sql("""select b.item_code, sum(b.actual_qty) from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse
		where w.company = %s and b.item_code in %s group by b.item_code""", (cfg.company, items)))
	acordada = {i: v for i, v in frappe.db.sql(
		"""select item_code, max(ifnull(valid_from, date(modified))) from `tabItem Price` where buying = 1 and item_code in %s group by item_code""", (items,))}
	precios = defaultdict(dict)
	if r.listas:
		for i, lst, v in frappe.db.sql("select item_code, price_list, price_list_rate from `tabItem Price` where item_code in %s and price_list in %s",
									  (items, r.listas)):
			precios[i][lst] = flt(v)
	for l in lineas:
		i = l["item"]
		c = compras.get(i, (0, 0))
		l["anio"] = {"compras": cint(c[0]), "und_compradas": flt(c[1]), "vendidas": flt(ventas.get(i)), "quedan": flt(stock.get(i)),
					 "acordada": str(acordada[i])[:7] if acordada.get(i) else None}
		costo = flt(l.get("costo"))
		gana, subir = [], []
		for lst in r.listas:
			p = precios[i].get(lst)
			piso = r.pisos.get(lst, r.margen_min)
			minimo_venta = 100 * piso / (100 + piso) if piso else 0
			m = round(100 * (p - costo) / p, 1) if p and costo else None
			gana.append({"lista": lst, "precio": p, "margen": m, "minimo": round(minimo_venta, 2),
						 "estado": None if m is None else "bad" if m < 0 or m < minimo_venta / 2 else "warn" if m < minimo_venta else "ok"})
			if p and costo and m is not None and m < minimo_venta:
				subir.append({"lista": lst, "precio": round(costo * (1 + piso / 100))})
		l["gana"], l["subir"] = gana, subir


def _compras_sin_lista(cfg, desde, hasta):
	rows = frappe.db.sql(
		"""select pi.supplier_name, pii.item_code, pii.base_net_amount as valor,
			exists(select 1 from `tabItem Price` ip where ip.item_code = pii.item_code and ip.buying = 1) as con_lista
		from `tabPurchase Invoice Item` pii join `tabPurchase Invoice` pi on pi.name = pii.parent
		where pi.docstatus = 1 and pi.is_return = 0 and pi.company = %s and pi.posting_date between %s and %s""",
		(cfg.company, desde, hasta), as_dict=True)
	total = sum(flt(x.valor) for x in rows)
	sin = [x for x in rows if not x.con_lista]
	por_prov = defaultdict(float)
	for x in sin:
		por_prov[x.supplier_name] += flt(x.valor)
	return {"pct": round(100 * sum(flt(x.valor) for x in sin) / total, 1) if total else None, "valor": sum(flt(x.valor) for x in sin),
			"refs": len({x.item_code for x in sin}), "proveedores": len(por_prov),
			"top": [{"proveedor": k, "valor": v} for k, v in sorted(por_prov.items(), key=lambda kv: -kv[1])[:3]]}


# ---------------------------------------------------------------- acciones
def _nota(doc, tipo, texto):
	conv = json.loads(doc.conversacion or "[]")
	conv.append({"tipo": tipo, "texto": texto, "quien": frappe.utils.get_fullname(frappe.session.user), "cuando": str(now_datetime())[:16]})
	doc.conversacion = json.dumps(conv, ensure_ascii=False)


@frappe.whitelist()
def explicar(name, texto):
	_check_ver()
	if not puede_explicar():
		frappe.throw("No tienes permiso para explicar casos.", frappe.PermissionError)
	texto = (texto or "").strip()
	if not texto:
		frappe.throw("Escribe la explicación.")
	doc = frappe.get_doc(DT, name)
	doc.explicacion = texto
	_nota(doc, "Explicación", texto)
	if doc.estado == "Devuelta":
		doc.estado = "Sin aprobar"  # Compras respondió: vuelve a la lista
	doc.save(ignore_permissions=True)
	return doc.estado


@frappe.whitelist()
def decidir(names, accion, texto=None):
	_check_ver()
	names = frappe.parse_json(names) if isinstance(names, str) and names.startswith("[") else [names]
	texto = (texto or "").strip()
	if accion == "devolver" and not texto:
		frappe.throw("Escribe qué información necesitas de Compras.")
	hechos = 0
	for n in names:
		doc = frappe.get_doc(DT, n)
		if not puede_aprobar(doc.area):
			continue
		if accion == "aprobar":
			doc.estado, doc.aprobado_por, doc.fecha_aprobacion, doc.nota_aprobacion = "Aprobada", frappe.session.user, now_datetime(), texto
			_nota(doc, "Aprobación", texto or "Aprobado")
			try:  # la nota queda escrita en el documento
				frappe.get_doc(doc.reference_doctype, doc.reference_name).add_comment(
					"Comment", f"✓ Centro de Excepciones · {MOTIVOS[doc.motivo][1].format(m='')} · aprobado por "
							   f"{frappe.utils.get_fullname(frappe.session.user)}{': ' + texto if texto else ''}")
			except Exception:
				pass
		elif accion == "devolver":
			doc.estado = "Devuelta"
			_nota(doc, "Devolución", texto)
		else:
			frappe.throw("Acción no válida.")
		doc.save(ignore_permissions=True)
		hechos += 1
	return hechos
