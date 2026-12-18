import frappe
from frappe.model.document import Document
from frappe.utils import get_first_day, getdate


class MetaTablero(Document):
	def validate(self):
		self.mes = get_first_day(self.mes)
		self.titulo = f"{getdate(self.mes).strftime('%Y-%m')} · {self.segmento or 'Empresa'}"
		dup = frappe.db.exists("Meta Tablero", {"mes": self.mes, "segmento": self.segmento or ("is", "not set"), "name": ("!=", self.name)})
		if dup:
			frappe.throw(f"Ya existe una meta para {self.titulo}: {dup}")
