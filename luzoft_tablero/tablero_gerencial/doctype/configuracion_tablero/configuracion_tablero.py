import frappe
from frappe.model.document import Document


class ConfiguracionTablero(Document):
	def on_update(self):
		frappe.cache.delete_value("luzoft_tablero_css")
