// Executive 360 — base común de todos los tableros (Luzoft).
// Cada tablero extiende E360Base: define metodo(), args() y render(); las secciones son métodos s_<nombre>(data).
// Todo elemento con this.dr({...}) abre el reporte "Tablero Detalle" con esos filtros.

window.TG_PERIODOS = [
	["hoy", "Hoy"], ["ayer", "Ayer"], ["7d", "7 días"], ["mes", "Este mes"],
	["mes_ant", "Mes pasado"], ["anio", "Año"], ["custom", "Personalizado"],
];
window.TG_PALETA = ["#3b82f6", "#a855f7", "#f59e0b", "#10b981", "#ef4444", "#06b6d4", "#ec4899", "#84cc16", "#64748b", "#f97316"];

window.E360_TABLEROS = [
	{ page: "tablero-gerencial", titulo: "Gerencia", icon: "layout-dashboard", desc: "Ventas, utilidad, cartera, flujo de caja y todo el negocio", color: "#3b82f6" },
	{ page: "e360-ventas", titulo: "Ventas", icon: "receipt", desc: "Tu meta, tu ritmo, cotizaciones por cerrar y clientes", color: "#10b981" },
	{ page: "e360-bodega", titulo: "Bodega", icon: "package", desc: "Despachos, seriales, bodegas y stock crítico", color: "#f59e0b" },
	{ page: "e360-logistica", titulo: "Logística", icon: "truck", desc: "Traslados, remisiones y envíos", color: "#a855f7" },
	{ page: "e360-compras", titulo: "Compras", icon: "shopping-cart", desc: "Qué pedir hoy, a quién y cuánto", color: "#ef4444" },
	{ page: "e360-excepciones", titulo: "Excepciones", icon: "eye", desc: "Compras y ventas fuera de lo normal: explicar y aprobar", color: "#64748b" },
];

