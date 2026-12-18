app_name = "luzoft_tablero"
app_title = "Tablero Gerencial"
app_publisher = "Luzoft"
app_description = "Tablero gerencial para ERPNext con detalle por clic"
app_email = "victor@xcalala.com"
app_license = "mit"
required_apps = ["erpnext"]

app_include_js = ["/assets/luzoft_tablero/js/tema.js"]

boot_session = "luzoft_tablero.boot.boot_session"

after_install = "luzoft_tablero.install.after_install"
after_migrate = "luzoft_tablero.install.after_install"

add_to_apps_screen = [
    {
        "name": "luzoft_tablero",
        "logo": "/assets/luzoft_tablero/logo.svg",
        "title": "Tablero Gerencial",
        "route": "/app/tablero-gerencial",
    }
]
