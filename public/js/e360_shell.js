// Executive 360 · Shell compartido: barra lateral con grupos (como NexControl), menú flotante y pestañas.
// Lo usan el Tablero Gerencial (menú completo) y los perfiles Logística y Bodega (su propio menú).
//
//   new E360Shell(page, wrapper, {
//     ruta: "e360-logistica",          // página dueña; cada opción vive en /app/<ruta>/<key>
//     titulo: "Executive 360 · Logística",
//     tab_dashboard: "Dashboard Logística",
//     menu: [ { grupo, titulo, icon, color, items: [...] }, ... ],
//   })
//
// Cada opción del menú es una de cuatro cosas:
//   crear:   tablero propio que se abre como pestaña dentro del shell
//   url:     pantalla nativa de ERPNext (sale del shell; "Atrás" regresa)
//   pronto:  todavía no está construida; muestra qué va a hacer
//   seccion: no es opción, es un subtítulo dentro del grupo (por ejemplo "Reportes")
//   alias:   abre otra opción del mismo shell (por ejemplo "dashboard"), sin abrir una pestaña repetida
// Filtros: dt = doctype (se oculta si el usuario no lo puede leer); pagina = página de Executive 360
// (se oculta si el usuario no tiene permiso de esa página, por ejemplo el Centro de Compras).

window.e360_val = (v) => (typeof v === "function" ? v() : v);

window.e360_puede_ver = (it) => {
	if (it.seccion) return true;
	if (it.dt && !frappe.model.can_read(it.dt)) return false;
	const permitidas = frappe.boot.e360_tableros;
	if (it.pagina && Array.isArray(permitidas) && !permitidas.includes(it.pagina)) return false;
	return true;
};

// Quita lo que el usuario no puede ver, los subtítulos que se quedan sin opciones y los grupos vacíos.
window.e360_filtrar_menu = (menu) => menu
	.map((g) => {
		const items = g.items.filter(e360_puede_ver).filter((it, i, arr) => !it.seccion || (arr[i + 1] && !arr[i + 1].seccion));
		return { ...g, items };
	})
	.filter((g) => g.items.some((it) => !it.seccion));

