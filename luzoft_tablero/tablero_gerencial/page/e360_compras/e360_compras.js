// Executive 360 · compras — en construcción.
frappe.pages["e360-compras"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360", single_column: true });
	page.main.addClass("tg-main");
	$('<div class="tg-root"><div class="tg-card tg-empty">Este tablero está en construcción.</div></div>').appendTo(page.main);
};
