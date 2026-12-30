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
	try:
		from luzoft_tablero import permisos

		# el menú del shell oculta las opciones de tableros que el usuario no puede abrir (p. ej. Centro de Compras)
		bootinfo.e360_tableros = permisos.tableros_permitidos()
	except Exception:
		bootinfo.e360_tableros = None
	try:
		from luzoft_tablero.tablero_gerencial import datos as D

		# cómo se muestran venta y utilidad: Total/Total neto (impuestos) o costo de inventario
		bootinfo.e360_utilidad_totales = 1 if D.utilidad_por_totales() else 0
	except Exception:
		bootinfo.e360_utilidad_totales = 1