window.E360Base = class E360Base {
	constructor(page, opts = {}) {
		this.page = page;
		this.opts = opts;
		this.periodo = opts.periodo || "mes";
		this.periodos = opts.periodos || TG_PERIODOS;
		this.vistas = {};
		this.comparar = 0;
		this.$root = $('<div class="tg-root"></div>').appendTo(page.main);
		page.main.addClass("tg-main");
		this.$root.on("click", ".tg-drill", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const d = $(e.currentTarget).data("drill");
			const f = typeof d === "string" ? JSON.parse(d) : d;
			if (f.__url) return frappe.set_route(f.__url);
			this.drill(f);
		});
		// indicadores por área: cada uno abre la pantalla nativa de ERPNext con sus filtros
		this.$root.on("click", "[data-erp]", (e) => e360_ir(...JSON.parse(e.currentTarget.dataset.erp)));
		this.$root.on("click", "[data-periodo]", (e) => this.set_periodo($(e.currentTarget).data("periodo")));
		this.$root.on("click", ".tg-refresh", () => this.cargar());
		this.$root.on("click", "[data-export]", (e) => this.exportar($(e.currentTarget).data("export")));
		this.$root.on("change", ".tg-comparar", (e) => { this.comparar = e.target.checked ? 1 : 0; this.render(); });
		this.$root.on("click", "[data-toggle-vista]", (e) => {
			const [k, v] = String($(e.currentTarget).data("toggle-vista")).split(":");
			this.vistas[k] = v;
			this.render_section(k);
		});
		this.$root.on("click", "[data-pagina]", (e) => {
			const [k, p] = String($(e.currentTarget).data("pagina")).split(":");
			this.vistas["pag_" + k] = +p;
			this.render_section(k);
		});
	}

	// ------------------------------------------------------------ datos
	metodo() { return this.opts.metodo; }
	args() { const [desde, hasta] = this.rango(); return { desde, hasta }; }
	rango() {
		const t = frappe.datetime.get_today();
		const add = frappe.datetime.add_days;
		const ms = frappe.datetime.month_start();
		switch (this.periodo) {
			case "hoy": return [t, t];
			case "ayer": return [add(t, -1), add(t, -1)];
			case "7d": case "semana": return [add(t, -6), t];
			case "mes": return [ms, t];
			case "mes_ant": return [frappe.datetime.add_months(ms, -1), add(ms, -1)];
			case "anio": return [frappe.datetime.year_start(), t];
			case "custom": return this.custom || [ms, t];
		}
		return [ms, t];
	}
	set_periodo(p) {
		if (p === "custom") {
			const d = new frappe.ui.Dialog({
				title: "Periodo personalizado",
				fields: [
					{ fieldname: "desde", label: "Desde", fieldtype: "Date", reqd: 1, default: this.rango()[0] },
					{ fieldname: "hasta", label: "Hasta", fieldtype: "Date", reqd: 1, default: this.rango()[1] },
				],
				primary_action_label: "Aplicar",
				primary_action: (v) => { this.custom = [v.desde, v.hasta]; this.periodo = "custom"; d.hide(); this.cargar(); },
			});
			d.show();
			return;
		}
		this.periodo = p;
		this.cargar();
	}
	cargar(silencioso) {
		if (!silencioso) this.$root.addClass("tg-loading");
		if (!this.data) this.$root.html(`<div class="tg-skeleton">${"<div></div>".repeat(6)}</div>`);
		frappe.call({
			method: this.metodo(),
			args: this.args(),
			callback: (r) => {
				this.data = r.message;
				this.$root.removeClass("tg-loading");
				this.antes_de_render && this.antes_de_render();
				this.render();
			},
			error: () => this.$root.removeClass("tg-loading"),
		});
	}
	drill(f) {
		const [desde, hasta] = this.rango();
		frappe.route_options = Object.assign({ desde, hasta }, this.drill_base ? this.drill_base() : {}, f);
		frappe.set_route("query-report", "Tablero Detalle");
	}
	exportar(key) {
		const t = this.tablas_export && this.tablas_export[key];
		if (!t) return;
		frappe.tools.downloadify([t.cols].concat(t.rows), null, t.titulo);
	}

	// ------------------------------------------------------------ formato
	cur(v, full) {
		v = flt(v);
		const s = v < 0 ? "-" : "";
		const a = Math.abs(v);
		if (full || a < 1e6) return `${s}$ ${a.toLocaleString("es-CO", { maximumFractionDigits: 0 })}`;
		if (a < 1e9) return `${s}$ ${(a / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} M`;
		return `${s}$ ${(a / 1e9).toLocaleString("es-CO", { maximumFractionDigits: 2 })} mil M`;
	}
	num(v, d = 0) { return flt(v).toLocaleString("es-CO", { maximumFractionDigits: d }); }
	pct(v, d = 1) { return v === null || v === undefined ? "—" : `${flt(v).toLocaleString("es-CO", { maximumFractionDigits: d })}%`; }
	var(v, inverso) {
		if (v === null || v === undefined) return `<span class="tg-muted">Sin dato previo</span>`;
		const up = v >= 0;
		const bueno = inverso ? !up : up;
		return `<span class="${bueno ? "tg-up" : "tg-down"}">${up ? "↑" : "↓"} ${this.pct(Math.abs(v))}</span>`;
	}
	dr(f) { return `class="tg-drill" data-drill='${JSON.stringify(f).replace(/'/g, "&#39;")}'`; }
	// atributos de detalle para un elemento que ya tiene sus propias clases
	da(f) { return `data-drill='${JSON.stringify(f).replace(/'/g, "&#39;")}'`; }
	link(doctype, name, label) {
		return `<a href="/app/${frappe.router.slug(doctype)}/${encodeURIComponent(name)}" onclick="event.stopPropagation()">${this.esc(label || name)}</a>`;
	}
	esc(s) { return frappe.utils.escape_html(s == null ? "" : String(s)); }
	mes_corto(iso) { return ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"][+String(iso).slice(5, 7) - 1]; }
	dia_corto(iso) {
		const d = frappe.datetime.str_to_obj(iso);
		return `${["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][d.getDay()]} ${d.getDate()}`;
	}
	fecha(iso) { return iso ? frappe.datetime.str_to_user(iso) : "—"; }
	icon(n) { return frappe.utils.icon(n, "sm"); }
	iniciales(n) { return this.esc(String(n || "?").split(" ").filter(Boolean).map((x) => x[0]).slice(0, 2).join("").toUpperCase()); }
	dias_txt(d) { d = Math.round(flt(d)); return d === 0 ? "hoy" : d === 1 ? "hace 1 d" : `hace ${d} d`; }

	// ------------------------------------------------------------ gráficas SVG mínimas
	ring(p, color = "var(--tg-blue)", size) {
		const v = Math.max(0, Math.min(100, flt(p)));
		const c = 2 * Math.PI * 22;
		return `<svg class="tg-ring" ${size ? `style="width:${size}px;height:${size}px"` : ""} viewBox="0 0 56 56"><circle cx="28" cy="28" r="22" class="tg-ring-bg"/>
			<circle cx="28" cy="28" r="22" stroke="${color}" stroke-dasharray="${(c * v) / 100} ${c}" transform="rotate(-90 28 28)"/>
			<text x="28" y="32" text-anchor="middle">${Math.round(flt(p))}%</text></svg>`;
	}
	spark(vals, color = "var(--tg-blue)") {
		if (!vals.length) return "";
		const max = Math.max(...vals.map((v) => Math.abs(v)), 1);
		const w = 6, g = 3;
		return `<svg class="tg-spark" viewBox="0 0 ${vals.length * (w + g)} 40" preserveAspectRatio="none">${vals
			.map((v, i) => `<rect x="${i * (w + g)}" y="${40 - (Math.abs(v) / max) * 38}" width="${w}" height="${(Math.abs(v) / max) * 38}" rx="1.5" fill="${color}" opacity="${i === vals.length - 1 ? 1 : 0.55}"/>`)
			.join("")}</svg>`;
	}
	donut(parts) {
		const tot = parts.reduce((a, p) => a + Math.max(p.v, 0), 0) || 1;
		let a0 = -Math.PI / 2;
		const arcs = parts.map((p, i) => {
			let a1 = a0 + (Math.max(p.v, 0) / tot) * Math.PI * 2;
			if (a1 - a0 >= Math.PI * 2) a1 = a0 + Math.PI * 2 - 0.0001;
			const large = a1 - a0 > Math.PI ? 1 : 0;
			const r = 46, R = 70, cx = 75, cy = 75;
			const pt = (rad, a) => `${cx + rad * Math.cos(a)} ${cy + rad * Math.sin(a)}`;
			const d = `M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z`;
			a0 = a1;
			return `<path d="${d}" fill="${p.c || TG_PALETA[i % TG_PALETA.length]}" ${p.drill ? this.dr(p.drill) : ""}><title>${this.esc(p.l)}: ${this.pct((100 * p.v) / tot)}</title></path>`;
		});
		return `<svg class="tg-donut" viewBox="0 0 150 150">${arcs.join("")}</svg>`;
	}
	// línea acumulada (real) + ideal + proyección; series: [{x, y}] con x = día del mes
	linea_meta({ dias_mes, real, meta, proyeccion, hoy }) {
		const W = 800, H = 220, P = 28;
		const max = Math.max(meta || 0, proyeccion || 0, ...real.map((r) => r.y), 1) * 1.08;
		const X = (d) => P + ((d - 1) / Math.max(dias_mes - 1, 1)) * (W - 2 * P);
		const Y = (v) => H - P - (v / max) * (H - 2 * P);
		const path = real.map((r, i) => `${i ? "L" : "M"}${X(r.x).toFixed(1)} ${Y(r.y).toFixed(1)}`).join(" ");
		const area = real.length ? `${path} L${X(real[real.length - 1].x)} ${Y(0)} L${X(real[0].x)} ${Y(0)} Z` : "";
		const last = real[real.length - 1] || { x: hoy, y: 0 };
		const ticks = [1, 5, 10, 15, 20, 25, dias_mes].filter((v, i, a) => a.indexOf(v) === i && v <= dias_mes);
		return `<svg class="tg-linechart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
			${meta ? `<line x1="${P}" x2="${W - P}" y1="${Y(meta)}" y2="${Y(meta)}" class="meta"/><text x="${P + 4}" y="${Y(meta) - 6}" class="lbl">Meta ${this.cur(meta)}</text>
			<line x1="${X(1)}" y1="${Y(0)}" x2="${X(dias_mes)}" y2="${Y(meta)}" class="ideal"/>` : ""}
			<path d="${area}" class="area"/><path d="${path}" class="real"/>
			${proyeccion ? `<line x1="${X(last.x)}" y1="${Y(last.y)}" x2="${X(dias_mes)}" y2="${Y(proyeccion)}" class="proy"/><circle cx="${X(dias_mes)}" cy="${Y(proyeccion)}" r="4" class="proy-dot"/><text x="${W - P}" y="${Y(proyeccion) - 8}" text-anchor="end" class="lbl g">Proyección ${this.cur(proyeccion)}</text>` : ""}
			<circle cx="${X(last.x)}" cy="${Y(last.y)}" r="5" class="hoy"/><text x="${X(last.x)}" y="${Y(last.y) - 10}" text-anchor="middle" class="lbl b">Hoy ${this.cur(last.y)}</text>
			${ticks.map((t) => `<text x="${X(t)}" y="${H - 6}" text-anchor="middle" class="tick">${t}</text>`).join("")}
		</svg>`;
	}
	barras_h(filas, { valor = "valor", label = "label", color = "var(--tg-blue)", fmt, drill } = {}) {
		const max = Math.max(...filas.map((f) => Math.abs(flt(f[valor]))), 1);
		return filas.map((f) => `<div class="tg-hrow ${drill ? "tg-drill" : ""}" ${drill ? this.da(drill(f)) : ""}><div class="n">${this.esc(f[label])}</div><div class="b"><div class="solid" style="width:${(Math.abs(flt(f[valor])) / max) * 100}%;background:${f.color || color}"></div></div><div class="v">${fmt ? fmt(f[valor], f) : this.cur(f[valor])}</div></div>`).join("");
	}
	paginar(k, filas, n = 10) {
		const pag = this.vistas["pag_" + k] || 1;
		const total = Math.max(1, Math.ceil(filas.length / n));
		const p = Math.min(pag, total);
		return {
			filas: filas.slice((p - 1) * n, p * n),
			pie: filas.length > n ? `<div class="tg-pager"><span class="tg-muted">Mostrando ${(p - 1) * n + 1}–${Math.min(p * n, filas.length)} de ${filas.length}</span>
				<button class="tg-btn" ${p <= 1 ? "disabled" : ""} data-pagina="${k}:${p - 1}">Anterior</button><span>${p} / ${total}</span>
				<button class="tg-btn" ${p >= total ? "disabled" : ""} data-pagina="${k}:${p + 1}">Siguiente</button></div>` : "",
		};
	}

	// ------------------------------------------------------------ render
	encabezado(titulo, sub, extra = "") {
		return `<div class="tg-head">
			<div><div class="tg-hello">${titulo}</div><div class="tg-sub">${sub || ""}</div></div>
			<div class="tg-controls">
				<div class="tg-tabs">${this.periodos.map(([k, l]) => `<button data-periodo="${k}" class="${this.periodo === k ? "on" : ""}">${l}</button>`).join("")}</div>
				${extra}
				<button class="tg-btn tg-refresh" title="Actualizar">↻</button>
			</div>
		</div>`;
	}
	pintar(html) {
		this.tablas_export = {};
		this.$root.html(html);
		this.$root.find("section[data-s]").each((_, el) => this.render_section(el.dataset.s));
	}
	render_section(k) {
		const fn = this["s_" + k];
		const $s = this.$root.find(`section[data-s="${k}"]`);
		if (!fn || !$s.length) return;
		try {
			const html = fn.call(this, this.data);
			$s.html(html || "");
			$s.toggleClass("tg-card", !!html);
		} catch (e) {
			console.error("Executive 360:", k, e);
			$s.html(`<div class="tg-muted">No se pudo mostrar esta sección.</div>`).addClass("tg-card");
		}
	}
	titulo(t, sub, extra = "") {
		return `<div class="tg-title"><div><h3>${t}</h3>${sub ? `<div class="tg-muted">${sub}</div>` : ""}</div>${extra}</div>`;
	}
	// Tarjetas de "Indicadores por área" (Gerencia y Ventas): grupos de cifras que abren ERPNext.
	areas_html(grupos, titulo, sub) {
		if (!grupos || !grupos.length) return "";
		const fmt = (t) => (t.valor === null || t.valor === undefined ? "—" : t.fmt === "pct" ? this.pct(t.valor) : t.fmt === "num" ? this.num(t.valor) : this.cur(t.valor));
		// con pocos grupos, el que tiene muchas cifras ocupa dos columnas para que no quede una torre
		const ancho = (g) => grupos.length <= 3 && g.tiles.length > 4;
		const cols = grupos.reduce((n, g) => n + (ancho(g) ? 2 : 1), 0);
		return this.titulo(titulo, sub)
			+ `<div class="ar-grid" style="--n:${cols}">${grupos.map((g) => `<div class="ar-grupo ${ancho(g) ? "ancho" : ""}" style="--c:${g.color}">
				<div class="ar-h"><span>${frappe.utils.icon(g.icon, "sm")}</span>${this.esc(g.titulo)}</div>
				${g.tiles.map((t) => `<button class="ar-tile ${t.tono}" data-erp='${JSON.stringify(t.ir).replace(/'/g, "&#39;")}' title="Abrir en ERPNext">
					<small>${this.esc(t.titulo)}</small><b>${fmt(t)}</b><span>${this.esc(t.sub)}</span><i>↗</i></button>`).join("")}
			</div>`).join("")}</div>`;
	}
	vacio(txt) { return `<div class="tg-empty">${txt}</div>`; }
};

