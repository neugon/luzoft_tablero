// Executive 360 · Logística — despachos, traslados, recepciones, bodegas y rendimiento, en tiempo real.
frappe.pages["e360-logistica"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Logística", single_column: true });
	wrapper.tablero = new E360Logistica(page, "e360-logistica");
};
frappe.pages["e360-logistica"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};
