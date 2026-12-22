import frappe


def boot_session(bootinfo):
	"""Manda al navegador el CSS global configurado en Configuración Tablero (si hay)."""
	css = frappe.cache.get_value("luzoft_tablero_css")
	if css is None:
		try:
			css = frappe.db.get_single_value("Configuracion Tablero", "css_global") or ""
		except Exception:
			css = ""
		frappe.cache.set_value("luzoft_tablero_css", css)
	bootinfo.luzoft_tablero_css = css
	from luzoft_tablero import __version__

	bootinfo.e360_version = __version__
	try:
		bootinfo.e360_crm_url = frappe.db.get_single_value("Configuracion Tablero", "crm_url") or ""
	except Exception:
		bootinfo.e360_crm_url = ""
