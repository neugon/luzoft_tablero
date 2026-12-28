"""Quién puede ver cada tablero de Executive 360.

El acceso de cada tablero es el de su Página (roles de la página + "Permisos de rol para
página y reporte" que cada cuenta configure). System Manager ve todo siempre.
"""

import frappe

TABLEROS = [
	("tablero-gerencial", "Gerencia"),
	("e360-ventas", "Ventas"),
	("e360-bodega", "Bodega"),
	("e360-logistica", "Logística"),
	("e360-compras", "Compras"),
	("e360-excepciones", "Excepciones"),
]

ROLES_E360 = ["Tablero Gerencial", "E360 Gerencia", "E360 Ventas", "E360 Bodega", "E360 Logística", "E360 Compras"]


def es_admin(user=None):
	return "System Manager" in frappe.get_roles(user or frappe.session.user)


def puede(page, user=None):
	user = user or frappe.session.user
	if es_admin(user):
		return True
	if not frappe.db.exists("Page", page):
		return False
	doc = frappe.get_cached_doc("Page", page)
	try:
		return bool(doc.is_permitted())
	except Exception:
		roles = set(frappe.get_roles(user))
		return bool(roles & {r.role for r in doc.roles})


def check(*pages):
	"""Pasa si el usuario puede ver al menos una de las páginas."""
	if not any(puede(p) for p in pages):
		frappe.throw("No tienes permiso para ver este tablero.", frappe.PermissionError)


@frappe.whitelist()
def tableros_permitidos():
	return [p for p, _ in TABLEROS if puede(p)]


def roles_lista(texto):
	return {r.strip() for r in (texto or "").replace(",", "\n").split("\n") if r.strip()}


def es_gerente_ventas(user=None):
	"""Ve los datos de todos los vendedores en el tablero de Ventas."""
	user = user or frappe.session.user
	if puede("tablero-gerencial", user):
		return True  # Gerencia ve a todo el equipo en "Dashboard x Vendedor"
	roles = set(frappe.get_roles(user))
	cfg = frappe.get_cached_doc("Configuracion Tablero")
	permitidos = roles_lista(cfg.get("roles_gerentes_ventas")) or {"Sales Manager"}
	return "System Manager" in roles or bool(roles & permitidos)
