// Executive 360 — portada: muestra solo los tableros que el usuario puede ver.
frappe.pages["executive-360"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360", single_column: true });
	page.main.addClass("tg-main");
	const $r = $('<div class="tg-root"></div>').appendTo(page.main);
	frappe.call("luzoft_tablero.permisos.tableros_permitidos").then((r) => {
		const ok = new Set(r.message || []);
		const lista = E360_TABLEROS.filter((t) => ok.has(t.page) && !t.pronto);
		if (lista.length === 1) return frappe.set_route(lista[0].page);
		const nombre = (frappe.session.user_fullname || "").split(" ")[0];
		$r.html(`<div class="tg-head"><div><div class="tg-hello">Executive 360</div>
			<div class="tg-sub">Hola ${frappe.utils.escape_html(nombre)} · escoge un tablero</div></div></div>
			${lista.length ? `<div class="e360-hub">${lista.map((t) => `<a class="e360-hub-card" href="/app/${t.page}" style="--c:${t.color}">
				<div class="i">${frappe.utils.icon(t.icon, "md")}</div><b>${t.titulo}</b><span>${t.desc}</span></a>`).join("")}</div>`
			: `<div class="tg-card tg-empty">Tu usuario todavía no tiene acceso a ningún tablero. Pídele al administrador que te asigne el rol del área.</div>`}`);
	});
};
