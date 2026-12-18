// Tablero Gerencial — Luzoft
// Todo número con la clase .tg-drill abre el reporte "Tablero Detalle" con los filtros que lo explican.

frappe.pages["tablero-gerencial"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Tablero Gerencial", single_column: true });
	wrapper.tablero = new TableroGerencial(page, wrapper);
};
frappe.pages["tablero-gerencial"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};

const TG_PERIODOS = [
	["hoy", "Hoy"], ["ayer", "Ayer"], ["7d", "7 días"], ["mes", "Este mes"],
	["mes_ant", "Mes pasado"], ["anio", "Año"], ["custom", "Personalizado"],
];
const TG_PALETA = ["#3b82f6", "#a855f7", "#f59e0b", "#10b981", "#ef4444", "#06b6d4", "#ec4899", "#84cc16", "#64748b", "#f97316"];

class TableroGerencial {
	constructor(page, wrapper) {
		this.page = page;
		this.wrapper = wrapper;
		this.periodo = "mes";
		this.sede = "";
		this.ciclo_dias = 90;
		this.comparar = 0;
		this.vistas = {};
		this.$root = $('<div class="tg-root"></div>').appendTo(page.main);
		page.main.addClass("tg-main");
		this.$root.on("click", ".tg-drill", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const d = $(e.currentTarget).data("drill");
			this.drill(typeof d === "string" ? JSON.parse(d) : d);
		});
		this.$root.on("click", "[data-periodo]", (e) => this.set_periodo($(e.currentTarget).data("periodo")));
		this.$root.on("click", "[data-ciclo]", (e) => { this.ciclo_dias = $(e.currentTarget).data("ciclo"); this.cargar(); });
		this.$root.on("change", ".tg-sede", (e) => { this.sede = e.target.value; this.cargar(); });
		this.$root.on("change", ".tg-comparar", (e) => { this.comparar = e.target.checked ? 1 : 0; this.render(); });
		this.$root.on("click", ".tg-refresh", () => this.cargar());
		this.$root.on("click", "[data-mes]", (e) => this.dia_a_dia($(e.currentTarget).data("mes")));
		this.$root.on("click", ".tg-volver-12m", () => { this.dias = null; this.render_section("mensual"); });
		this.$root.on("click", "[data-export]", (e) => this.exportar($(e.currentTarget).data("export")));
		this.$root.on("click", "[data-toggle-vista]", (e) => {
			const [k, v] = $(e.currentTarget).data("toggle-vista").split(":");
			this.vistas[k] = v;
			this.render_section(k);
		});
		this.cargar();
	}

	// ------------------------------------------------------------ datos
	rango() {
		const t = frappe.datetime.get_today();
		const add = frappe.datetime.add_days;
		const m = frappe.datetime.add_months;
		switch (this.periodo) {
			case "hoy": return [t, t];
			case "ayer": return [add(t, -1), add(t, -1)];
			case "7d": return [add(t, -6), t];
			case "mes": return [frappe.datetime.month_start(), t];
			case "mes_ant": {
				const a = m(frappe.datetime.month_start(), -1);
				return [a, add(frappe.datetime.month_start(), -1)];
			}
			case "anio": return [frappe.datetime.year_start(), t];
			case "custom": return this.custom || [frappe.datetime.month_start(), t];
		}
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
		const [desde, hasta] = this.rango();
		if (!silencioso) this.$root.addClass("tg-loading");
		if (!this.data) this.$root.html(`<div class="tg-skeleton">${"<div></div>".repeat(6)}</div>`);
		frappe.call({
			method: "luzoft_tablero.api.get_tablero",
			args: { desde, hasta, sede: this.sede, comparar: this.comparar, ciclo_dias: this.ciclo_dias },
			callback: (r) => {
				this.data = r.message;
				this.dias = null;
				this.$root.removeClass("tg-loading");
				this.render();
			},
			error: () => this.$root.removeClass("tg-loading"),
		});
	}
	dia_a_dia(mes) {
		frappe.call({
			method: "luzoft_tablero.api.get_dia_a_dia", args: { mes, sede: this.sede },
			callback: (r) => { this.dias = { mes, filas: r.message }; this.render_section("mensual"); },
		});
	}
	drill(f) {
		const [desde, hasta] = this.rango();
		const filtros = Object.assign({ desde, hasta }, this.sede ? { sede: this.sede } : {}, f);
		frappe.route_options = filtros;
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
	esc(s) { return frappe.utils.escape_html(s == null ? "" : String(s)); }
	mes_corto(iso) { return ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"][+iso.slice(5, 7) - 1]; }
	dia_corto(iso) {
		const d = frappe.datetime.str_to_obj(iso);
		return `${["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][d.getDay()]} ${d.getDate()}`;
	}
	icon(n) { return frappe.utils.icon(n, "sm"); }

	// ------------------------------------------------------------ gráficas SVG mínimas
	ring(p, color = "var(--tg-blue)") {
		const v = Math.max(0, Math.min(100, flt(p)));
		const c = 2 * Math.PI * 22;
		return `<svg class="tg-ring" viewBox="0 0 56 56"><circle cx="28" cy="28" r="22" class="tg-ring-bg"/>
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
			const a1 = a0 + (Math.max(p.v, 0) / tot) * Math.PI * 2;
			const large = a1 - a0 > Math.PI ? 1 : 0;
			const r = 46, R = 70, cx = 75, cy = 75;
			const pt = (rad, a) => `${cx + rad * Math.cos(a)} ${cy + rad * Math.sin(a)}`;
			const d = `M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z`;
			a0 = a1;
			return `<path d="${d}" fill="${p.c || TG_PALETA[i % TG_PALETA.length]}" ${p.drill ? this.dr(p.drill) : ""}><title>${this.esc(p.l)}: ${this.pct((100 * p.v) / tot)}</title></path>`;
		});
		return `<svg class="tg-donut" viewBox="0 0 150 150">${arcs.join("")}</svg>`;
	}

	// ------------------------------------------------------------ render
	render() {
		const d = this.data;
		if (!d) return;
		this.tablas_export = {};
		const [desde, hasta] = this.rango();
		const h = new Date().getHours();
		const saludo = h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
		const nombre = (d.config.usuario || "").split(" ")[0];
		const fecha = new Date().toLocaleDateString("es-CO", { weekday: "short", day: "numeric", month: "short" });
		this.$root.html(`
			<div class="tg-head">
				<div><div class="tg-hello">${saludo}, ${this.esc(nombre)}</div>
					<div class="tg-sub">${fecha} · ${frappe.datetime.str_to_user(desde)} → ${frappe.datetime.str_to_user(hasta)}</div></div>
				<div class="tg-controls">
					<div class="tg-tabs">${TG_PERIODOS.map(([k, l]) => `<button data-periodo="${k}" class="${this.periodo === k ? "on" : ""}">${l}</button>`).join("")}</div>
					${d.sedes.length > 1 || this.sede ? `<select class="tg-sede"><option value="">Todas las sedes</option>${d.sedes.map((s) => `<option ${s === this.sede ? "selected" : ""}>${this.esc(s)}</option>`).join("")}</select>` : ""}
					<label class="tg-check"><input type="checkbox" class="tg-comparar" ${this.comparar ? "checked" : ""}> Comparar vs anterior</label>
					<button class="tg-btn tg-refresh" title="Actualizar">↻</button>
				</div>
			</div>
			<section data-s="kpis"></section>
			<section data-s="mensual"></section>
			<section data-s="segmentos"></section>
			<section data-s="ciclo"></section>
			<section data-s="pulso"></section>
			<section data-s="embudo"></section>
			<div class="tg-grid-2"><section data-s="heatmap"></section><section data-s="condicion"></section></div>
			<section data-s="categoria_cliente"></section>
			<div class="tg-grid-3"><section data-s="siete"></section><section data-s="top_clientes"></section><section data-s="top_refs"></section></div>
			<section data-s="marcas"></section>
			<section data-s="categorias"></section>
			<div class="tg-grid-2"><section data-s="sedes"></section><section data-s="listas"></section></div>
			<section data-s="rentabilidad"></section>
			<div class="tg-grid-2"><section data-s="edades"></section><section data-s="flujo"></section></div>
			<div class="tg-grid-2"><section data-s="alertas"></section><section data-s="cartera_top"></section></div>
			<div class="tg-foot">Venta = sin IVA y neta de notas crédito · Utilidad = venta − costo de lo vendido · toca cualquier cifra para ver de dónde sale</div>
		`);
		this.$root.find("section[data-s]").each((_, el) => this.render_section(el.dataset.s));
	}
	render_section(k) {
		const fn = this["s_" + k];
		const $s = this.$root.find(`section[data-s="${k}"]`);
		if (!fn || !$s.length) return;
		try {
			$s.html(fn.call(this, this.data)).addClass("tg-card");
		} catch (e) {
			console.error("Tablero:", k, e);
			$s.html(`<div class="tg-muted">No se pudo mostrar esta sección.</div>`).addClass("tg-card");
		}
	}
	titulo(t, sub, extra = "") {
		return `<div class="tg-title"><div><h3>${t}</h3>${sub ? `<div class="tg-muted">${sub}</div>` : ""}</div>${extra}</div>`;
	}

	// ------------------------------------------------------------ 1. KPIs
	s_kpis(d) {
		const k = d.kpis;
		const cmp = this.comparar;
		const sedes = (arr, campo, pctCampo) => arr.length > 1
			? `<div class="tg-split">${arr.map((s, i) => `<div ${this.dr({ vista: "ventas", sede: s.sede })}><i style="background:${TG_PALETA[i]}"></i>${this.esc(s.sede)} <b>${this.cur(s[campo])}</b> <span class="tg-muted">${this.pct(s[pctCampo], 0)}${campo === "utilidad" ? " · " + this.pct(s.margen) + " margen" : ""}</span></div>`).join("")}</div>`
			: "";
		const barra = (arr, campo) => arr.length > 1 ? `<div class="tg-stackbar">${arr.map((s, i) => `<span style="width:${Math.max(flt(s[campo === "venta" ? "pct" : "pct_utilidad"]), 0)}%;background:${TG_PALETA[i]}"></span>`).join("")}</div>` : "";
		const ant = (v, a) => cmp ? `<div class="tg-muted">Anterior ${this.cur(a)} · ${this.var(v)}</div>` : `<div>${this.var(v)}</div>`;
		const p = k.proyeccion;
		return `<div class="tg-kpis">
			<div class="tg-kpi">
				<div class="tg-label">${this.icon("receipt")} Ventas del período</div>
				<div class="tg-big tg-drill" ${this.dr({ vista: "ventas" }).replace('class="tg-drill" ', "")}>${this.cur(k.ventas.valor, true)}</div>
				${ant(k.ventas.var, k.ventas.anterior)}
				${barra(k.ventas.por_sede, "venta")}${sedes(k.ventas.por_sede, "venta", "pct")}
				<div class="tg-kpi-spark">${this.spark(k.ventas.diario.map((x) => x[1]))}</div>
			</div>
			<div class="tg-kpi">
				<div class="tg-label">${this.icon("trending-up")} Utilidad bruta <span class="tg-pill ${flt(k.utilidad.margen) < d.config.margen_minimo ? "warn" : "ok"}">${this.pct(k.utilidad.margen)}</span></div>
				<div class="tg-big tg-drill" ${this.dr({ vista: "ventas", nivel: "Factura" }).replace('class="tg-drill" ', "")}>${this.cur(k.utilidad.valor, true)}</div>
				${ant(k.utilidad.var, k.utilidad.anterior)}
				${barra(k.utilidad.por_sede, "utilidad")}${sedes(k.utilidad.por_sede, "utilidad", "pct_utilidad")}
			</div>
			<div class="tg-kpi tg-kpi-ring">
				<div><div class="tg-label">${this.icon("wallet")} Cartera pendiente</div>
				<div class="tg-big tg-drill" ${this.dr({ vista: "cxc" }).replace('class="tg-drill" ', "")}>${this.cur(k.cartera.valor, true)}</div>
				<div class="tg-muted">${this.num(k.cartera.facturas)} documentos pendientes · ${this.pct(k.cartera.pct_al_dia, 0)} al día</div></div>
				${this.ring(k.cartera.pct_al_dia)}
			</div>
			<div class="tg-kpi tg-kpi-ring">
				<div><div class="tg-label">${this.icon("alert-triangle")} Cartera vencida</div>
				<div class="tg-big tg-drill" ${this.dr({ vista: "cxc", solo_vencido: 1 }).replace('class="tg-drill" ', "")}>${this.cur(k.vencida.valor, true)}</div>
				<div class="tg-down">${this.num(k.vencida.facturas)} documentos vencidos</div></div>
				${this.ring(k.vencida.pct, "var(--tg-red)")}
			</div>
			<div class="tg-kpi tg-kpi-ring">
				<div><div class="tg-label">${this.icon("target")} Proyección del mes</div>
				<div class="tg-big tg-drill" ${this.dr({ vista: "ventas", desde: frappe.datetime.month_start(), hasta: frappe.datetime.get_today() }).replace('class="tg-drill" ', "")}>${this.cur(p.valor, true)}</div>
				<div class="tg-muted">Va ${this.cur(p.hoy)} · ${this.cur(p.ritmo)}/día · quedan ${p.quedan} d</div>
				<div>${this.var(p.var)} <span class="tg-muted">vs mes anterior (${this.cur(p.mes_anterior)})</span>${p.meta ? ` · meta ${this.cur(p.meta)}` : ` · <a href="/app/meta-tablero/new" class="tg-link">definir meta</a>`}</div></div>
				${p.meta ? this.ring(p.pct_meta, flt(p.pct_meta) >= 100 ? "var(--tg-green)" : "var(--tg-blue)") : ""}
			</div>
		</div>`;
	}

	// ------------------------------------------------------------ 2. 12 meses / día a día
	s_mensual(d) {
		if (this.dias) {
			const f = this.dias.filas;
			const max = Math.max(...f.map((x) => x.venta), 1);
			const mesN = this.mes_corto(this.dias.mes);
			return this.titulo(`Ventas día por día · ${mesN}`, "toca un día para ver sus facturas", `<button class="tg-btn tg-volver-12m">← 12 meses</button>`) +
				`<div class="tg-bars tg-bars-days">${f.map((x) => `<div class="tg-bar tg-drill" ${this.dr({ vista: "ventas", desde: x.fecha, hasta: x.fecha }).replace('class="tg-drill" ', "")} title="${x.fecha}: ${this.cur(x.venta, true)} · utilidad ${this.cur(x.utilidad, true)}">
					<div class="tg-bar-col"><span style="height:${(Math.max(x.venta - x.utilidad, 0) / max) * 100}%" class="c"></span><span style="height:${(Math.max(x.utilidad, 0) / max) * 100}%" class="u"></span></div>
					<small>${+x.fecha.slice(8)}</small></div>`).join("")}</div>`;
		}
		const m = d.mensual;
		const tot = m.reduce((a, x) => a + x.venta, 0), ut = m.reduce((a, x) => a + x.utilidad, 0);
		const conMeta = m.filter((x) => x.meta);
		const metaPct = conMeta.length ? (100 * conMeta.reduce((a, x) => a + x.venta, 0)) / conMeta.reduce((a, x) => a + x.meta, 0) : null;
		const mejor = m.reduce((a, x) => (x.venta > a.venta ? x : a), m[0]);
		const max = Math.max(...m.map((x) => Math.max(x.venta, x.meta)), 1);
		return this.titulo("Ventas y utilidad", `12 meses · toca un mes = día por día`, `<div class="tg-legend"><i class="c"></i>Costo <i class="u"></i>Utilidad <i class="m"></i>Meta</div>`) +
			`<div class="tg-stats">
				<div>Ventas <b class="tg-blue">${this.cur(tot)}</b></div>
				<div>Utilidad <b class="tg-green">${this.cur(ut)}</b> <span class="tg-muted">${this.pct(tot ? (100 * ut) / tot : 0)} s/venta</span></div>
				<div>Meta <b>${metaPct === null ? "—" : this.pct(metaPct, 0)}</b></div>
				<div>Mejor mes <b>${this.mes_corto(mejor.mes)}</b> <span class="tg-muted">${this.cur(mejor.venta)}</span></div>
			</div>
			<div class="tg-bars">${m.map((x) => `<div class="tg-bar" data-mes="${x.mes}" title="${this.mes_corto(x.mes)}: venta ${this.cur(x.venta, true)} · utilidad ${this.cur(x.utilidad, true)}${x.meta ? " · meta " + this.cur(x.meta, true) : ""}">
				<em>${x.venta ? this.pct(x.margen, 0) : ""}</em>
				<div class="tg-bar-col">${x.meta ? `<b class="meta" style="bottom:${(x.meta / max) * 100}%"></b>` : ""}<span style="height:${(Math.max(x.costo, 0) / max) * 100}%" class="c"></span><span style="height:${(Math.max(x.utilidad, 0) / max) * 100}%" class="u"></span></div>
				<small>${this.mes_corto(x.mes)}</small></div>`).join("")}</div>`;
	}

	// ------------------------------------------------------------ 3. segmentos
	s_segmentos(d) {
		if (!d.segmentos.length) return "";
		return this.titulo("Ventas por segmento", `Ventas del período y proyección del mes en curso. El segmento se asigna en la ficha de cada vendedor (campo "Segmento (tablero)").`) +
			`<div class="tg-seg-grid">${d.segmentos.map((s, i) => {
				const color = s.color || TG_PALETA[i];
				const max = Math.max(...s.tendencia.map((t) => t.venta), 1);
				return `<div class="tg-seg" style="--c:${color}">
					<div class="tg-seg-h"><b>${this.esc(s.segmento)}</b><span class="tg-big2">${this.pct(s.pct_total, 0)}<small> del total</small></span></div>
					<div class="tg-chips">${s.vendedores.slice(0, 8).map((v) => `<span>${this.esc(v.split(" ")[0])}</span>`).join("")}</div>
					<div class="tg-label">Ventas del período</div>
					<div class="tg-mid tg-drill" ${this.dr({ vista: "ventas", segmento: s.segmento }).replace('class="tg-drill" ', "")}>${this.cur(s.venta, true)}</div>
					<div class="tg-bar1"><span style="width:${Math.max(flt(s.pct_total), 0)}%"></span></div>
					<div class="tg-muted">${s.facturas} facturas · ticket ${this.cur(s.ticket)} · ${s.clientes} clientes</div>
					<div class="tg-muted">Utilidad <b class="${s.utilidad < 0 ? "tg-down" : ""}">${this.cur(s.utilidad)}</b> · ${this.pct(s.margen_costo)} s/costo</div>
					<hr>
					<div class="tg-label">Proyección del mes</div>
					<div class="tg-mid">${this.cur(s.proyeccion, true)}</div>
					<div class="tg-muted">Va ${this.cur(s.mtd)} · ${this.var(s.var_mes_anterior)} vs mes anterior</div>
					<div class="tg-muted">Mismo corte del mes anterior: ${this.cur(s.mismo_corte)} · ${this.var(s.var_mismo_corte)}</div>
					${s.meta ? `<div class="tg-bar1 m"><span style="width:${Math.min(flt(s.va_pct), 100)}%"></span></div>
						<div class="tg-muted">Meta ${this.cur(s.meta)} · va <b>${this.pct(s.va_pct, 0)}</b> · proyección <b>${this.pct(s.proy_pct, 0)}</b>${s.falta ? ` · faltan ${this.cur(s.falta)} → <b>${this.cur(s.por_dia_habil)}/día hábil</b>` : " · meta cumplida"}</div>`
						: `<div class="tg-muted">Sin meta para este mes · <a class="tg-link" href="/app/meta-tablero/new?segmento=${encodeURIComponent(s.segmento)}">definir</a></div>`}
					<hr>
					<div class="tg-seg-foot">
						<div><div class="tg-label">Cartera vencida</div>
							<div class="tg-mid tg-down tg-drill" ${this.dr({ vista: "cxc", segmento: s.segmento, solo_vencido: 1 }).replace('class="tg-drill" ', "")}>${this.cur(s.vencida)}</div>
							<div class="tg-muted">${s.vencida_facturas} facturas</div></div>
						<div class="tg-mini-bars">${s.tendencia.map((t, j) => `<div><em>${this.num(t.venta / 1e6)}</em><span style="height:${(t.venta / max) * 46}px;opacity:${j === 5 ? 1 : 0.5}"></span><small>${this.mes_corto(t.mes)}</small></div>`).join("")}</div>
					</div>
				</div>`;
			}).join("")}</div>`;
	}

	// ------------------------------------------------------------ 4. ciclo de conversión de efectivo
	s_ciclo(d) {
		const c = d.ciclo;
		const favorable = c.ccc < 0;
		const tabs = [[30, "30 días"], [90, "90 días"], [180, "180 días"], [365, "12 meses"]]
			.map(([n, l]) => `<button data-ciclo="${n}" class="${c.dias === n ? "on" : ""}">${l}</button>`).join("");
		const maxd = Math.max(c.dio + c.dso, c.dpo, 1);
		const mm = c.mes_a_mes;
		const mmax = Math.max(...mm.map((x) => Math.abs(x.ccc)), 1);
		const met = (k, sig, titulo, dias, v, prom, base, diaV, drill) => `<div class="tg-ccc-m">
			<div class="tg-label">${titulo} <small>${sig}</small></div>
			<div class="tg-mid ${drill ? "tg-drill" : ""}" ${drill ? this.dr(drill).replace('class="tg-drill" ', "") : ""}>${this.num(dias, 1)} días</div>
			<div class="tg-muted">prom. ${this.cur(prom)} · ${base}</div>
			<div class="tg-muted">1 día = ${this.cur(diaV)} de caja</div>
			<div>${v === null ? "" : `<span class="${(k === "dpo" ? v >= 0 : v <= 0) ? "tg-up" : "tg-down"}">${v >= 0 ? "▲" : "▼"} ${this.num(Math.abs(v), 1)} d</span> <span class="tg-muted">vs período anterior</span>`}</div></div>`;
		return this.titulo(`${this.icon("refresh-cw")} Ciclo de conversión de efectivo`, "cuántos días financias la operación con tu caja", `<div class="tg-tabs sm">${tabs}</div>`) +
			`<div class="tg-ccc">
				<div class="tg-ccc-l">
					<div class="tg-huge ${favorable ? "tg-green" : "tg-amber"}">${this.num(c.ccc, 1)}<small> días</small></div>
					<div><b>${favorable ? "Te financian los proveedores" : "Tú financias la operación"}</b></div>
					<div class="${c.var <= 0 ? "tg-up" : "tg-down"}">${c.var <= 0 ? "▼" : "▲"} ${this.num(Math.abs(c.var), 1)} d vs período anterior</div>
					<div class="tg-callout">
						<div class="tg-label">${favorable ? "Caja financiada por proveedores" : "Caja que pones en la operación"}</div>
						<div class="tg-mid">${this.cur(Math.abs(c.caja_financiada))}</div>
						<div class="tg-muted">${favorable ? `Cobras ${this.num(-c.ccc, 0)} días antes de pagarle a los proveedores.` : `Pasan ${this.num(c.ccc, 0)} días entre que pagas la mercancía y cobras la venta.`}</div>
						<div class="tg-formula">${this.num(c.dio, 1)} inventario + ${this.num(c.dso, 1)} cartera − ${this.num(c.dpo, 1)} proveedores = <b>${this.num(c.ccc, 1)}</b></div>
					</div>
				</div>
				<div class="tg-ccc-r">
					<div class="tg-label">El viaje del dinero</div>
					<div class="tg-journey">
						<div class="tg-jrow"><span class="inv" style="width:${(c.dio / maxd) * 100}%">Inventario ${this.num(c.dio, 1)} d</span><span class="cxc" style="width:${(c.dso / maxd) * 100}%">${this.num(c.dso, 0)} d</span></div>
						<div class="tg-jrow"><span class="cxp" style="width:${(c.dpo / maxd) * 100}%">Proveedores ${this.num(c.dpo, 1)} d</span></div>
						<div class="tg-muted">Compras · día 0 → vendes · día ${this.num(c.dio, 0)} → cobras · día ${this.num(c.dio + c.dso, 0)} · pagas al proveedor · día ${this.num(c.dpo, 0)}</div>
					</div>
					<div class="tg-ccc-ms">
						${met("dio", "DIO", "Inventario", c.dio, c.var_dio, c.inv_prom, `costo de ventas ${this.cur(c.costo)}`, c.dia_inv, { vista: "inventario" })}
						${met("dso", "DSO", "Cartera", c.dso, c.var_dso, c.cxc_prom, `ventas a crédito ${this.cur(c.credito)}`, c.dia_cxc, { vista: "cxc" })}
						${met("dpo", "DPO", "Proveedores", c.dpo, c.var_dpo, c.cxp_prom, `compras ${this.cur(c.compras)}`, c.dia_cxp, { vista: "cxp" })}
					</div>
				</div>
			</div>
			<div class="tg-grid-2 tg-nogap">
				<div><div class="tg-label tg-block">Mes a mes <span class="tg-muted">· arriba financias tú, abajo financian los proveedores · * mes en curso</span></div>
					<div class="tg-pn">${mm.map((x) => `<div title="${this.num(x.ccc, 1)} días"><div class="up">${x.ccc >= 0 ? `<em>${this.num(x.ccc, 0)}</em><span class="pos" style="height:${(Math.abs(x.ccc) / mmax) * 100}%"></span>` : ""}</div><div class="dn">${x.ccc < 0 ? `<span class="neg" style="height:${(Math.abs(x.ccc) / mmax) * 100}%"></span><em>${this.num(x.ccc, 0)}</em>` : ""}</div><small>${this.mes_corto(x.mes)}${x.en_curso ? "*" : ""}</small></div>`).join("")}</div></div></div>
				<div><div class="tg-label tg-block">Dónde está la palanca <span class="tg-muted">· caja que libera cada movida</span></div>
					${c.palancas.map((p, i) => `<div class="tg-lever"><span>${p.accion}</span><b>${this.cur(p.valor)}</b>${i === 0 ? `<em>mayor impacto</em>` : ""}</div>`).join("")}
					<div class="tg-muted">Saldos contables del ${frappe.datetime.str_to_user(c.desde)} al ${frappe.datetime.str_to_user(c.hasta)} (promedio inicio y fin).</div></div>
			</div>`;
	}

	// ------------------------------------------------------------ 5. pulso
	s_pulso(d) {
		const p = d.pulso, k = d.kpis.periodo;
		const t = (icon, valor, label, sub, drill, cls = "") => `<div class="tg-tile ${drill ? "tg-drill" : ""}" ${drill ? this.dr(drill).replace('class="tg-drill" ', "") : ""}>
			<div class="tg-tile-i">${this.icon(icon)}</div><div class="tg-mid ${cls}">${valor}</div><div class="tg-label">${label}</div><div class="tg-muted">${sub}</div></div>`;
		return this.titulo("Pulso operativo", `${frappe.datetime.str_to_user(d.rango.desde)} → ${frappe.datetime.str_to_user(d.rango.hasta)}`) +
			`<div class="tg-tiles">
				${t("landmark", this.cur(p.caja.minimo), "Caja proyectada (punto más bajo 90 d)", `el ${frappe.datetime.str_to_user(p.caja.fecha_minimo)} · hoy ${this.cur(p.caja.caja_hoy)} · toca para ver`, { vista: "caja" }, p.caja.minimo < 0 ? "tg-down" : "")}
				${t("file-text", this.num(p.facturas), "Facturas del período", (this.comparar ? `Anterior ${this.num(p.facturas_ant)} · ` : "") + this.var(d.kpis.periodo.anterior.facturas ? (100 * (p.facturas - p.facturas_ant)) / p.facturas_ant : null), { vista: "ventas", nivel: "Factura" })}
				${t("tag", this.cur(p.ticket, true), "Ticket promedio", (this.comparar ? `Anterior ${this.cur(p.ticket_ant)} · ` : "") + this.var(p.ticket_ant ? (100 * (p.ticket - p.ticket_ant)) / p.ticket_ant : null), { vista: "ventas", nivel: "Factura" })}
				${t("users", this.num(p.clientes), "Clientes activos", `de ${this.num(p.clientes_total)} en la base`, { vista: "ventas", nivel: "Cliente" })}
				${t("package", this.num(p.unidades), "Unidades disponibles", `${this.num(p.referencias)} referencias con stock`, { vista: "inventario" })}
				${t("archive", this.cur(p.valor_inventario, true), "Valor inventario", `${this.num(p.referencias)} referencias · ver detalle →`, { vista: "inventario" })}
			</div>`;
	}

	// ------------------------------------------------------------ 6. embudo
	s_embudo(d) {
		const e = d.embudo;
		const maxv = Math.max(...e.filas.map((f) => Math.max(f.cotizado, f.facturado)), 1);
		const filas = e.filas.filter((f) => f.cotizaciones || f.facturado);
		this.tablas_export.embudo = {
			titulo: "Conversion por vendedor",
			cols: ["Vendedor", "Cotizado", "Cotizaciones", "Convertidas", "Conversión %", "Facturado", "Facturas", "Utilidad", "Margen %"],
			rows: filas.map((f) => [f.vendedor, f.cotizado, f.cotizaciones, f.convertidas, f.conversion, f.facturado, f.facturas, f.utilidad, f.margen]),
		};
		return this.titulo("Embudo comercial", "Cotización → orden → factura del período", `<button class="tg-btn" data-export="embudo">Exportar</button>`) +
			`<div class="tg-funnel">
				<div class="tg-drill" ${this.dr({ vista: "cotizaciones" }).replace('class="tg-drill" ', "")}><div class="tg-label">Cotizaciones creadas</div><div class="tg-mid">${this.num(e.cotizaciones)}</div><div class="tg-muted">${this.cur(e.cotizado)}</div></div>
				<div class="tg-arrow">→</div>
				<div class="tg-drill" ${this.dr({ vista: "cotizaciones", convertida: "Sí" }).replace('class="tg-drill" ', "")}><div class="tg-label">Convertidas</div><div class="tg-mid">${this.num(e.convertidas)}</div></div>
				<div class="tg-funnel-p">${this.ring(e.conversion || 0, "var(--tg-purple)")}</div>
			</div>
			<table class="tg-table">
				<thead><tr><th>Vendedor</th><th>Cotizado</th><th>Conversión</th><th>Facturado</th><th>Utilidad</th></tr></thead>
				<tbody>${filas.map((f) => `<tr>
					<td><span class="tg-av">${this.esc(f.vendedor.split(" ").map((x) => x[0]).slice(0, 2).join(""))}</span>${this.esc(f.vendedor)}${f.segmento ? `<div class="tg-muted">${this.esc(f.segmento)}</div>` : ""}</td>
					<td class="tg-drill" ${this.dr({ vista: "cotizaciones", vendedor: f.vendedor }).replace('class="tg-drill" ', "")}><b>${this.cur(f.cotizado)}</b><div class="tg-muted">${f.cotizaciones} cotizaciones</div><div class="tg-hb"><span style="width:${(f.cotizado / maxv) * 100}%"></span></div></td>
					<td><b>${this.pct(f.conversion, 0)}</b><div class="tg-muted">${f.convertidas} de ${f.cotizaciones}</div><div class="tg-hb p"><span style="width:${flt(f.conversion)}%"></span><i style="left:${flt(e.conversion)}%"></i></div></td>
					<td class="tg-drill" ${this.dr({ vista: "ventas", vendedor: f.vendedor }).replace('class="tg-drill" ', "")}><b>${this.cur(f.facturado)}</b><div class="tg-muted">${f.facturas} facturas</div><div class="tg-hb g"><span style="width:${(Math.max(f.facturado, 0) / maxv) * 100}%"></span></div></td>
					<td><b class="${f.utilidad < 0 ? "tg-down" : ""}">${this.cur(f.utilidad)}</b><div class="tg-muted">${this.pct(f.margen)} margen</div></td>
				</tr>`).join("")}</tbody>
				<tfoot><tr><td>Σ Total</td><td>${this.cur(e.cotizado)}<div class="tg-muted">${e.cotizaciones} cotizaciones</div></td><td>${this.pct(e.conversion, 0)}<div class="tg-muted">${e.convertidas} de ${e.cotizaciones}</div></td><td>${this.cur(e.total.facturado)}<div class="tg-muted">${e.total.facturas} facturas</div></td><td>${this.cur(e.total.utilidad)}<div class="tg-muted">${this.pct(e.total.margen)} margen</div></td></tr></tfoot>
			</table>`;
	}

	// ------------------------------------------------------------ 7. heatmap
	s_heatmap(d) {
		const h = d.heatmap;
		const max = Math.max(...h.celdas.map((c) => c.venta), 1);
		const dias = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
		const semanas = [4, 3, 2, 1];
		const prom = h.promedio.filter((p) => p.venta > 0).sort((a, b) => b.venta - a.venta);
		const nombre = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
		const insight = prom.length > 1 && prom[prom.length - 1].venta
			? `El ${nombre[prom[0].dow]} deja ${this.num(prom[0].venta / prom[prom.length - 1].venta, 1)} veces lo del ${nombre[prom[prom.length - 1].dow]}.` : "";
		return this.titulo("Heat map de ventas", "Intensidad por día de la semana · últimas 4 semanas") +
			`<div class="tg-heat"><div></div>${dias.map((x) => `<div class="hd">${x}</div>`).join("")}
			${semanas.map((s) => `<div class="hd">Sem ${s}</div>${[0, 1, 2, 3, 4, 5, 6].map((dow) => {
				const c = h.celdas.find((x) => x.semana === s && x.dow === dow);
				if (!c) return `<div></div>`;
				const a = c.venta / max;
				return `<div class="cell tg-drill" ${this.dr({ vista: "ventas", desde: c.fecha, hasta: c.fecha }).replace('class="tg-drill" ', "")} style="--a:${0.08 + a * 0.85}" title="${c.fecha}"><b>${c.facturas || ""}</b><small>${c.venta ? this.cur(c.venta) : ""}</small></div>`;
			}).join("")}`).join("")}</div>
			<div class="tg-label" style="margin-top:12px">Cuánta plata deja cada día · promedio de las últimas 4 semanas</div>
			<div class="tg-dow">${h.promedio.map((p) => `<div><small>${dias[p.dow]}</small><b>${this.cur(p.venta)}</b></div>`).join("")}</div>
			<div class="tg-muted">${insight}</div>`;
	}

	// ------------------------------------------------------------ 8. contado vs crédito
	s_condicion(d) {
		const c = d.condicion;
		return this.titulo("Ventas: contado vs crédito", "Por condición de pago · período seleccionado") +
			`<div class="tg-mid">${this.cur(c.total, true)}</div>
			<div class="tg-stackbar lg"><span style="width:${flt(c.contado.pct)}%;background:var(--tg-green)"></span><span style="width:${flt(c.credito.pct)}%;background:var(--tg-blue)"></span></div>
			<div class="tg-two">
				<div class="tg-drill" ${this.dr({ vista: "ventas", condicion: "contado" }).replace('class="tg-drill" ', "")}><div class="tg-label"><i class="dot g"></i>Contado</div><b>${this.cur(c.contado.venta, true)}</b><div class="tg-muted">${c.contado.facturas} facturas · ${this.pct(c.contado.pct)}</div></div>
				<div class="tg-drill" ${this.dr({ vista: "ventas", condicion: "credito" }).replace('class="tg-drill" ', "")}><div class="tg-label"><i class="dot b"></i>Crédito</div><b>${this.cur(c.credito.venta, true)}</b><div class="tg-muted">${c.credito.facturas} facturas · ${this.pct(c.credito.pct)}</div></div>
			</div>
			<div class="tg-mini-tiles">
				<div><div class="tg-label">Cartera pendiente de estas ventas</div><b>${this.cur(c.pendiente_rango, true)}</b></div>
				<div class="tg-drill" ${this.dr({ vista: "recaudos" }).replace('class="tg-drill" ', "")}><div class="tg-label">Recaudo del período</div><b class="tg-green">${this.cur(c.recaudo, true)}</b><div class="tg-muted">recuperación ${this.pct(c.recuperacion, 0)} de la venta</div></div>
				<div class="tg-drill" ${this.dr({ vista: "recaudos", desde: frappe.datetime.get_today(), hasta: frappe.datetime.get_today() }).replace('class="tg-drill" ', "")}><div class="tg-label">Recaudo hoy</div><b>${this.cur(c.recaudo_hoy, true)}</b></div>
			</div>`;
	}

	// ------------------------------------------------------------ 9. categoría de cliente
	s_categoria_cliente(d) {
		const c = d.categoria_cliente;
		if (!c.listas.length) return this.titulo("Ventas por categoría de cliente") + `<div class="tg-muted">Sin ventas en el período.</div>`;
		const color = {};
		c.listas.forEach((l, i) => (color[l.lista] = TG_PALETA[i % TG_PALETA.length]));
		const modo = this.vistas.categoria_cliente || "valor";
		const max = Math.max(...c.vendedores.map((v) => Math.abs(v.venta)), 1);
		return this.titulo("Ventas por categoría de cliente", "La categoría es la lista de precios del cliente · venta neta del período",
			`<div class="tg-tabs sm"><button data-toggle-vista="categoria_cliente:valor" class="${modo === "valor" ? "on" : ""}">Valor $</button><button data-toggle-vista="categoria_cliente:mix" class="${modo === "mix" ? "on" : ""}">% Mix</button></div>`) +
			`<div class="tg-cat-tiles">${c.listas.map((l) => `<div class="tg-drill" ${this.dr({ vista: "ventas", lista: l.lista }).replace('class="tg-drill" ', "")} style="--c:${color[l.lista]}"><div class="tg-label">${this.esc(l.lista)}</div><b>${this.cur(l.venta, true)}</b><div class="tg-muted">${this.pct(l.pct)} de la venta</div></div>`).join("")}</div>
			<div class="tg-hrows">${c.vendedores.map((v) => {
				const ancho = modo === "mix" ? 100 : (Math.abs(v.venta) / max) * 100;
				const tot = Object.values(v.mix).reduce((a, x) => a + Math.max(x, 0), 0) || 1;
				return `<div class="tg-hrow"><div class="n">${this.esc(v.vendedor)}${v.negativo ? " ↩" : ""}</div>
					<div class="b"><div style="width:${ancho}%">${Object.entries(v.mix).filter(([, x]) => x > 0).map(([l, x]) => `<span class="tg-drill" ${this.dr({ vista: "ventas", vendedor: v.vendedor, lista: l }).replace('class="tg-drill" ', "")} style="width:${(100 * x) / tot}%;background:${color[l]}" title="${this.esc(l)}: ${this.cur(x, true)}">${(100 * x) / tot >= 12 ? this.pct((100 * x) / tot, 0) : ""}</span>`).join("")}</div></div>
					<div class="v">${this.cur(v.venta)}</div></div>`;
			}).join("")}</div>`;
	}

	// ------------------------------------------------------------ 10. 7 días / top
	s_siete(d) {
		const s = d.siete_dias;
		const max = Math.max(...s.map((x) => x.venta), 1);
		return this.titulo("Ventas últimos 7 días", "Tendencia diaria") +
			s.map((x) => `<div class="tg-hrow tg-drill" ${this.dr({ vista: "ventas", desde: x.fecha, hasta: x.fecha }).replace('class="tg-drill" ', "")}><div class="n">${this.dia_corto(x.fecha)}</div><div class="b"><div class="solid" style="width:${(x.venta / max) * 100}%"></div></div><div class="v">${this.cur(x.venta)}</div></div>`).join("");
	}
	s_top_clientes(d) {
		return this.titulo("Top 10 clientes", "Mayor facturación del período") +
			d.top.clientes.map((c, i) => `<div class="tg-li tg-drill" ${this.dr({ vista: "ventas", cliente: c.cliente }).replace('class="tg-drill" ', "")}><span class="tg-rank">${i + 1}</span><div><b>${this.esc(c.nombre)}</b><div class="tg-muted">${this.esc(c.vendedor)}</div></div><div class="r"><b>${this.cur(c.venta)}</b><div class="tg-muted">${c.facturas} fact.</div></div></div>`).join("") || `<div class="tg-muted">Sin ventas.</div>`;
	}
	s_top_refs(d) {
		return this.titulo("Top 10 referencias", "Productos más vendidos") +
			d.top.referencias.map((c, i) => `<div class="tg-li tg-drill" ${this.dr({ vista: "ventas", item: c.item }).replace('class="tg-drill" ', "")}><span class="tg-rank">${i + 1}</span><div><b>${this.esc(c.item)}</b><div class="tg-muted tg-ellipsis">${this.esc(c.nombre)}</div></div><div class="r"><b>${this.cur(c.venta)}</b><div class="tg-muted">${this.num(c.qty)} und.</div></div></div>`).join("") || `<div class="tg-muted">Sin ventas.</div>`;
	}

	// ------------------------------------------------------------ 11. marcas
	s_marcas(d) {
		const m = d.marcas;
		const max = Math.max(...m.filas.map((x) => x.venta), 1);
		const top = m.filas.slice(0, 10);
		const resto = m.filas.slice(10);
		this.tablas_export.marcas = { titulo: "Ventas por marca", cols: ["Marca", "Venta", "Unidades", "Utilidad", "Margen %", "% venta"],
			rows: m.filas.map((x) => [x.marca, x.venta, x.qty, x.utilidad, x.margen, x.pct]) };
		return this.titulo("Ventas y participación por marca", "Venta, unidades, utilidad y peso de cada marca", `<button class="tg-btn" data-export="marcas">Exportar</button>`) +
			`<div class="tg-grid-2 tg-nogap"><table class="tg-table"><thead><tr><th>Marca</th><th>Venta</th><th>Und</th><th>Utilidad</th><th>Margen</th></tr></thead><tbody>
			${top.map((x) => `<tr class="tg-drill" ${this.dr({ vista: "ventas", marca: x.marca }).replace('class="tg-drill" ', "")}><td><b>${this.esc(x.marca)}</b><div class="tg-hb"><span style="width:${(x.venta / max) * 100}%"></span></div></td><td>${this.cur(x.venta, true)}</td><td>${this.num(x.qty)}</td><td>${this.cur(x.utilidad, true)}</td><td class="${flt(x.margen) < d.config.margen_minimo ? "tg-down" : ""}">${this.pct(x.margen)}</td></tr>`).join("")}
			${resto.length ? `<tr><td colspan="5" class="tg-muted">+ ${resto.length} marcas más · ${this.cur(resto.reduce((a, x) => a + x.venta, 0), true)}</td></tr>` : ""}
			</tbody><tfoot><tr><td>Total</td><td colspan="4">${this.cur(m.total, true)}</td></tr></tfoot></table>
			<div class="tg-donut-wrap">${this.donut(top.slice(0, 6).map((x, i) => ({ l: x.marca, v: x.venta, drill: { vista: "ventas", marca: x.marca } })).concat(m.filas.length > 6 ? [{ l: "Otras", v: m.filas.slice(6).reduce((a, x) => a + x.venta, 0), c: "#64748b" }] : []))}
				<div class="tg-legend-col">${top.slice(0, 6).map((x, i) => `<div><i style="background:${TG_PALETA[i]}"></i>${this.esc(x.marca)} <b>${this.pct(x.pct)}</b></div>`).join("")}</div></div></div>`;
	}

	// ------------------------------------------------------------ 12. categorías de producto
	s_categorias(d) {
		const c = d.categorias;
		const max = Math.max(...c.filas.map((x) => Math.max(x.venta, 0)), 1);
		const lider = c.filas[0];
		this.tablas_export.categorias = { titulo: "Rentabilidad por categoria", cols: ["Categoría", "Facturado", "Utilidad", "Margen %", "Rotación días", "Var %", "% acumulado"],
			rows: c.filas.map((x) => [x.grupo, x.venta, x.utilidad, x.margen, x.rotacion, x.var, x.acum]) };
		return this.titulo("Rentabilidad por categoría", "Ranking por facturación · utilidad sobre la venta · neto de notas crédito · toca una fila para ver sus facturas", `<button class="tg-btn" data-export="categorias">Exportar</button>`) +
			`<div class="tg-mini-tiles four">
				<div><div class="tg-label">Facturado (neto sin IVA)</div><b>${this.cur(c.total, true)}</b><div class="tg-muted">${c.filas.length} categorías · ${c.n80} hacen el 80%</div></div>
				<div><div class="tg-label">Utilidad bruta</div><b class="tg-green">${this.cur(c.utilidad, true)}</b><div class="tg-muted">${c.n80_utilidad} categoría(s) aportan el 80%</div></div>
				<div><div class="tg-label">Margen sobre la venta</div><b>${this.pct(c.margen)}</b><div class="tg-muted">equivale a ${this.pct(c.margen_costo)} sobre el costo</div></div>
				<div><div class="tg-label">Categoría líder</div><b>${lider ? this.esc(lider.grupo) : "—"}</b><div class="tg-muted">${lider ? this.cur(lider.venta, true) + " · " + this.pct(c.total ? (100 * lider.venta) / c.total : 0, 0) + " de la venta" : ""}</div></div>
			</div>
			<div class="tg-cat-layout">
				<div class="tg-donut-wrap col">${this.donut(c.filas.slice(0, 8).map((x) => ({ l: x.grupo, v: x.venta, drill: { vista: "ventas", grupo: x.grupo } })))}
					<div class="tg-legend-col">${c.filas.slice(0, 8).map((x, i) => `<div><i style="background:${TG_PALETA[i]}"></i>${this.esc(x.grupo)} <b>${this.pct(c.total ? (100 * x.venta) / c.total : 0)}</b></div>`).join("")}</div></div>
				<table class="tg-table"><thead><tr><th>#</th><th>Categoría</th><th>Facturado vs utilidad</th><th>Facturado</th><th>Utilidad</th><th>Margen</th><th>Rotación</th><th>vs ant.</th><th>% acum.</th></tr></thead><tbody>
				${c.filas.map((x, i) => `<tr class="tg-drill" ${this.dr({ vista: "ventas", grupo: x.grupo }).replace('class="tg-drill" ', "")}>
					<td>${i + 1}</td><td><b>${this.esc(x.grupo)}</b></td>
					<td class="w"><div class="tg-hb"><span style="width:${(Math.max(x.venta, 0) / max) * 100}%"></span></div><div class="tg-hb g"><span style="width:${(Math.max(x.utilidad, 0) / max) * 100}%"></span></div></td>
					<td>${this.cur(x.venta, true)}</td><td>${this.cur(x.utilidad, true)}</td>
					<td class="${flt(x.margen) < d.config.margen_minimo ? "tg-down" : "tg-up"}">${this.pct(x.margen)}${flt(x.margen) < d.config.margen_minimo ? ' <span class="tg-pill warn">bajo</span>' : ""}</td>
					<td>${x.rotacion > 0 ? x.rotacion + " d" : "—"}</td><td>${x.nuevo ? '<span class="tg-muted">nuevo</span>' : this.var(x.var)}</td><td>${this.pct(x.acum, 0)}</td></tr>`).join("")}
				</tbody></table>
			</div>`;
	}

	// ------------------------------------------------------------ 13. sedes / listas
	tabla_resumen(filas, campo, drillKey) {
		return `<table class="tg-table"><thead><tr><th></th><th>Venta</th><th>Costo</th><th>Utilidad</th><th>Margen</th></tr></thead><tbody>
			${filas.map((f) => `<tr class="tg-drill" ${this.dr({ vista: "ventas", [drillKey]: f[campo] }).replace('class="tg-drill" ', "")}><td><b>${this.esc(f[campo])}</b></td><td>${this.cur(f.venta, true)}</td><td>${this.cur(f.costo, true)}</td><td>${this.cur(f.utilidad, true)}</td><td class="${f.utilidad >= 0 ? "tg-up" : "tg-down"}">${f.utilidad >= 0 ? "▲" : "▼"} ${this.pct(f.margen)}</td></tr>`).join("")}
		</tbody></table>`;
	}
	s_sedes(d) { return this.titulo(`${this.icon("building")} Venta y costo por sede`, "Neto de notas crédito · sin IVA") + this.tabla_resumen(d.sedes_tabla, "sede", "sede"); }
	s_listas(d) {
		return this.titulo(`${this.icon("tag")} Venta por lista de precios`, "Según la lista asignada al cliente de cada factura") +
			`<div class="tg-stackbar lg">${d.listas.map((l, i) => `<span style="width:${Math.max(flt(l.pct), 0)}%;background:${TG_PALETA[i]}" title="${this.esc(l.lista)}">${flt(l.pct) > 9 ? this.pct(l.pct, 0) : ""}</span>`).join("")}</div>` +
			this.tabla_resumen(d.listas, "lista", "lista");
	}

	// ------------------------------------------------------------ 14. rentabilidad
	s_rentabilidad(d) {
		const r = d.rentabilidad;
		const u = r.umbral;
		this.tablas_export.prod_bajo = { titulo: "Productos bajo margen", cols: ["Artículo", "Descripción", "Unidades", "Venta", "Utilidad", "Margen %"], rows: r.productos.map((x) => [x.item, x.nombre, x.qty, x.venta, x.utilidad, x.margen]) };
		this.tablas_export.fac_bajo = { titulo: "Facturas bajo margen", cols: ["Factura", "Cliente", "Venta", "Utilidad", "Margen %"], rows: r.facturas.map((x) => [x.factura, x.cliente, x.venta, x.utilidad, x.margen]) };
		this.tablas_export.cli_bajo = { titulo: "Clientes bajo margen", cols: ["Cliente", "Nombre", "Venta", "Utilidad", "Margen %"], rows: r.clientes.map((x) => [x.cliente, x.nombre, x.venta, x.utilidad, x.margen]) };
		const tabla = (titulo, key, filas, render) => `<div class="tg-sub-card"><div class="tg-title sm"><b>${titulo}</b><button class="tg-btn" data-export="${key}">Exportar</button></div>
			<div class="tg-scroll"><table class="tg-table compact"><tbody>${filas.map(render).join("") || `<tr><td class="tg-muted">Nada bajo el umbral 🎉</td></tr>`}</tbody></table></div></div>`;
		const m = r.matriz, mn = r.matriz_n;
		const cuad = (k, emoji, t, sub) => `<div class="tg-quad ${k}"><div><b>${emoji} ${t}</b> <span class="tg-big2">${mn[k] || 0}</span></div><div class="tg-muted">${sub}</div><div class="tg-quad-items">${(m[k] || []).map((x) => `<span class="tg-drill" ${this.dr({ vista: "ventas", item: x.item }).replace('class="tg-drill" ', "")}>${this.esc(x.nombre)}</span>`).join("")}</div></div>`;
		const f = r.fugas;
		return this.titulo("Inteligencia de rentabilidad", `Según el período · utilidad sobre la venta · margen mínimo ${this.pct(u, 2)} (se cambia en Configuración Tablero)`) +
			`<div class="tg-mini-tiles four">
				<div class="tg-drill" ${this.dr({ vista: "ventas", nivel: "Factura" }).replace('class="tg-drill" ', "")}><div class="tg-label">Margen del rango</div><b>${this.pct(r.margen)}</b><div class="tg-muted">${this.cur(r.utilidad, true)} utilidad</div></div>
				<div class="tg-drill" ${this.dr({ vista: "ventas", nivel: "Artículo", margen_max: u }).replace('class="tg-drill" ', "")}><div class="tg-label">Productos bajo umbral</div><b class="tg-amber">${r.productos_bajo}</b><div class="tg-muted">de ${r.productos_total} vendidos</div></div>
				<div class="tg-drill" ${this.dr({ vista: "ventas", nivel: "Factura", margen_max: u }).replace('class="tg-drill" ', "")}><div class="tg-label">Facturas bajo umbral</div><b class="tg-amber">${r.facturas_bajo}</b><div class="tg-muted">de ${r.facturas_total} del período</div></div>
				<div><div class="tg-label">Utilidad en esas facturas</div><b class="${r.utilidad_bajo < 0 ? "tg-down" : ""}">${this.cur(r.utilidad_bajo, true)}</b></div>
			</div>
			<div class="tg-grid-3 tg-nogap">
				${tabla(`📦 Productos con margen &lt; ${this.pct(u, 2)}`, "prod_bajo", r.productos, (x) => `<tr class="tg-drill" ${this.dr({ vista: "ventas", item: x.item }).replace('class="tg-drill" ', "")}><td><b class="tg-ellipsis">${this.esc(x.nombre)}</b><div class="tg-muted">${this.esc(x.item)} · ${this.num(x.qty)} und</div></td><td>${this.cur(x.venta, true)}</td><td class="tg-down">${this.pct(x.margen)}</td></tr>`)}
				${tabla(`🧾 Facturas con margen &lt; ${this.pct(u, 2)}`, "fac_bajo", r.facturas, (x) => `<tr class="tg-drill" ${this.dr({ vista: "ventas", factura: x.factura, nivel: "Línea" }).replace('class="tg-drill" ', "")}><td><b>${this.esc(x.factura)}</b><div class="tg-muted tg-ellipsis">${this.esc(x.cliente)}</div></td><td>${this.cur(x.venta, true)}</td><td class="tg-down">${this.pct(x.margen)}</td></tr>`)}
				${tabla(`👥 Clientes con margen &lt; ${this.pct(u, 2)}`, "cli_bajo", r.clientes, (x) => `<tr class="tg-drill" ${this.dr({ vista: "ventas", cliente: x.cliente }).replace('class="tg-drill" ', "")}><td><b class="tg-ellipsis">${this.esc(x.nombre)}</b></td><td>${this.cur(x.venta, true)}</td><td class="tg-down">${this.pct(x.margen)}</td></tr>`)}
			</div>
			<div class="tg-grid-2 tg-nogap">
				<div class="tg-sub-card"><div class="tg-title sm"><b>Dónde está la utilidad</b><span class="tg-muted">top del período</span></div>
					<div class="tg-grid-2 tg-nogap">
						<div>${r.top_productos.map((x) => `<div class="tg-hrow tg-drill" ${this.dr({ vista: "ventas", item: x.item }).replace('class="tg-drill" ', "")}><div class="n tg-ellipsis">${this.esc(x.nombre)}</div><div class="v tg-green">${this.cur(x.utilidad)}</div></div>`).join("")}</div>
						<div>${r.top_clientes.map((x) => `<div class="tg-hrow tg-drill" ${this.dr({ vista: "ventas", cliente: x.cliente }).replace('class="tg-drill" ', "")}><div class="n tg-ellipsis">${this.esc(x.nombre)}</div><div class="v tg-green">${this.cur(x.utilidad)}</div></div>`).join("")}</div>
					</div></div>
				<div class="tg-sub-card"><div class="tg-title sm"><b>Matriz rotación × margen</b><span class="tg-muted">cortes en la mediana: ${this.num(m.corte_qty)} und · ${this.pct(m.corte_margen)}</span></div>
					<div class="tg-quads">${cuad("estrella", "⭐", "Estrella", "Alta rotación · alto margen")}${cuad("volumen", "🐄", "Volumen", "Alta rotación · bajo margen")}${cuad("nicho", "❓", "Nicho", "Baja rotación · alto margen")}${cuad("problema", "⚠️", "Problema", "Baja rotación · bajo margen")}</div></div>
			</div>
			<div class="tg-sub-card"><div class="tg-title sm"><b>Fugas de margen</b><span class="tg-muted">ventas con pérdida · productos sin costo · descuentos altos (≥ ${this.pct(d.config.descuento_alto, 0)})</span></div>
				<div class="tg-grid-3 tg-nogap">
					<div><div class="tg-label">🔴 Ventas con pérdida (${f.perdida.length})</div>${f.perdida.slice(0, 6).map((x) => `<div class="tg-chip-row tg-drill" ${this.dr({ vista: "ventas", factura: x.factura, nivel: "Línea" }).replace('class="tg-drill" ', "")}>${this.esc(x.factura)} · <b class="tg-down">${this.pct(x.margen)}</b> <span class="tg-muted">${this.esc(x.cliente)}</span></div>`).join("") || '<div class="tg-muted">Ninguna</div>'}</div>
					<div><div class="tg-label">⚪ Productos sin costo (${f.sin_costo.length})</div>${f.sin_costo.slice(0, 6).map((x) => `<div class="tg-chip-row tg-drill" ${this.dr({ vista: "ventas", item: x.item, sin_costo: 1 }).replace('class="tg-drill" ', "")}>${this.esc(x.nombre)} <span class="tg-muted">${this.num(x.qty)} und · ${this.cur(x.venta, true)}</span></div>`).join("") || '<div class="tg-muted">Ninguno</div>'}</div>
					<div><div class="tg-label">🏷️ Descuentos altos (${f.descuentos.length})</div>${f.descuentos.slice(0, 6).map((x) => `<div class="tg-chip-row tg-drill" ${this.dr({ vista: "ventas", factura: x.factura, nivel: "Línea" }).replace('class="tg-drill" ', "")}>${this.esc(x.factura)} · <b>${this.pct(x.descuento, 0)}</b> <span class="tg-muted">${this.esc(x.nombre)}</span></div>`).join("") || '<div class="tg-muted">Ninguno</div>'}</div>
				</div></div>`;
	}

	// ------------------------------------------------------------ 15. cartera por edades
	s_edades(d) {
		const e = d.edades;
		const max = Math.max(...e.buckets.map((b) => b.valor), 1);
		const col = ["var(--tg-green)", "var(--tg-amber)", "#f97316", "var(--tg-red)", "#991b1b"];
		return this.titulo("Cartera por edades", `DSO ${e.dso === null ? "—" : e.dso + " días"} · días por vencimiento`) +
			e.buckets.map((b, i) => `<div class="tg-hrow tg-drill" ${this.dr({ vista: "cxc", edad: b.key }).replace('class="tg-drill" ', "")}><div class="n">${b.label}</div><div class="b"><div class="solid" style="width:${(b.valor / max) * 100}%;background:${col[i]}"></div></div><div class="v">${this.cur(b.valor, true)}</div></div>`).join("") +
			`<div class="tg-two tg-top">
				<div class="tg-drill" ${this.dr({ vista: "cxc" }).replace('class="tg-drill" ', "")}><div class="tg-label">Cartera total</div><b>${this.cur(e.total, true)}</b></div>
				<div><div class="tg-label">DSO (días de cobro)</div><b>${e.dso === null ? "—" : e.dso + " días"}</b><div class="tg-muted">saldo / ventas a crédito de 90 días</div></div>
			</div>`;
	}

	// ------------------------------------------------------------ 16. flujo de caja proyectado
	s_flujo(d) {
		const f = d.flujo;
		const lado = (rows, vista, titulo, cls) => `<div class="tg-flow ${cls}"><div class="tg-label">${titulo}</div>
			${rows.map((b) => `<div class="tg-flow-row tg-drill" ${this.dr({ vista, bucket: b.key }).replace('class="tg-drill" ', "")}><span>${b.key === "vencido" ? "🔴 " : ""}${b.label}</span><b>${this.cur(b.valor, true)}</b><small>${b.docs} doc. →</small></div>`).join("")}</div>`;
		return this.titulo("Flujo de caja proyectado", "Por cobrar (CxC) vs por pagar (CxP) según el vencimiento real de cada documento · toca un valor para ver los documentos") +
			`<div class="tg-grid-2 tg-nogap">${lado(f.cxc, "cxc", "⬇ Entradas · por cobrar", "in")}${lado(f.cxp, "cxp", "⬆ Salidas · por pagar", "out")}</div>
			<div class="tg-mini-tiles">
				<div class="tg-drill" ${this.dr({ vista: "cxc" }).replace('class="tg-drill" ', "")}><div class="tg-label">Total CxC</div><b class="tg-green">${this.cur(f.total_cxc, true)}</b></div>
				<div class="tg-drill" ${this.dr({ vista: "cxp" }).replace('class="tg-drill" ', "")}><div class="tg-label">Total CxP</div><b class="tg-down">${this.cur(f.total_cxp, true)}</b></div>
				<div class="tg-drill" ${this.dr({ vista: "caja" }).replace('class="tg-drill" ', "")}><div class="tg-label">Neto proyectado</div><b class="${f.neto >= 0 ? "tg-green" : "tg-down"}">${this.cur(f.neto, true)}</b><div class="tg-muted">ver caja día a día →</div></div>
			</div>`;
	}

	// ------------------------------------------------------------ 17. alertas / cartera top
	s_alertas(d) {
		return this.titulo("Alertas de inventario", "Vendidos en los últimos 90 días y hoy sin stock o con 2 o menos") +
			(d.alertas.map((a) => `<a class="tg-alert ${a.tipo}" href="/app/item/${encodeURIComponent(a.item)}"><span>${a.tipo === "sin_stock" ? "⛔" : "⚠"}</span><div><b>${a.tipo === "sin_stock" ? "Sin stock" : "Stock bajo"}: ${this.esc(a.nombre)}</b><div class="tg-muted">${a.tipo === "sin_stock" ? "Referencia " + this.esc(a.item) : "Solo " + this.num(a.qty) + " disponible(s)"}</div></div></a>`).join("") || `<div class="tg-muted">Sin alertas 👌</div>`);
	}
	s_cartera_top(d) {
		return this.titulo("Cartera pendiente", "Top 5 por antigüedad", `<a class="tg-link tg-drill" ${this.dr({ vista: "cxc", solo_vencido: 1 }).replace('class="tg-drill" ', "")}>Ver toda →</a>`) +
			`<table class="tg-table"><thead><tr><th>Cliente</th><th>Documento</th><th>Saldo</th><th>Días</th></tr></thead><tbody>
			${d.cartera_top.map((c) => `<tr><td>${this.esc(c.cliente)}</td><td><a href="/app/${frappe.router.slug(c.tipo)}/${encodeURIComponent(c.documento)}">${this.esc(c.documento)}</a></td><td>${this.cur(c.saldo, true)}</td><td class="tg-down">${c.dias} d</td></tr>`).join("") || `<tr><td colspan="4" class="tg-muted">Nada vencido</td></tr>`}
			</tbody></table>`;
	}
}
