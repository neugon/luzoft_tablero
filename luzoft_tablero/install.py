import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields


def after_install():
	if not frappe.db.exists("Role", "Tablero Gerencial"):
		frappe.get_doc({"doctype": "Role", "role_name": "Tablero Gerencial", "desk_access": 1}).insert(ignore_permissions=True)
	create_custom_fields(
		{
			"Sales Person": [
				{
					"fieldname": "tablero_segmento",
					"label": "Segmento (tablero)",
					"fieldtype": "Link",
					"options": "Segmento Comercial",
					"insert_after": "parent_sales_person",
					"description": "Segmento comercial con el que se agrupan sus ventas en el Tablero Gerencial.",
				}
			]
		},
		update=True,
	)
	frappe.db.commit()
