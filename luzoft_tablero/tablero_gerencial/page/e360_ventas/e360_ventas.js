// Executive 360 · Ventas — "Mi tablero" del vendedor.
frappe.pages["e360-ventas"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Ventas", single_column: true });
	wrapper.tablero = new E360Ventas(page);
};
frappe.pages["e360-ventas"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};

class E360Ventas extends E360Base {
	constructor(page) {
		super(page, {
			metodo: "luzoft_tablero.api_ventas.get_ventas",
			periodos: [["hoy", "Hoy"], ["7d", "Semana"], ["mes", "Mes actual"], ["mes_ant", "Mes anterior"], ["anio", "Año"], ["custom", "Personalizado"]],
		});
		this.vendedor = "";
		this.lista = "";
		this.$root.on("change", ".tg-vendedor", (e) => { this.vendedor = e.target.value; this.vistas = {}; this.cargar(); });
		this.$root.on("click", "[data-lista]", (e) => {
			const l = $(e.currentTarget).data("lista");
			this.lista = this.lista === l ? "" : l;
			this.cargar();
		});
		this.$root.on("click", ".tg-close-llegaron", () => this.$root.find(".e360-toast").remove());
		this.cargar();
	}
	args() {
		const [desde, hasta] = this.rango();
		return { desde, hasta, vendedor: this.vendedor, lista: this.lista };
	}
	drill_base() {
		const d = this.data || {};
		const f = {};
		if (d.vendedor && d.vendedor !== "__todos__") f.vendedor = d.vendedor;
		if (this.lista) f.lista = this.lista;
		return f;
	}
	color_lista(l) {
		let h = 0;
		for (const ch of String(l || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
		return TG_PALETA[h % TG_PALETA.length];
	}
	pill_lista(l) { return l ? `<span class="v-pill" style="--c:${this.color_lista(l)}">${this.esc(l)}</span>` : ""; }
	nombre_vendedor() {
		const v = this.data.vendedor;
		return v === "__todos__" ? "Todo el equipo" : v;
	}

	render() {
		const d = this.data;
		const [desde, hasta] = this.rango();
		const sel = d.gerente
			? `<select class="tg-sede tg-vendedor"><option value="__todos__" ${d.vendedor === "__todos__" ? "selected" : ""}>Todo el equipo</option>${d.vendedores
					.map((v) => `<option ${v === d.vendedor ? "selected" : ""}>${this.esc(v)}</option>`).join("")}</select>`
			: "";
		if (d.sin_vendedor) {
			return this.pintar(this.encabezado("Mi tablero de ventas", "", sel) +
				`<div class="tg-card tg-empty">Tu usuario no está ligado a ningún vendedor.<br>
				Pídele al administrador que en la ficha del <b>Vendedor</b> llene el campo <b>Usuario (Executive 360)</b>.</div>`);
		}
		const k = d.kpis;
		const chips = `<div class="e360-chips">
			<span ${this.dr({ vista: "cotizaciones", convertida: "No" })}>🔥 Para cerrar <b>${d.para_cerrar.frescas}</b></span>
			<span ${this.dr({ vista: "cxc", solo_vencido: 1 })}>💳 Te deben <b>${d.te_deben.clientes}</b></span>
			<span>🔁 Por recomprar <b>${d.recomprar.n}</b></span>
			${this.lista ? `<span class="on" data-lista="${this.esc(this.lista)}">Categoría: ${this.esc(this.lista)} ✕</span>` : ""}
		</div>`;
		const toast = d.llegaron.length
			? `<div class="e360-toast"><div class="tg-title sm"><b>📦 Llegó lo que esperaba tu cliente</b><button class="tg-btn tg-close-llegaron">✕</button></div>
				<div class="tg-muted">${d.llegaron.length} cotizaciones por cerrar · ${this.cur(d.llegaron.reduce((a, x) => a + x.monto, 0))} en juego</div>
				${d.llegaron.slice(0, 4).map((x) => `<div class="e360-toast-row"><div><b>${this.esc(x.item)}</b><div class="tg-muted">${this.esc(x.cliente)} · ${this.link("Quotation", x.cotizacion)}</div></div>
					<div class="r"><span class="tg-pill ok">×${this.num(x.llegaron)} llegaron</span><div class="tg-muted">${this.dias_txt(x.dias)}</div><b>${this.cur(x.monto)}</b></div></div>`).join("")}
				<div class="tg-muted">Llama hoy: el cliente ya puede recibirlo.</div></div>`
			: "";
		const alerta = k.meta
			? `<div class="e360-alert ${flt(k.pct_proyeccion) >= 100 ? "ok" : "bad"}">${flt(k.pct_proyeccion) >= 100 ? "✅" : "⚠"} Al ritmo de hoy cerrarías en <b>${this.cur(k.proyeccion)}</b> — el ${this.pct(k.pct_proyeccion, 0)} de la meta. Vienes a ${this.cur(k.ritmo)} por día y necesitas ${this.cur(k.necesita)} diarios en los ${k.quedan} días que quedan.</div>`
			: `<div class="e360-alert">No hay meta cargada para este mes. ${frappe.user.has_role("System Manager") || d.gerente ? `<a class="tg-link" href="/app/meta-tablero/new">Definir meta</a>` : "Pídela a tu gerente."}</div>`;
		this.pintar(
			this.encabezado(`Mi tablero · ${this.esc(this.nombre_vendedor())}`,
				`${this.fecha(desde)} → ${this.fecha(hasta)}`,
				sel + `<button class="tg-btn tg-drill" ${this.da({ vista: "ventas", nivel: "Cliente" })}>Comparativo de clientes</button><a class="tg-btn" href="/app/executive-360">Executive 360</a>`) +
			chips + toast +
			`<div class="tg-kpis4">
				<div class="tg-card tg-drill" ${this.da({ vista: "ventas", nivel: "Factura" })}><div class="tg-label">Ventas del período</div><div class="tg-big">${this.cur(k.venta, true)}</div><div class="tg-muted">${this.num(k.facturas)} facturas · ticket ${this.cur(k.ticket)}</div></div>
				<div class="tg-card"><div class="tg-label">Meta del mes</div><div class="tg-big tg-amber">${k.meta ? this.pct(k.pct_meta, 0) : "—"}</div>
					<div class="tg-bar1 m"><span style="width:${Math.min(flt(k.pct_meta), 100)}%"></span></div><div class="tg-muted">${k.meta ? `faltan ${this.cur(k.falta)} de ${this.cur(k.meta)}` : "sin meta"}</div></div>
				<div class="tg-card"><div class="tg-label">Tu ritmo</div><div class="tg-big">${this.cur(k.ritmo)}<small>/día</small></div><div class="${k.ritmo >= k.necesita ? "tg-up" : "tg-down"}">${k.meta ? `necesitas ${this.cur(k.necesita)}/día` : ""}</div></div>
				<div class="tg-card tg-drill" ${this.da({ vista: "cxc", solo_vencido: 1 })}><div class="tg-label">Te deben</div><div class="tg-big tg-down">${this.cur(k.te_deben)}</div><div class="tg-muted">${k.te_deben_clientes} clientes vencidos</div></div>
			</div>` +
			alerta +
			`<section data-s="carrera"></section>
			<section data-s="comision"></section>
			<div class="tg-grid-3"><section data-s="para_cerrar"></section><section data-s="te_deben"></section><section data-s="recomprar"></section></div>
			<div class="tg-grid-2"><section data-s="pipeline"></section><section data-s="posicion"></section></div>
			<div class="tg-grid-2"><section data-s="top_clientes"></section><section data-s="top_productos"></section></div>
			<section data-s="categorias"></section>
			<section data-s="mejores"></section>
			<section data-s="recuperar"></section>
			<div class="tg-foot">Venta = sin IVA y neta de notas crédito · toca cualquier cifra para ver de dónde sale</div>`
		);
	}

	s_carrera(d) {
		const c = d.carrera;
		const pct = c.meta ? (100 * c.llevas) / c.meta : 0;
		return this.titulo("Carrera contra la meta", `${d.kpis.quedan} días restantes`) +
			`<div class="e360-carrera">
				<div class="l">${this.ring(pct, "var(--tg-blue)", 120)}
					<div><div><i class="dot b"></i> Llevas <b>${this.cur(c.llevas)}</b></div><div><i class="dot w"></i> Meta <b>${c.meta ? this.cur(c.meta) : "—"}</b></div><div><i class="dot g"></i> Cerrarías en <b class="tg-green">${this.cur(c.proyeccion)}</b></div></div></div>
				<div class="r">${this.linea_meta({ dias_mes: c.dias_mes, real: c.real, meta: c.meta, proyeccion: c.proyeccion, hoy: c.hoy })}</div>
			</div>
			${c.vs_ideal !== null ? `<div class="tg-muted">La línea gris es el ritmo que había que llevar. Vas <b class="${c.vs_ideal >= 0 ? "tg-up" : "tg-down"}">${this.cur(Math.abs(c.vs_ideal))} ${c.vs_ideal >= 0 ? "por encima" : "por debajo"}</b> de donde deberías estar hoy.</div>` : ""}`;
	}
	s_para_cerrar(d) {
		const p = d.para_cerrar;
		return this.titulo("Para cerrar ya", `frescas (≤ 30 días) · ${p.frescas} de ${p.total}`, `<a class="tg-link tg-drill" ${this.da({ vista: "cotizaciones", convertida: "No" })}>Ver →</a>`) +
			(p.top.map((q) => `<div class="tg-li"><span class="tg-rank">🔥</span><div><b>${this.link("Quotation", q.name)}</b><div class="tg-muted tg-ellipsis">${this.esc(q.cliente)}</div></div><div class="r"><b>${this.cur(q.monto)}</b><div class="tg-muted">${q.dias} d</div></div></div>`).join("") || this.vacio("Sin cotizaciones abiertas recientes.")) +
			(p.top.length ? `<div class="tg-muted tg-top">Las ${p.top.length} más grandes suman ${this.cur(p.top_suma)}.</div>` : "");
	}
	s_te_deben(d) {
		const t = d.te_deben;
		let alerta = "";
		if (t.alerta) alerta += `⚠ <b>${this.esc(t.alerta.nombre)}</b> te debe ${this.cur(t.alerta.saldo)} y te compró ${this.cur(t.alerta.compro)} en el período: es la venta que puedes perder. `;
		if (t.mas_viejo && t.mas_viejo.dias > 90) alerta += `<b>${this.esc(t.mas_viejo.nombre)}</b> lleva ${t.mas_viejo.dias} días.`;
		return this.titulo("Te deben", `${this.cur(t.total)} · ${t.clientes} clientes`) +
			(t.top.map((c) => `<div class="tg-li tg-drill" ${this.da({ vista: "cxc", cliente: c.cliente, solo_vencido: 1 })}><span class="tg-rank">💳</span><div><b class="tg-ellipsis">${this.esc(c.nombre)}</b><div class="tg-muted">${c.docs} doc.</div></div><div class="r"><b>${this.cur(c.saldo)}</b><div class="${c.dias > 60 ? "tg-down" : "tg-muted"}">${c.dias} d</div></div></div>`).join("") || this.vacio("Nadie te debe vencido 🎉")) +
			(alerta ? `<div class="e360-alert bad sm">${alerta}</div>` : "");
	}
	s_recomprar(d) {
		const r = d.recomprar;
		return this.titulo("Por recomprar", `${r.n} clientes`) +
			(r.top.map((c) => `<div class="tg-li tg-drill" ${this.da({ vista: "ventas", cliente: c.cliente, desde: frappe.datetime.add_days(frappe.datetime.get_today(), -365) })}><span class="tg-rank">🔁</span><div><b class="tg-ellipsis">${this.esc(c.nombre)}</b><div class="tg-muted">compraba cada ${c.ritmo} d</div></div><div class="r"><b>${this.cur(c.mensual)}</b><div class="tg-down">${c.sin_comprar} d sin comprar</div></div></div>`).join("") || this.vacio("Todos tus clientes frecuentes están al día.")) +
			(r.top.length ? `<div class="tg-muted tg-top">Compraban cada pocos días y ya pasaron del doble de su ritmo. Una llamada hoy cuesta menos que buscar un cliente nuevo.</div>` : "");
	}
	s_pipeline(d) {
		const p = d.pipeline;
		const col = ["var(--tg-green)", "var(--tg-blue)", "var(--tg-amber)", "var(--tg-red)"];
		const tot = p.buckets.reduce((a, b) => a + b.n, 0) || 1;
		return this.titulo("Salud de tu pipeline", `${p.n} cotizaciones abiertas · ${this.cur(p.total)}`) +
			`<div class="tg-stackbar lg">${p.buckets.map((b, i) => `<span style="width:${(100 * b.n) / tot}%;background:${col[i]}">${b.n || ""}</span>`).join("")}</div>` +
			p.buckets.map((b, i) => `<div class="tg-hrow"><div class="n"><i class="dot" style="background:${col[i]}"></i> ${b.key} días</div><div class="b"></div><div class="v">${b.n} · ${this.cur(b.monto)}</div></div>`).join("") +
			(p.n_viejas ? `<div class="e360-alert bad sm">🚨 ${p.n_viejas} de tus ${p.n} cotizaciones (${this.pct(p.pct_viejas, 0)}) llevan más de un mes quietas, por ${this.cur(p.viejas)}. Tu pipeline real son las frescas: ${this.cur(p.frescas)}. Depurarlas hace que la proyección deje de mentir.</div>` : "");
	}
	s_posicion(d) {
		const p = d.posicion;
		return this.titulo("Tu posición", p.posicion ? `${p.posicion}° de ${p.total}` : "") +
			p.ranking.map((r, i) => `<div class="tg-li ${r.yo ? "e360-yo" : ""}"><span class="tg-rank">${i + 1}°</span><div><b>${r.yo ? "TÚ" : this.esc(r.vendedor)}</b></div><div class="r">${r.venta === null ? '<span class="tg-muted">—</span>' : `<b>${this.cur(r.venta)}</b>`}</div></div>`).join("") +
			`<div class="tg-mini-tiles one tg-drill" ${this.da({ vista: "cotizaciones" })}><div><div class="tg-label">📊 Tu conversión</div><b>${this.pct(p.conversion, 0)}</b><div class="tg-muted">${p.convertidas} de ${p.cotizaciones} cotizaciones cerradas</div></div></div>` +
			(p.brecha !== null && p.brecha > 0 ? `<div class="tg-muted tg-top">Te separan <b>${this.cur(p.brecha)}</b> del puesto de arriba — una sola de tus cotizaciones grandes te pasa.</div>` : "");
	}
	s_top_clientes(d) {
		const t = d.top_clientes;
		return this.titulo("Tus clientes", `top 10 de ${t.n}`) +
			this.barras_h(t.filas.map((f) => ({ ...f, label: f.nombre, valor: f.venta })), { drill: (f) => ({ vista: "ventas", cliente: f.id }), fmt: (v, f) => `${this.cur(v, true)} <span class="tg-muted">${this.pct(f.pct)}</span>` }) +
			(t.n ? `<div class="tg-muted tg-top">Los ${t.filas.length} primeros son ${this.pct(t.pct_top, 0)} de tu venta. ${t.max_pct < 20 ? `Ninguno pasa del ${Math.ceil(t.max_pct)}%: no dependes de un solo cliente.` : `Ojo: uno solo pesa ${this.pct(t.max_pct, 0)}.`}</div>` : this.vacio("Sin ventas en el período."));
	}
	s_top_productos(d) {
		const t = d.top_productos;
		const f0 = t.filas[0];
		return this.titulo("Tus productos", "top 10") +
			this.barras_h(t.filas.map((f) => ({ ...f, label: f.nombre || f.id, valor: f.venta, color: "var(--tg-purple)" })),
				{ drill: (f) => ({ vista: "ventas", item: f.id }), fmt: (v, f) => `${this.cur(v, true)} <span class="tg-muted">${this.num(f.qty)} und</span>` }) +
			(f0 ? `<div class="tg-muted tg-top"><b>${this.esc(f0.nombre || f0.id)}</b> ${flt(f0.pct) < 20 ? "solo es" : "es"} el ${this.pct(f0.pct, 0)} de tu venta (${this.num(f0.qty)} und).</div>` : this.vacio("Sin ventas en el período."));
	}
	s_categorias(d) {
		const c = d.categorias;
		if (!c.filas.length) return "";
		const max = Math.max(...c.filas.map((f) => Math.max(f.venta, f.antes)), 1);
		const top = c.filas[0];
		const crecio = [...c.filas].filter((f) => f.var !== null).sort((a, b) => b.var - a.var)[0];
		const clientes = c.filas.reduce((a, f) => a + f.clientes, 0), facturas = c.filas.reduce((a, f) => a + f.facturas, 0);
		return this.titulo("Ventas por categoría de cliente", `${c.filas.length} categorías con venta`) +
			`<div class="v-cat"><div class="v-donut">${this.donut(c.filas.map((f) => ({ l: f.lista, v: f.venta, c: this.color_lista(f.lista) })))}
				<div class="v-donut-c"><small>TOTAL</small><b>${this.cur(c.total)}</b>${this.var(c.var)}</div>
				<div class="tg-muted" style="text-align:center">${clientes} clientes · ${facturas} facturas<br>antes ${this.cur(c.antes)}</div></div>
			<table class="tg-table"><thead><tr><th>Categoría</th><th>Este período vs anterior</th><th>Venta</th><th>% de tu venta</th><th>Cambio</th><th>Mayor cliente</th></tr></thead><tbody>
			${c.filas.map((f) => `<tr class="${this.lista === f.lista ? "e360-sel" : ""}" data-lista="${this.esc(f.lista)}" style="cursor:pointer">
				<td><b><i class="dot" style="background:${this.color_lista(f.lista)}"></i> ${this.esc(f.lista)}</b><div class="tg-muted">${f.clientes} clientes · ${f.facturas} facturas${f.nc ? ` · ${f.nc} NC` : ""}</div></td>
				<td class="w"><div class="tg-hb"><span style="width:${(Math.max(f.venta, 0) / max) * 100}%;background:${this.color_lista(f.lista)}"></span></div><div class="tg-hb"><span style="width:${(Math.max(f.antes, 0) / max) * 100}%;background:var(--tg-muted)"></span></div></td>
				<td><b>${this.cur(f.venta)}</b><div class="tg-muted">antes ${this.cur(f.antes)}</div></td><td>${this.pct(f.pct)}</td><td>${this.var(f.var)}</td>
				<td>${this.esc(f.mayor || "—")}<div class="tg-muted">${this.pct(f.mayor_pct, 0)} de la categoría</div></td></tr>`).join("")}
			</tbody></table></div>
			<div class="tg-muted tg-top"><b>${this.esc(top.lista)}</b> es el ${this.pct(top.pct)} de tu venta.${crecio && crecio.var > 0 ? ` Lo que más creció: <b>${this.esc(crecio.lista)}</b> (${this.var(crecio.var)} vs. el período anterior).` : ""} Clic en una categoría para ver solo esa en todo el tablero.</div>`;
	}
	s_mejores(d) {
		const m = d.mejores;
		this.tablas_export.mejores = { titulo: "Mejores clientes", cols: ["Cliente", "Lista", "Facturas", "NC", "Vendido", "Devoluciones", "Venta neta", "% venta", "Última compra"],
			rows: m.filas.map((f) => [f.nombre, f.lista, f.facturas, f.nc, f.vendido, f.devoluciones, f.neto, f.pct, f.ultima]) };
		const pg = this.paginar("mejores", m.filas, 10);
		const hoy = frappe.datetime.get_today();
		return this.titulo("Mejores clientes en el período", "Valores sin IVA · devoluciones ya restadas", `<button class="tg-btn" data-export="mejores">Exportar</button>`) +
			`<table class="tg-table"><thead><tr><th>#</th><th>Cliente</th><th>Lista</th><th>Facturas</th><th>Vendido</th><th>Devoluciones</th><th>Venta neta · peso</th><th>Última compra</th></tr></thead><tbody>
			${pg.filas.map((f) => { const n = m.filas.indexOf(f) + 1; const dias = f.ultima ? frappe.datetime.get_diff(hoy, f.ultima) : null; const maxp = Math.max(...m.filas.map((x) => x.pct || 0), 1);
				return `<tr class="tg-drill" ${this.da({ vista: "ventas", cliente: f.cliente })}><td><span class="v-rank r${n <= 3 ? n : 0}">${n}</span></td>
				<td><span class="tg-av" style="color:${this.color_lista(f.nombre)};background:color-mix(in srgb, ${this.color_lista(f.nombre)} 16%, transparent)">${this.iniciales(f.nombre)}</span><b>${this.esc(f.nombre)}</b></td><td>${this.pill_lista(f.lista)}</td>
				<td><b>${f.facturas}</b>${f.nc ? ` <span class="e360-badge r">${f.nc} NC</span>` : ""}</td>
				<td>${this.cur(f.vendido)}</td><td class="${f.devoluciones < 0 ? "tg-down" : ""}">${f.devoluciones ? this.cur(f.devoluciones) : "—"}</td>
				<td class="v-peso"><div><b class="tg-green">${this.cur(f.neto)}</b><span class="tg-muted">${this.pct(f.pct)}</span></div><div class="tg-hb"><span style="width:${(100 * flt(f.pct)) / maxp}%;background:${this.color_lista(f.nombre)}"></span></div></td>
				<td>${f.ultima ? `${this.fecha(f.ultima)} <span class="e360-badge g">${this.dias_txt(dias)}</span>` : "—"}</td></tr>`; }).join("") || `<tr><td colspan="8" class="tg-muted">Sin ventas en el período.</td></tr>`}
			</tbody><tfoot><tr><td></td><td>Total · ${m.filas.length} clientes</td><td></td><td>${m.facturas}</td><td>${this.cur(m.vendido)}</td><td>${this.cur(m.devoluciones)}</td><td>${this.cur(m.total)}</td><td></td></tr></tfoot></table>${pg.pie}`;
	}
	s_recuperar(d) {
		const r = d.recuperar;
		const orden = this.vistas.orden_recuperar || "mensual";
		const filas = [...r.filas].sort((a, b) => (orden === "mensual" ? b.mensual - a.mensual : b.sin_comprar - a.sin_comprar));
		const pg = this.paginar("recuperar", filas, 10);
		const s = r.resumen;
		const tb = s.b60 + s.b180 || 1;
		const spark = (v) => { const mx = Math.max(...v, 1); return `<span class="v-spark">${v.map((x) => `<i style="height:${x ? Math.max((x / mx) * 100, 8) : 0}%"></i>`).join("")}</span>`; };
		const anio = (f) => { const mx = Math.max(f.anio_ant, f.anio_act, 1); return `<div class="v-anio"><small>${r.anio - 1}</small><div class="tg-hb"><span style="width:${(100 * f.anio_ant) / mx}%"></span></div><b>${this.cur(f.anio_ant)}</b>
			<small>${r.anio}</small><div class="tg-hb"><span style="width:${(100 * f.anio_act) / mx}%"></span></div><b>${this.cur(f.anio_act)}</b></div>`; };
		const tel = (t) => String(t || "").replace(/[^0-9]/g, "");
		const contacto = (f) => `<div class="v-contact">
			${f.tel ? `<a class="wa" href="https://wa.me/${tel(f.tel).length === 10 ? "57" + tel(f.tel) : tel(f.tel)}" target="_blank" title="WhatsApp" onclick="event.stopPropagation()">${this.icon("message-circle")}</a><a href="tel:${this.esc(f.tel)}" title="Llamar" onclick="event.stopPropagation()">${this.icon("phone")}</a>` : ""}
			${f.email ? `<a href="mailto:${this.esc(f.email)}" title="Correo" onclick="event.stopPropagation()">${this.icon("mail")}</a>` : ""}
			${!f.tel && !f.email ? '<span class="tg-muted">sin datos</span>' : ""}</div>`;
		return this.titulo("Clientes por recuperar", "Te compraron antes y no han comprado en el período · valores sin IVA") +
			`<div class="v-rec-tiles">
				<div class="r"><div class="tg-label">🌙 Venta mensual dormida</div><b class="tg-down">${this.cur(s.dormida)}</b><div class="tg-muted">lo que te compraban al mes los que eran habituales</div></div>
				<div class="b"><div class="tg-label">👥 Clientes sin comprar</div><b class="tg-blue">${s.clientes}</b><div class="tg-muted">ya te compraron antes</div></div>
				<div class="a"><div class="tg-label">⏰ Se salieron de su ritmo</div><b class="tg-amber">${s.fuera_ritmo}</b><div class="tg-muted">llevan 3 veces o más su tiempo normal entre compras</div></div>
				<div><div class="tg-label">Hace cuánto no compran</div><div class="tg-stackbar"><span style="width:${(100 * s.b60) / tb}%;background:var(--tg-amber)"></span><span style="width:${(100 * s.b180) / tb}%;background:var(--tg-red)"></span></div>
					<div class="tg-muted"><i class="dot" style="background:var(--tg-amber)"></i> 60 a 179 días <b>${s.b60}</b> · <i class="dot" style="background:var(--tg-red)"></i> 180 días o más <b>${s.b180}</b></div></div>
			</div>
			<div class="v-orden"><span class="tg-muted">Ordenar por</span><div class="tg-tabs sm"><button data-toggle-vista="orden_recuperar:mensual" class="${orden === "mensual" ? "on" : ""}">Los que más compraban</button><button data-toggle-vista="orden_recuperar:dias" class="${orden === "dias" ? "on" : ""}">Más tiempo sin comprar</button></div></div>
			<table class="tg-table v-rec"><thead><tr><th>Cliente</th><th>Sin comprar</th><th>Compraba al mes</th><th>Su ritmo</th><th>Año anterior y este</th><th>Histórico</th><th>Contactar</th></tr></thead><tbody>
			${pg.filas.map((f) => `<tr class="tg-drill" ${this.da({ vista: "ventas", cliente: f.cliente, desde: `${r.anio - 1}-01-01` })}>
				<td><span class="tg-av">${this.iniciales(f.nombre)}</span><b>${this.esc(f.nombre)}</b><div>${this.pill_lista(f.lista)}</div></td>
				<td><span class="e360-badge ${f.sin_comprar >= 180 ? "r" : "a"}">${f.sin_comprar} días</span><div class="tg-muted">última: ${this.fecha(f.ultima)}</div></td>
				<td><div class="v-mes"><div><b>${this.cur(f.mensual)}</b><div class="tg-muted">${f.compras > 1 ? "al mes" : "compró una vez"}</div></div>${spark(f.serie || [])}</div></td>
				<td>${f.ritmo ? `<b>cada ${f.ritmo} d</b>${f.veces ? `<div class="${f.veces >= 3 ? "tg-down" : "tg-muted"}">lleva ${this.num(f.veces, 1)} veces su ritmo</div>` : ""}` : `<b>${f.compras > 1 ? "compras sueltas" : "1 sola compra"}</b>`}</td>
				<td>${anio(f)}</td>
				<td><b>${this.cur(f.total)}</b><div class="tg-muted">${f.compras} factura(s)</div></td>
				<td>${contacto(f)}</td></tr>`).join("") || `<tr><td colspan="7" class="tg-muted">Todos tus clientes compraron en el período 🎉</td></tr>`}
			</tbody></table>${pg.pie}`;
	}
	s_comision(d) {
		const c = d.comision;
		if (!c) return "";
		const mes = new Date(c.mes + "T12:00:00").toLocaleDateString("es-CO", { month: "long", year: "numeric" });
		return this.titulo("💵 Mi comisión del mes", `${mes} · corte a hoy`, `<span class="e360-badge">Por categoría de cliente</span>`) +
			`<div class="v-com">
				<div><div class="tg-label">Comisión causada</div><b>${this.cur(c.causada, true)}</b><div class="tg-muted">por lo que llevas vendido</div></div><span>−</span>
				<div><div class="tg-label">Retenida por cartera vencida</div><b class="tg-down">${this.cur(c.retenida, true)}</b><div class="tg-muted">${c.facturas_retenidas} facturas vencidas</div></div><span>=</span>
				<div class="ok"><div class="tg-label">A pagar hoy</div><b class="tg-green">${this.cur(c.a_pagar, true)}</b><div class="tg-muted">si el mes cerrara ahora</div></div>
			</div>
			<div class="tg-label tg-top">De dónde sale tu comisión</div>
			<div class="tg-stackbar lg">${c.filas.map((f) => `<span style="width:${c.causada ? (100 * f.comision) / c.causada : 0}%;background:${this.color_lista(f.lista)}">${c.causada && f.comision / c.causada > 0.08 ? this.pct((100 * f.comision) / c.causada, 0) : ""}</span>`).join("")}</div>
			<table class="tg-table"><thead><tr><th>Categoría de cliente</th><th>Vendiste</th><th>% de tu venta</th><th>Tasa</th><th>Comisión</th></tr></thead><tbody>
			${c.filas.map((f) => `<tr class="tg-drill" ${this.da({ vista: "ventas", lista: f.lista, desde: c.mes })}><td><b><i class="dot" style="background:${this.color_lista(f.lista)}"></i> ${this.esc(f.lista)}</b></td><td>${this.cur(f.venta)}</td><td>${this.pct(f.pct)}</td><td>${this.pct(f.tasa)}</td><td><b>${this.cur(f.comision, true)}</b></td></tr>`).join("")}
			</tbody><tfoot><tr><td>Total del mes</td><td>${this.cur(c.venta)}</td><td>100%</td><td>${this.pct(c.tasa_prom)}</td><td>${this.cur(c.causada, true)}</td></tr></tfoot></table>
			${c.retenida ? `<div class="e360-alert sm">🔒 Tienes ${this.cur(c.retenida, true)} de comisión retenida en ${c.facturas_retenidas} facturas vencidas: cóbralas y son tuyos.</div>` : ""}
			<div class="tg-muted tg-top">ⓘ Esta venta no es la misma de tu meta: ${c.solo_inventario ? "aquí no cuentan fletes ni servicios (no pagan comisión). " : ""}Las tasas se configuran en Configuracion Tablero.</div>`;
	}
}
