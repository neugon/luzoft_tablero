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
			],
			"Delivery Note": [
				{
					"fieldname": "e360_rotulo_impreso",
					"label": "Rótulo impreso (Executive 360)",
					"fieldtype": "Datetime",
					"insert_after": "lr_date",
					"read_only": 1,
					"allow_on_submit": 1,
					"no_copy": 1,
					"description": "Cuándo se imprimió el rótulo desde el tablero de Logística. Vacío = el rótulo sigue en la cola.",
				},
			],
		},
		update=True,
	)
	cfg = frappe.get_single("Configuracion Tablero")
	if not cfg.get("roles_gerentes_ventas"):
		cfg.db_set("roles_gerentes_ventas", "Sales Manager")
	# valores iniciales de los campos nuevos (un Single no toma los "default" de campos agregados después)
	iniciales = {"compras_meses_cobertura": 1.5, "compras_lead_time": 10, "aut_cotizacion": 1, "aut_orden": 1, "aut_factura": 1,
				 "aut_margen_min": 5, "aut_tolerancia_lista": 2, "aut_vigencia": 15,
				 "exc_tolerancia_compra": 3, "exc_dias_historia": 180, "exc_margen_factura": 10, "exc_tolerancia_lista": 2}
	for campo, valor in iniciales.items():
		if not frappe.db.sql("select 1 from `tabSingles` where doctype = 'Configuracion Tablero' and field = %s and ifnull(value, '') != ''", campo):
			frappe.db.set_single_value("Configuracion Tablero", campo, valor)
	frappe.db.commit()
