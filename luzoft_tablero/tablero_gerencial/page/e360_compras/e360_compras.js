// Executive 360 · Compras — shell con el menú del perfil (como el "Analista de Compras" de NexControl).
// Entra al Centro de Compras; en Principal también tiene el Dashboard Logística, el Flujo de Caja (solo si
// además puede ver el Tablero Gerencial) y el Centro de Excepciones. Menú en public/js/e360_menu.js.
frappe.pages["e360-compras"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Compras", single_column: true });
	const principal = {
		grupo: "principal", titulo: "Principal", icon: "layout-dashboard", color: "#3b82f6",
		items: [
			{ key: "dashboard", titulo: "Centro de Compras", icon: "shopping-bag", crear: (pg) => new E360Compras(pg) },
			{ key: "logistica", titulo: "Dashboard Logística", icon: "truck", crear: (pg) => new E360Logistica(pg, "e360-compras/logistica") },
			{ key: "flujo", titulo: "Flujo de Caja", icon: "chart-line", crear: (pg) => new E360Flujo(pg), pagina: "tablero-gerencial" },
			{ key: "excepciones", titulo: "Centro de Excepciones", icon: "shield-alert", crear: (pg) => new E360Excepciones(pg), pagina: "e360-excepciones" },
		],
	};
	wrapper.shell = new E360Shell(page, wrapper, {
		ruta: "e360-compras", titulo: "Executive 360 · Compras", tab_dashboard: "Centro de Compras", menu: e360_menu_perfil("compras", principal),
	});
};
frappe.pages["e360-compras"].on_page_show = function (wrapper) {
	if (wrapper.shell) wrapper.shell.mostrar(frappe.get_route()[1] || "dashboard", true);
};
