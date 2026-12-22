// Executive 360 · Centro de Excepciones (la clase vive en public/js/e360_excepciones.js).
frappe.pages["e360-excepciones"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Excepciones", single_column: true });
	wrapper.tablero = new E360Excepciones(page);
};
frappe.pages["e360-excepciones"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};
