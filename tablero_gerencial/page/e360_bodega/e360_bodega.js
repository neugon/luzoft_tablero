// Executive 360 · Bodega — shell con el menú del perfil (como NexControl): el Dashboard Logística y las
// opciones de Comercial, Compras, Inventario y Herramientas que usa la bodega. Menú en public/js/e360_menu.js.
frappe.pages["e360-bodega"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Bodega", single_column: true });
	const principal = {
		grupo: "principal", titulo: "Principal", icon: "layout-dashboard", color: "#3b82f6",
		items: [{ key: "dashboard", titulo: "Dashboard Bodega", icon: "truck", crear: (pg) => new E360Logistica(pg, "e360-bodega") }],
	};
	wrapper.shell = new E360Shell(page, wrapper, {
		ruta: "e360-bodega", titulo: "Executive 360 · Bodega", tab_dashboard: "Dashboard Bodega", menu: e360_menu_perfil("logistica", principal),
	});
};
frappe.pages["e360-bodega"].on_page_show = function (wrapper) {
	if (wrapper.shell) wrapper.shell.mostrar(frappe.get_route()[1] || "dashboard", true);
};
