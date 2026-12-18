// Executive 360 · Logística / Bodega — clase compartida por las páginas e360-logistica y e360-bodega.
window.LOG_ESTADOS = [
	["todas", "Todas"], ["pago", "Sin pago"], ["preparar", "Falta preparar"], ["despachar", "Para despachar"],
];

window.E360Logistica = class E360Logistica extends E360Base {
	constructor(page, ruta = "e360-logistica") {
		super(page, { metodo: "luzoft_tablero.api_logistica.get_logistica", periodos: [] });
		this.ruta = ruta;
		this.filtro = "todas";
		this.buscar = "";
		this.vendedor = "";
		this.$root.on("click", "[data-cola]", (e) => { this.filtro = $(e.currentTarget).data("cola"); this.render_section("cola"); this.scroll("cola"); });
		this.$root.on("click", "[data-ir]", (e) => this.scroll($(e.currentTarget).data("ir")));
		this.$root.on("input", ".log-buscar", frappe.utils.debounce((e) => { this.buscar = e.target.value.toLowerCase(); this.render_section("cola"); this.$root.find(".log-buscar").focus().val(e.target.value); }, 250));
		this.$root.on("change", ".log-vendedor", (e) => { this.vendedor = e.target.value; this.render_section("cola"); });
		this.cargar();
		// en tiempo real: refresca cada 2 minutos mientras la página está abierta
		this.timer = setInterval(() => { if (frappe.get_route_str() === ruta && !document.hidden) this.cargar(true); }, 120000);
	}
	scroll(s) {
		const el = this.$root.find(`section[data-s="${s}"]`)[0];
		if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
	}
	open(dt, name) { return `<a class="log-act" href="/app/${frappe.router.slug(dt)}/${encodeURIComponent(name)}" title="Abrir">${this.icon("external-link")}</a>`; }

	render() {
		const d = this.data, t = d.tiles;
		const tile = (icon, label, n, sub, ir, alerta) => `<div class="log-tile ${alerta && n ? "bad" : ""} ${ir ? "log-click" : ""}" ${ir ? `data-ir="${ir}"` : ""}>
			<div class="tg-label">${this.icon(icon)} ${label}${ir ? " ›" : ""}</div><div class="tg-big ${alerta && n ? "tg-down" : n ? "" : "tg-muted"}">${this.num(n)}</div><div class="${alerta && n ? "tg-down" : "tg-muted"}">${sub}</div></div>`;
		this.pintar(
			`<div class="tg-head"><div><div class="tg-hello">${this.icon(this.ruta === "e360-bodega" ? "package" : "truck")} ${this.ruta === "e360-bodega" ? "Bodega" : "Logística"}</div><div class="tg-sub">Órdenes, despachos, traslados y recepciones · se actualiza cada 2 minutos</div></div>
				<div class="tg-controls"><a class="tg-btn" href="/app/executive-360">Executive 360</a><button class="tg-btn tg-refresh" title="Actualizar">↻</button></div></div>
			${t.sin_pago ? `<div class="e360-alert bad log-click tg-top" data-cola="pago" style="margin-bottom:12px">⛔ <b>NO DESPACHAR SIN PAGO</b> · ${t.sin_pago} pedido(s) siguen esperando el pago — no se preparan ni despachan hasta que Cartera lo confirme. Toca para verlos.</div>` : ""}
			<div class="log-tiles">
				${tile("wallet", "Sin pago", t.sin_pago, "esperando el pago", "cola", false).replace('data-ir="cola"', 'data-cola="pago"')}
				${tile("package", "Por preparar", t.preparar, t.preparar_atrasadas ? `${t.preparar_atrasadas} con +${d.config.horas_serializar}h sin serializar` : "serializar y separar", "cola", t.preparar_atrasadas > 0).replace('data-ir="cola"', 'data-cola="preparar"')}
				${tile("truck", "A despachar", t.despachar, "pagadas · seriales OK", "cola", false).replace('data-ir="cola"', 'data-cola="despachar"')}
				${tile("repeat", `Traslados +${d.config.dias_traslado} d`, t.traslados_viejos, `${t.traslados} en tránsito · ${this.cur(t.traslados_valor)} retenidos`, "traslados", true)}
				${tile("inbox", "Por llegar", t.por_llegar, t.por_llegar ? "órdenes de compra pendientes" : "sin órdenes pendientes", "por_llegar", false)}
				${tile("file-text", "Por facturar", t.por_facturar, "despachado sin factura", "por_facturar", false)}
				${tile("clipboard", "Falta guía", t.sin_guia, t.sin_guia ? "salió por transportadora sin guía" : "todo con guía registrada", "sin_guia", true)}
			</div>
			<section data-s="cola"></section>
			<div class="tg-grid-2"><section data-s="recepciones"></section><section data-s="critico"></section></div>
			<div class="tg-grid-2"><section data-s="traslados"></section><section data-s="devoluciones"></section></div>
			<section data-s="por_llegar"></section>
			<div class="tg-grid-2"><section data-s="sin_guia"></section><section data-s="por_facturar"></section></div>
			<section data-s="rendimiento"></section>
			<div class="log-grid-hm"><section data-s="heatmap"></section><section data-s="tiempos"></section></div>
			<section data-s="mapa"></section>
			<section data-s="top"></section>`
		);
	}

	s_cola(d) {
		const cont = { todas: d.cola.length, pago: 0, preparar: 0, despachar: 0 };
		d.cola.forEach((c) => cont[c.estado]++);
		let filas = d.cola.filter((c) => this.filtro === "todas" || c.estado === this.filtro);
		if (this.vendedor) filas = filas.filter((c) => c.vendedor === this.vendedor);
		if (this.buscar) filas = filas.filter((c) => `${c.so} ${c.dn || ""} ${c.cliente} ${c.vendedor}`.toLowerCase().includes(this.buscar));
		const und = d.cola.filter((c) => c.estado === "preparar").reduce((a, c) => a + c.und, 0);
		const pg = this.paginar("cola", filas, 15);
		const color = (c) => (c.estado === "pago" ? "r" : c.atrasada ? "m" : c.estado === "preparar" ? "a" : "g");
		const pasos = (c) => {
			const n = c.estado === "pago" ? 0 : c.estado === "preparar" ? (c.dn ? 2 : 1) : 3;
			return `<div class="log-steps">${[0, 1, 2, 3].map((i) => `<i class="${i < n ? "ok" : i === n ? "now" : ""}"></i>`).join("")}</div>`;
		};
		return this.titulo(`${this.icon("list")} Cola de despachos`, `${cont.preparar} órdenes · ${this.num(und)} und por preparar`,
			`<div class="tg-tabs">${LOG_ESTADOS.map(([k, l]) => `<button data-cola="${k}" class="${this.filtro === k ? "on" : ""}">${l} <span class="e360-badge ${k === "pago" && cont[k] ? "r" : k === "preparar" && cont[k] ? "a" : ""}">${cont[k]}</span></button>`).join("")}</div>`) +
			`<div class="log-filtros"><input class="log-buscar form-control" placeholder="Orden, nota de entrega, cliente…" value="${this.esc(this.buscar)}">
				<select class="tg-sede log-vendedor"><option value="">Todos los vendedores</option>${d.vendedores.map((v) => `<option ${v === this.vendedor ? "selected" : ""}>${this.esc(v)}</option>`).join("")}</select></div>
			<div class="log-leyenda"><span><i class="r"></i><b>Rojo</b> sin pago: confirmar el cobro antes de despachar</span><span><i class="a"></i><b>Naranja</b> por preparar: crear la nota de entrega y serializar</span>
				<span><i class="m"></i><b>Morado</b> atrasada: más de ${d.config.horas_serializar} h sin serializar</span><span><i class="g"></i><b>Verde</b> lista: despachar ya (pagada o a crédito)</span></div>
			<table class="tg-table log-cola"><thead><tr><th>#</th><th>Vendedor</th><th>Cliente</th><th>Siguiente paso</th><th>Pedido</th><th>Cómo sale</th><th>Espera</th><th>Total</th><th></th></tr></thead><tbody>
			${pg.filas.map((c) => `<tr class="log-${color(c)}">
				<td><b>${this.link("Sales Order", c.so)}</b>${c.dn ? `<div>${this.link("Delivery Note", c.dn)}</div>` : ""}${c.origen ? `<span class="e360-badge b">${this.esc(c.origen)}${c.destino ? " → " + this.esc(c.destino) : ""}</span>` : ""}</td>
				<td>${c.vendedor ? `<span class="e360-badge">${this.esc(c.vendedor.split(" ")[0].toUpperCase())}</span>` : ""}</td>
				<td><b>${this.esc(c.cliente)}</b></td>
				<td><span class="log-paso ${color(c)}">${this.esc(c.paso)}</span>${pasos(c)}</td>
				<td><b>${this.num(c.und)}</b> und <span class="e360-badge">${c.refs} ref</span></td>
				<td>${c.transporte ? this.esc(c.transporte) : '<span class="tg-muted">sin transporte</span>'}<div class="tg-muted">${c.credito ? "Crédito" : "Contado"}</div></td>
				<td>${this.fecha(c.creado.slice(0, 10))} <span class="tg-muted">${c.creado.slice(11, 16)}</span><div class="${c.dias >= 1 ? "tg-down" : "tg-muted"}">${c.dias ? `hace ${c.dias} d` : `hace ${Math.round(c.horas)} h`}</div></td>
				<td>${this.cur(c.total, true)}${c.estado === "pago" ? `<div class="tg-muted">pagado ${this.cur(c.pagado)}</div>` : ""}</td>
				<td>${this.open(c.dn ? "Delivery Note" : "Sales Order", c.dn || c.so)}</td></tr>`).join("") || `<tr><td colspan="9" class="tg-empty">✅ Nada pendiente en esta cola</td></tr>`}
			</tbody></table>${pg.pie}`;
	}
	s_recepciones(d) {
		const r = d.recepciones_por_serializar;
		return this.titulo("📥 Recepciones para serializar", "recepciones o facturas de compra en borrador con productos serializados") +
			(r.map((x) => `<div class="tg-li"><span class="tg-rank">📥</span><div><b>${this.link(x.doctype, x.name)}</b><div class="tg-muted">${this.esc(x.proveedor)} · ${this.esc(x.responsable)}</div></div><div class="r"><b>${this.num(x.ser_req)} seriales</b><div class="tg-muted">${this.fecha(x.fecha)}</div></div></div>`).join("") || this.vacio("Sin recepciones en borrador"));
	}
	s_critico(d) {
		const c = d.stock_critico;
		return this.titulo("⚠ Productos con stock crítico", "por debajo del mínimo configurado en el artículo") +
			(c.map((x) => `<div class="tg-li"><span class="tg-rank">⚠</span><div><b>${this.link("Item", x.item)}</b><div class="tg-muted tg-ellipsis">${this.esc(x.nombre)} · ${this.esc(x.bodega)}</div></div><div class="r"><b class="tg-down">${this.num(x.actual)}</b><div class="tg-muted">mínimo ${this.num(x.minimo)}</div></div></div>`).join("") || this.vacio("✅ Sin productos críticos"));
	}
	s_traslados(d) {
		const t = d.traslados;
		const viejos = t.filter((x) => x.dias > d.config.dias_traslado).length;
		return this.titulo(`${this.icon("repeat")} Traslados en tránsito`, `${t.length} en tránsito · ${viejos} con más de ${d.config.dias_traslado} días · ${this.cur(t.reduce((a, x) => a + x.valor, 0))} retenidos`) +
			(t.map((x) => `<div class="log-card ${x.dias > d.config.dias_traslado ? "r" : ""}"><div><b>${this.link("Stock Entry", x.name)}</b> · ${this.esc(x.desde)} → ${this.esc(x.hacia)}<div class="tg-muted">${x.refs} ref · ${this.num(x.und)} und · ${this.esc(x.responsable)}</div></div>
				<span class="e360-badge ${x.dias > d.config.dias_traslado ? "r" : "a"}">⏱ ${x.dias} días</span><div class="r"><b>${this.cur(x.valor, true)}</b><div class="tg-muted">${this.fecha(x.fecha)}</div></div></div>`).join("") || this.vacio("✅ Sin traslados en tránsito"));
	}
	s_devoluciones(d) {
		const t = d.devoluciones;
		return this.titulo(`${this.icon("corner-up-left")} Devoluciones por recibir`, `${t.length} esperando · ${this.cur(t.reduce((a, x) => a + x.valor, 0), true)}`) +
			(t.map((x) => `<div class="log-card a"><div><b>${this.link(x.doctype, x.name)}</b> · ${this.fecha(x.fecha)}<div class="tg-muted">${this.esc(x.cliente)}</div></div>
				<span class="e360-badge a">⏱ ${x.dias} días</span><div class="r"><b class="tg-down">${this.cur(x.valor, true)}</b></div></div>`).join("") || this.vacio("✅ Sin devoluciones pendientes"));
	}
	s_por_llegar(d) {
		const p = d.por_llegar;
		return this.titulo(`${this.icon("truck")} Mercancía en camino del proveedor`, "órdenes de compra pendientes de recibir") +
			(p.length ? `<table class="tg-table"><thead><tr><th>Orden</th><th>Proveedor</th><th>Pedida</th><th>Llega</th><th>Pendiente</th><th>Valor</th></tr></thead><tbody>
				${p.map((x) => `<tr><td>${this.link("Purchase Order", x.name)}</td><td>${this.esc(x.proveedor)}</td><td>${this.fecha(x.fecha)}</td>
				<td>${this.fecha(x.llega)} ${x.atraso > 0 ? `<span class="e360-badge r">${x.atraso} d tarde</span>` : ""}</td><td>${this.num(x.pend)} und · ${this.pct(x.recibido, 0)} recibido</td><td>${this.cur(x.valor, true)}</td></tr>`).join("")}</tbody></table>`
				: this.vacio("✓ No hay órdenes de compra pendientes de recibir"));
	}
	s_sin_guia(d) {
		return this.titulo("🏷 Despachos sin guía", `${d.tiles.sin_guia} notas de entrega con transportadora y sin número de guía`,
			d.tiles.sin_guia > 8 ? `<a class="tg-link" href="/app/delivery-note?docstatus=1&lr_no=%5B%22is%22%2C%22not%20set%22%5D&transporter=%5B%22is%22%2C%22set%22%5D">Ver todas →</a>` : "") +
			(d.sin_guia.slice(0, 8).map((x) => `<div class="tg-li"><span class="tg-rank">🏷</span><div><b>${this.link("Delivery Note", x.name)}</b><div class="tg-muted">${this.esc(x.cliente)} · ${this.esc(x.transporte)}</div></div><div class="r"><b>${this.dias_txt(x.dias)}</b></div></div>`).join("") || this.vacio("✅ Sin despachos pendientes de guía"));
	}
	s_por_facturar(d) {
		return this.titulo("🧾 Despachado sin facturar", `${d.tiles.por_facturar} notas de entrega enviadas que aún no tienen factura`,
			d.tiles.por_facturar > 8 ? `<a class="tg-link" href="/app/delivery-note?status=To%20Bill">Ver todas →</a>` : "") +
			(d.por_facturar.slice(0, 8).map((x) => `<div class="tg-li"><span class="tg-rank">🧾</span><div><b>${this.link("Delivery Note", x.name)}</b><div class="tg-muted">${this.esc(x.cliente)}</div></div><div class="r"><b>${this.cur(x.valor)}</b><div class="${x.dias > 2 ? "tg-down" : "tg-muted"}">${this.dias_txt(x.dias)}</div></div></div>`).join("") || this.vacio("✅ Todo lo despachado está facturado"));
	}
	s_rendimiento(d) {
		const r = d.rendimiento;
		const c = (cls, icon, l, x) => `<div class="log-kpi ${cls}"><div class="tg-label">${icon} ${l}</div><div class="tg-big">${this.num(x.tuyos)}</div><div class="tg-muted">tuyas hoy · ${this.num(x.total)} del equipo</div></div>`;
		return this.titulo("🎖 Tu rendimiento del día") +
			`<div class="log-kpis">${c("g", "🚚", "Despachos", r.despachadas)}${c("a", "↩", "Devoluciones recibidas", r.devoluciones)}${c("p", "📥", "Recepciones", r.recepciones)}${c("b", "🔢", "Seriales ingresados", r.seriales)}</div>`;
	}
	s_heatmap(d) {
		const h = d.heatmap;
		const dias = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
		const max = Math.max(...h.celdas.map((c) => c.n), 1);
		const val = (dow, hr) => (h.celdas.find((c) => c.dow === dow && c.h === hr) || {}).n || 0;
		const horas = [...Array(24).keys()];
		return this.titulo("🔥 Heatmap de despachos · día / hora", `notas de entrega enviadas · últimos ${h.dias} días`) +
			`<div class="log-heat"><div></div>${horas.map((x) => `<div class="hd">${String(x).padStart(2, "0")}</div>`).join("")}
			${[0, 1, 2, 3, 4, 5, 6].map((dw) => `<div class="hd d">${dias[dw]}</div>${horas.map((hr) => { const n = val(dw, hr); return `<div class="c" style="--a:${n ? 0.15 + (n / max) * 0.85 : 0}">${n || ""}</div>`; }).join("")}`).join("")}</div>
			<div class="tg-muted tg-top">📈 Mejor día: <b>${h.mejor_dia !== null ? dias[h.mejor_dia] : "—"}</b> · Mejor hora: <b>${h.mejor_hora !== null ? String(h.mejor_hora).padStart(2, "0") + ":00" : "—"}</b> · Total despachos: <b>${this.num(h.total)}</b></div>`;
	}
	s_tiempos(d) {
		const t = d.tiempos;
		const col = ["#10b981", "#22c55e", "#f59e0b", "#f97316", "#ef4444"];
		return this.titulo("⏱ Tiempo de despacho del equipo", "desde que se crea la orden hasta que sale") +
			`<div class="tg-stackbar lg">${t.buckets.map((b, i) => `<span style="width:${b.pct}%;background:${col[i]}"></span>`).join("")}</div>
			<div class="tg-two"><div><div class="tg-label">Mediana</div><b>${t.mediana === null ? "—" : this.num(t.mediana, 1) + " h"}</b></div>
				<div><div class="tg-label">Meta &lt; ${d.config.sla_horas} h</div><b class="${flt(t.sla) >= 90 ? "tg-green" : "tg-amber"}">${this.pct(t.sla, 0)}</b></div></div>
			${t.buckets.map((b, i) => `<div class="tg-hrow"><div class="n"><i class="dot" style="background:${col[i]}"></i> ${b.label}</div><div class="b"></div><div class="v">${this.num(b.n)} <span class="tg-muted">${this.pct(b.pct, 0)}</span></div></div>`).join("")}
			<div class="tg-muted tg-top">Promedio: ${t.promedio_dias === null ? "—" : this.num(t.promedio_dias, 1) + " d"} · ${this.num(t.n)} despachos analizados</div>`;
	}
	s_mapa(d) {
		const m = d.mapa_bodegas || [];
		if (!m.length) return "";
		const total = m.reduce((a, b) => a + b.valor, 0);
		return this.titulo("🏬 Mapa de bodegas", `${m.length} bodega(s) · ${this.cur(total)} en inventario · toca una para ver su detalle`) +
			`<div class="log-mapa">${m.map((b) => `<div class="tg-drill" ${this.da({ vista: "inventario", bodega: b.bodega })}>
				<div><b>${b.transito ? "🚚 " : ""}${this.esc(b.nombre)}</b></div><b class="v">${this.cur(b.valor)}</b>
				<div class="tg-muted">${this.num(b.refs)} refs · ${this.num(b.unidades)} u${b.reservado ? ` · ${this.num(b.reservado)} reservadas` : ""}</div>
				<div class="tg-hb" style="max-width:none"><span style="width:${b.pct}%"></span></div>
				<div class="tg-muted">${this.pct(b.pct)} del valor${b.negativos ? ` · <span class="tg-down">${b.negativos} en negativo</span>` : ""}</div></div>`).join("")}</div>`;
	}
	s_top(d) {
		const t = d.top_movidos;
		const max = Math.max(...t.map((x) => x.qty), 1);
		const med = ["🥇", "🥈", "🥉"];
		return this.titulo("📦 Top 10 productos más movidos del mes", "por cantidad despachada") +
			(t.map((x, i) => `<div class="log-top"><span class="tg-rank">${med[i] || i + 1}</span><div class="m"><b>${this.esc(x.item)}</b><div class="tg-muted">${this.esc(x.nombre)}</div>
				<div class="tg-hb g"><span style="width:${(x.qty / max) * 100}%"></span></div></div><div class="r"><b>${this.num(x.qty)}</b><div class="tg-muted">${x.docs} despachos</div></div></div>`).join("") || this.vacio("Sin despachos este mes"));
	}
};
