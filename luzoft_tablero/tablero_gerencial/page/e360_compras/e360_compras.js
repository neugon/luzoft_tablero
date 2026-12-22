// Executive 360 · Compras — Centro de Compras: qué pedir hoy, a quién y cuánto.
frappe.pages["e360-compras"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Compras", single_column: true });
	wrapper.tablero = new E360Compras(page);
};
frappe.pages["e360-compras"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};