// Abre una pantalla nativa de ERPNext con filtros. Los rangos de fechas van como "Between" (así los entiende
// el filtro de las listas; con "between" en minúscula la lista no los reconoce como rango).
window.e360_ir = function (tipo, nombre, filtros) {
	const f = {};
	Object.entries(filtros || {}).forEach(([k, v]) => {
		if (Array.isArray(v) && String(v[0]).toLowerCase() === "between") v = ["Between", v[1]];
		f[k] = v;
	});
	frappe.route_options = f;
	frappe.set_route(tipo, nombre);
};

// Textos que dependen de cómo se calculan venta y utilidad (Configuracion Tablero → General).
// Por defecto: venta = Total de la factura (con IVA), utilidad = Total neto (sin IVA), y lo que se resta son los impuestos.
window.e360_txt = function () {
	const t = frappe.boot.e360_utilidad_totales !== 0;
	return t ? {
		totales: true, costo: "Impuestos", costo_min: "impuestos", sobre_costo: "s/impuestos",
		venta: "Venta (total con IVA)", base: "con IVA · neto de notas crédito",
		pie: "Venta = Total de la factura con IVA, neta de notas crédito · Utilidad = Total neto (sin IVA) · toca cualquier cifra para ver de dónde sale",
	} : {
		totales: false, costo: "Costo", costo_min: "costo", sobre_costo: "s/costo",
		venta: "Venta (sin IVA)", base: "sin IVA · neto de notas crédito",
		pie: "Venta = sin IVA y neta de notas crédito · Utilidad = venta − costo de lo vendido · toca cualquier cifra para ver de dónde sale",
	};
};
