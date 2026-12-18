app_name = "luzoft_tablero"
app_title = "Executive 360"
app_publisher = "Luzoft"
app_description = "Executive 360: tableros por área (Gerencia, Ventas, Bodega, Logística, Compras) con detalle por clic"
app_email = "victor@xcalala.com"
app_license = "mit"
required_apps = ["erpnext"]

app_include_js = ["/assets/luzoft_tablero/js/tema.js", "/assets/luzoft_tablero/js/e360.js", "/assets/luzoft_tablero/js/e360_aut.js"]
app_include_css = ["/assets/luzoft_tablero/css/e360.css"]

boot_session = "luzoft_tablero.boot.boot_session"

after_install = "luzoft_tablero.install.after_install"
after_migrate = "luzoft_tablero.install.after_install"

add_to_apps_screen = [
    {
        "name": "luzoft_tablero",
        "logo": "/assets/luzoft_tablero/logo.svg",
        "title": "Executive 360",
        "route": "/app/executive-360",
    }
]

# Aprobaciones de Gerencia: margen, venta bajo costo y precio cotizado (se activa en Configuracion Tablero)
doc_events = {
	dt: {"before_submit": "luzoft_tablero.aprobaciones.validar_envio"}
	for dt in ("Quotation", "Sales Order", "Sales Invoice")
}