window.E360Shell = class E360Shell {
	constructor(page, wrapper, opts = {}) {
		this.page = page;
		this.wrapper = wrapper;
		this.opts = { ruta: "tablero-gerencial", titulo: "Tablero Gerencial", tab_dashboard: "Dashboard Gerencial", menu: [], ...opts };
		this.menu = e360_filtrar_menu(this.opts.menu);
		this.vistas = {};
		this.abiertas = ["dashboard"];
		this.items = {};
		this.menu.forEach((g) => g.items.forEach((it) => { if (!it.seccion) this.items[it.key] = { ...it, grupo: g }; }));
		page.main.addClass("e360-shell-main");
		this.$s = $(`<div class="e360-shell"><nav class="e360-rail"></nav><div class="e360-fly" style="display:none"></div>
			<div class="e360-body"><div class="e360-tabsbar"></div><div class="e360-views"></div></div></div>`).appendTo(page.main);
		this.$rail = this.$s.find(".e360-rail");
		this.$fly = this.$s.find(".e360-fly");
		this.pintar_rail();
		this.$rail.on("click", "[data-grupo]", (e) => this.abrir_fly($(e.currentTarget).data("grupo"), e.currentTarget));
		this.$fly.on("click", "[data-ir]", (e) => { this.$fly.hide(); this.ir($(e.currentTarget).data("ir")); });
		this.$fly.on("click", "a[data-url]", (e) => {
			const it = this.items[$(e.currentTarget).data("url")];
			if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
			e.preventDefault();
			this.$fly.hide();
			e360_abrir(e360_val(it.url));
		});
		this.$s.on("click", ".e360-tabsbar [data-tab]", (e) => this.ir($(e.currentTarget).data("tab")));
		this.$s.on("click", ".e360-tabsbar [data-cerrar]", (e) => { e.stopPropagation(); this.cerrar($(e.currentTarget).data("cerrar")); });
		$(document).on(`click.e360fly-${this.opts.ruta}`, (e) => { if (!$(e.target).closest(".e360-fly, .e360-rail").length) this.$fly.hide(); });
		this.mostrar(frappe.get_route()[1] || "dashboard");
	}
	pintar_rail() {
		this.$rail.html(this.menu.map((g) => `<button class="e360-rail-btn" data-grupo="${g.grupo}" title="${g.titulo}" style="--c:${g.color}">${frappe.utils.icon(g.icon, "md")}</button>`).join(""));
	}
	abrir_fly(grupo, el) {
		const g = this.menu.find((x) => x.grupo === grupo);
		if (this.$fly.is(":visible") && this.$fly.data("g") === grupo) return this.$fly.hide();
		const fila = (it) => it.seccion
			? `<div class="e360-fly-sec">${frappe.utils.escape_html(it.seccion)}</div>`
			: it.url
				? `<a data-url="${it.key}" href="${e360_href(e360_val(it.url))}" ${typeof e360_val(it.url) === "string" ? 'target="_blank" rel="noopener"' : ""} title="Abre la pantalla de ERPNext">${frappe.utils.icon(it.icon, "sm")}<span>${it.titulo}</span><small class="ext">↗</small></a>`
				: `<button data-ir="${it.key}" class="${this.actual === (it.alias || it.key) ? "on" : ""} ${it.pronto ? "pronto" : ""}">${frappe.utils.icon(it.icon, "sm")}<span>${it.titulo}</span>${it.pronto ? "<small>pronto</small>" : ""}</button>`;
		this.$fly.data("g", grupo).html(`<div class="e360-fly-h"><span style="--c:${g.color}">${frappe.utils.icon(g.icon, "sm")}</span>${g.titulo.toUpperCase()}</div>
			<div class="e360-fly-list">${g.items.map(fila).join("")}</div>`).css({ top: 0 }).show();
		// Que el menú quepa en la pantalla: se alinea con el botón, pero sube si se sale por abajo.
		const alto = this.$fly.outerHeight(), btn = $(el).position().top, vis = window.innerHeight - this.$s[0].getBoundingClientRect().top - 16;
		this.$fly.css({ top: Math.max(Math.min(btn - 8, vis - alto), 0) });
	}
	ir(key) {
		// alias: una opción del menú que es el mismo tablero de "dashboard" (p. ej. Centro de Compras en el perfil Compras)
		if (this.items[key] && this.items[key].alias) key = this.items[key].alias;
		frappe.set_route(...(key === "dashboard" ? [this.opts.ruta] : [this.opts.ruta, key]));
	}
	mostrar(key, desde_show) {
		if (this.items[key] && this.items[key].alias) key = this.items[key].alias;
		if (!this.items[key] || this.items[key].url) key = "dashboard";
		this.actual = key;
		if (!this.abiertas.includes(key)) this.abiertas.push(key);
		this.$s.find(".e360-views > div").hide();
		let v = this.vistas[key];
		if (!v) {
			const $v = $(`<div class="e360-view" data-v="${key}"></div>`).appendTo(this.$s.find(".e360-views"));
			const it = this.items[key];
			if (it.pronto) {
				$v.html(`<div class="tg-root"><div class="tg-card e360-pronto" style="--c:${it.grupo.color}">
					<span class="e360-pronto-ic">${frappe.utils.icon(it.icon, "lg")}</span>
					<div><small>${frappe.utils.escape_html(it.grupo.titulo)} · en construcción</small><h3>${frappe.utils.escape_html(it.titulo)}</h3>
					<p>${frappe.utils.escape_html(typeof it.pronto === "string" ? it.pronto : "")}</p>
					<p class="tg-muted">Esta vista está en la hoja de ruta de Executive 360. Mientras tanto, la información está en ERPNext.</p></div></div></div>`);
				v = this.vistas[key] = { $v };
			} else {
				try {
					v = this.vistas[key] = { $v, tablero: it.crear({ main: $v, set_title() {} }, this.wrapper) };
				} catch (e) {
					console.error("Executive 360:", key, e);
					$v.html(`<div class="tg-root"><div class="tg-card tg-empty"><h3>${it.titulo}</h3>No se pudo abrir esta vista. Recarga la página (Ctrl + Shift + R); si sigue, avísale a Luzoft.</div></div>`);
					v = this.vistas[key] = { $v };
				}
			}
		} else if (desde_show && v.tablero && v.tablero.data) {
			v.tablero.cargar(true);
		}
		v.$v.show();
		this.page.set_title(key === "dashboard" ? this.opts.titulo : this.items[key].titulo);
		this.pintar_tabs();
		this.$rail.find("[data-grupo]").removeClass("on").filter(`[data-grupo="${this.items[key].grupo.grupo}"]`).addClass("on");
	}
	cerrar(key) {
		this.abiertas = this.abiertas.filter((k) => k !== key);
		if (this.actual === key) this.ir(this.abiertas[this.abiertas.length - 1] || "dashboard");
		else this.pintar_tabs();
	}
	pintar_tabs() {
		this.$s.find(".e360-tabsbar").html(this.abiertas.map((k) => {
			const it = this.items[k];
			return `<button data-tab="${k}" class="${k === this.actual ? "on" : ""}">${frappe.utils.icon(it.icon, "sm")}<span>${k === "dashboard" ? this.opts.tab_dashboard : it.titulo}</span>${k === "dashboard" ? "" : `<i data-cerrar="${k}">✕</i>`}</button>`;
		}).join(""));
	}
};
