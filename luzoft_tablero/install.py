import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

from luzoft_tablero.permisos import ROLES_E360


def after_install():
	for r in ROLES_E360:
		if not frappe.db.exists("Role", r):
			frappe.get_doc({"doctype": "Role", "role_name": r, "desk_access": 1}).insert(ignore_permissions=True)
	create_custom_fields(
		{
			"Sales Person": [
				{
					"fieldname": "tablero_segmento",
					"label": "Segmento (tablero)",
					"fieldtype": "Link",
					"options": "Segmento Comercial",
					"insert_after": "parent_sales_person",
					"description": "Segmento comercial con el que se agrupan sus ventas en Executive 360.",
				},
				{
					"fieldname": "tablero_usuario",
					"label": "Usuario (Executive 360)",
					"fieldtype": "Link",
					"options": "User",
					"insert_after": "tablero_segmento",
					"description": "Usuario que ve este vendedor como 'Mi tablero' en Executive 360 · Ventas. Si está vacío se usa el usuario del empleado.",
				},
			]
		},
		update=True,
	)
	cfg = frappe.get_single("Configuracion Tablero")
	if not cfg.get("roles_gerentes_ventas"):
		cfg.db_set("roles_gerentes_ventas", "Sales Manager")
	frappe.db.commit()
