import frappe
from frappe.model.document import Document
from frappe.utils import get_first_day, getdate


class MetaTablero(Document):
	def validate(self):
		self.mes = get_first_day(self.mes)
		if self.vendedor and self.segmento:
			frappe.throw("Una meta es de un vendedor o de un segmento, no de los dos.")
		quien = self.vendedor or self.segmento or "Empresa"
		self.titulo = f"{getdate(self.mes).strftime('%Y-%m')} · {quien}"
		filtros = {
			"mes": self.mes,
			"segmento": self.segmento or ("is", "not set"),
			"vendedor": self.vendedor or ("is", "not set"),
			"name": ("!=", self.name),
		}
		dup = frappe.db.exists("Meta Tablero", filtros)
		if dup:
			frappe.throw(f"Ya existe una meta para {self.titulo}: {dup}")
