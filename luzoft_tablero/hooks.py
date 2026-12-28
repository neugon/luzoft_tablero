app_name = "luzoft_tablero"
app_title = "Executive 360"
app_publisher = "Luzoft"
app_description = "Executive 360: tableros por área (Gerencia, Ventas, Bodega, Logística, Compras) con detalle por clic"
app_email = "victor@xcalala.com"
app_license = "mit"
required_apps = ["erpnext"]

from luzoft_tablero import __version__ as _v

# ?v= obliga al navegador a bajar los archivos nuevos en cada versión (si no, sigue usando su copia vieja)
app_include_js = [f"/assets/luzoft_tablero/js/{f}?v={_v}" for f in ("tema.js", "e360.js", "e360_shell.js", "e360_aut.js", "e360_logistica.js", "e360_ventas.js", "e360_sucursales.js", "e360_capital.js", "e360_flujo.js", "e360_excepciones.js", "e360_compras.js", "e360_menu.js")]
app_include_css = [f"/assets/luzoft_tablero/css/e360.css?v={_v}"]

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

# Centro de Excepciones: detecta compras y ventas fuera de lo normal cada 15 minutos
scheduler_events = {"cron": {"*/15 * * * *": ["luzoft_tablero.api_excepciones.detectar_programado"]}}
