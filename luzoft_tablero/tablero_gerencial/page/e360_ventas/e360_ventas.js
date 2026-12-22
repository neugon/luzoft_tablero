// Executive 360 · Ventas — "Mi tablero" del vendedor (la clase vive en public/js/e360_ventas.js).
frappe.pages["e360-ventas"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Ventas", single_column: true });
	wrapper.tablero = new E360Ventas(page);
};
frappe.pages["e360-ventas"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};
