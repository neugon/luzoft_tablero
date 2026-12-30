// Executive 360 · Logística / Bodega — clase compartida por las páginas e360-logistica y e360-bodega.
window.LOG_ESTADOS = [
	["todas", "Todas"], ["pago", "Sin pago"], ["preparar", "Falta preparar"], ["despachar", "Para despachar"], ["guia", "Falta guía"], ["dian", "Esperando DIAN"],
];
const LOG_DT = { "Sales Invoice": "sales-invoice", "Sales Order": "sales-order", "Delivery Note": "delivery-note" };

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
		this.$root.on("change", ".log-estado", (e) => { this.filtro = e.target.value || "todas"; this.render_section("cola"); });
		this.$root.on("click", "[data-rotulo]", (e) => { e.stopPropagation(); this.imprimir_rotulo($(e.currentTarget).data("rotulo")); });
		this.$root.on("click", "[data-guia]", (e) => { e.stopPropagation(); this.poner_guia($(e.currentTarget).data("guia")); });
		this.$root.on("click", "[data-separar]", (e) => { e.stopPropagation(); const [dt, n] = String($(e.currentTarget).data("separar")).split("|"); this.separar(dt, n); });
		this.cargar();
		// en tiempo real: refresca cada 2 minutos mientras la página está abierta
		this.timer = setInterval(() => { if (frappe.get_route_str() === ruta && !document.hidden && this.$root.is(":visible")) this.cargar(true); }, 120000);
	}
	scroll(s) {
		const el = this.$root.find(`section[data-s="${s}"]`)[0];
		if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
	}
	imprimir_rotulo(dn) {
		const f = this.data.formato_rotulo;
		window.open(`/printview?doctype=Delivery%20Note&name=${encodeURIComponent(dn)}${f ? `&format=${encodeURIComponent(f)}` : ""}&trigger_print=1`, "_blank");
		frappe.call({ method: "luzoft_tablero.api_logistica.marcar_rotulo", args: { dn } }).then(() => { frappe.show_alert({ message: `Rótulo de ${dn} impreso`, indicator: "green" }); this.cargar(true); });
	}
	poner_guia(dn) {
		frappe.prompt([{ fieldname: "guia", fieldtype: "Data", label: "Número de guía", reqd: 1 }], (v) =>
			frappe.call({ method: "luzoft_tablero.api_logistica.poner_guia", args: { dn, guia: v.guia }, freeze: true })
				.then(() => { frappe.show_alert({ message: `Guía registrada en ${dn}`, indicator: "green" }); this.cargar(true); }),
			`Guía de ${dn}`, "Guardar");
	}
	separar(dt, name) {
		// crea la nota de entrega en borrador desde la factura u orden, igual que el botón "Crear → Nota de entrega"
		const metodo = dt === "Sales Invoice" ? "erpnext.accounts.doctype.sales_invoice.sales_invoice.make_delivery_note"
			: "erpnext.selling.doctype.sales_order.sales_order.make_delivery_note";
		frappe.call({ method: metodo, args: { source_name: name }, freeze: true, freeze_message: "Preparando la nota de entrega…" }).then((r) => {
			if (!r.message) return;
			const doc = frappe.model.sync(r.message)[0];
			frappe.set_route("Form", doc.doctype, doc.name);
		});
	}
	acciones(c) {
		const b = (attr, icon, title, cls = "") => `<button class="log-ac ${cls}" ${attr} title="${title}">${this.icon(icon)}</button>`;
		const ver = `<a class="log-ac" href="/app/${LOG_DT[c.doctype]}/${encodeURIComponent(c.doc)}" title="Ver ${__(c.doctype)}">${this.icon("eye")}</a>`;
		const dn = c.dn ? `<a class="log-ac ${c.estado === "despachar" ? "go" : ""}" href="/app/delivery-note/${encodeURIComponent(c.dn)}" title="${c.estado === "despachar" ? "Despachar (enviar la nota de entrega)" : "Abrir nota de entrega"}">${this.icon("truck")}</a>` : "";
		return `<div class="log-acs">${ver}
			${c.dn ? b(`data-rotulo="${this.esc(c.dn)}"`, "tag", c.rotulo ? "Reimprimir rótulo" : "Imprimir rótulo") : ""}
			${c.ser_falta && c.dn ? `<a class="log-ac warn" href="/app/delivery-note/${encodeURIComponent(c.dn)}" title="Serializar">${this.icon("scan-barcode")}<b>${c.ser_falta}</b></a>` : ""}
			${!c.dn_borrador && c.estado !== "dian" && c.estado !== "pago" ? b(`data-separar="${c.doctype}|${this.esc(c.doc)}"`, "package", "Separar mercancía: crear la nota de entrega", "warn") : ""}
			${c.falta_guia && c.dn ? b(`data-guia="${this.esc(c.dn)}"`, "pencil", "Poner número de guía") : ""}
			${dn}</div>`;
	}
	open(dt, name) { return `<a class="log-act" href="/app/${frappe.router.slug(dt)}/${encodeURIComponent(name)}" title="Abrir">${this.icon("external-link")}</a>`; }

	render() {
		const d = this.data, t = d.tiles;
		const tile = (icon, label, n, sub, attr, alerta) => `<div class="log-tile ${alerta && n ? "bad" : ""} ${attr ? "log-click" : ""}" ${attr || ""}>
			<div class="tg-label">${this.icon(icon)} ${label}${attr ? " ›" : ""}</div><div class="tg-big ${alerta && n ? "tg-down" : n ? "" : "tg-muted"}">${this.num(n)}</div><div class="${alerta && n ? "tg-down" : "tg-muted"}">${sub}</div></div>`;
		const bodega = this.ruta === "e360-bodega";
		this.pintar(
			`<div class="tg-head"><div><div class="tg-hello">${this.icon(bodega ? "package" : "truck")} ${bodega ? "Bodega" : "Logística"}</div><div class="tg-sub">Facturas, despachos y rótulos · en tiempo real (se actualiza cada 2 minutos)</div></div>
				<div class="tg-controls">${this.ruta.startsWith("tablero-gerencial") ? "" : '<a class="tg-btn" href="/app/executive-360">Executive 360</a>'}<button class="tg-btn tg-refresh" title="Actualizar">↻</button></div></div>
			${t.sin_pago ? `<div class="e360-alert bad log-click" data-cola="pago" style="margin-bottom:12px">⛔ <b>NO DESPACHAR SIN PAGO</b> · ${t.sin_pago} documento(s) de contado siguen esperando el pago — no se preparan ni despachan hasta que Caja lo confirme. Toca para verlos.</div>` : ""}
			${(d.avisos || []).map((x) => `<div class="e360-alert bad" style="margin-bottom:10px">⚠️ ${this.esc(x)}</div>`).join("")}
			${d.tercero ? `<div class="e360-alert sm" style="margin:0 0 10px">ⓘ Las ventas de ${d.tercero.map((b) => this.esc(b)).join(", ")} no entran a la cola: las despacha un tercero (configurable en Configuracion Tablero → Logística).</div>` : ""}
			<section data-s="rotulos"></section>
			<div class="log-tiles">
				${tile("wallet", "Sin pago", t.sin_pago, "esperando caja", 'data-cola="pago"', false)}
				${tile("package", "Por preparar", t.preparar, t.preparar_atrasadas ? `${t.preparar_atrasadas} con +${d.config.horas_serializar}h sin serializar` : "serializar y separar", 'data-cola="preparar"', t.preparar_atrasadas > 0)}
				${tile("truck", "A despachar", t.despachar, "pagadas · seriales OK", 'data-cola="despachar"', false)}
				${tile("repeat", `Traslados +${d.config.dias_traslado} d`, t.traslados_viejos, `${t.traslados} en tránsito · ${this.cur(t.traslados_valor)} retenidos`, 'data-ir="traslados"', true)}
				${tile("inbox", "Por llegar", t.por_llegar, t.por_llegar ? `${this.cur(t.por_llegar_valor)} · de proveedores` : "sin órdenes pendientes", 'data-ir="por_llegar"', false)}
				${tile("file-check", "Pend. DIAN", t.pend_dian, `${this.num(t.fc_borrador)} FC borrador${t.hay_dian ? "" : " · sin integración DIAN"}`, t.dian ? 'data-cola="dian"' : "", false)}
				${tile("clipboard", "Falta guía", t.sin_guia + t.falta_guia_cola, "transportadora · falta nº guía", 'data-ir="sin_guia"', true)}
			</div>
			<section data-s="cola"></section>
			<section data-s="areas"></section>
			<div class="tg-grid-2"><section data-s="recepciones"></section><section data-s="critico"></section></div>
			<div class="tg-grid-2"><section data-s="traslados"></section><section data-s="devoluciones"></section></div>
			<section data-s="por_llegar"></section>
			<section data-s="sin_guia"></section>
			<section data-s="rendimiento"></section>
			<div class="log-grid-hm"><section data-s="heatmap"></section><section data-s="tiempos"></section></div>
			<section data-s="top"></section>
			<section data-s="mapa"></section>
			<section data-s="por_facturar"></section>`
		);
	}

	s_rotulos(d) {
		const r = d.rotulos || [];
		if (!r.length) return "";
		const min = (m) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`);
		return `<div class="log-rot-h"><span class="log-rot-i">${this.icon("tag")}</span><div><b>Rótulos por gestionar</b> <span class="e360-badge r">${r.length}</span>
				<div class="tg-muted">Imprimir el rótulo lo saca de la cola${d.formato_rotulo ? ` · formato "${this.esc(d.formato_rotulo)}"` : ""}</div></div></div>
			${r.map((x) => `<div class="log-rot"><span class="e360-badge">⏱ ${min(x.min)}</span><b>${this.esc(x.cliente)}</b>
				<span class="tg-muted">${[x.ciudad, x.transporte, x.doc, (x.usuario || "").split("@")[0]].filter(Boolean).map((v) => this.esc(v)).join(" · ")}</span>
				<button class="log-ac" data-rotulo="${this.esc(x.dn)}" title="Imprimir rótulo de ${this.esc(x.dn)}">${this.icon("printer")}</button></div>`).join("")}`;
	}

	s_cola(d) {
		const cont = { todas: d.cola.length, pago: 0, preparar: 0, despachar: 0, guia: 0, dian: 0 };
		d.cola.forEach((c) => { cont[c.estado]++; if (c.falta_guia) cont.guia++; });
		let filas = d.cola.filter((c) => this.filtro === "todas" || (this.filtro === "guia" ? c.falta_guia : c.estado === this.filtro));
		if (this.vendedor) filas = filas.filter((c) => c.vendedor === this.vendedor);
		if (this.buscar) filas = filas.filter((c) => `${c.doc} ${c.dn || ""} ${c.cliente} ${c.vendedor} ${c.transporte}`.toLowerCase().includes(this.buscar));
		const prep = d.cola.filter((c) => c.estado === "preparar");
		const und = prep.reduce((a, c) => a + c.und, 0);
		const pg = this.paginar("cola", filas, 15);
		const color = (c) => (c.estado === "pago" ? "r" : c.estado === "dian" ? "x" : c.atrasada ? "m" : c.estado === "preparar" ? "a" : "g");
		const pasos = (c) => {
			const n = { pago: 0, dian: 5, despachar: 4 }[c.estado] ?? (!c.dn_borrador ? 1 : c.ser_falta ? 2 : 3);
			return `<div class="log-steps">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < n ? "ok" : i === n ? "now" : ""}"></i>`).join("")}</div>`;
		};
		const como = (c) => {
			if (c.estado === "dian") return `<span class="tg-muted">salió · DIAN: ${this.esc(c.dian || "pendiente")}</span>`;
			const tr = c.transporte;
			return `<div class="log-como"><span class="log-como-i ${c.rotulo ? "" : "o"}">${this.icon(tr ? "truck" : "package")}</span><div>
				<b class="${c.rotulo ? "" : tr ? "" : "tg-amber"}">${tr ? this.esc(tr) : c.rotulo ? "Rotulado" : "Sin rótulo"}</b>
				${c.falta_guia ? '<div class="tg-amber">falta guía</div>' : c.ciudad ? `<div class="tg-muted">${this.esc(c.ciudad)}</div>` : ""}</div></div>`;
		};
		return this.titulo(`${this.icon("list-checks")} Cola de facturas`, `<i class="dot g"></i> ${prep.length + cont.despachar} documentos · ${this.num(und)} und por preparar · ${this.icon("truck")} ${cont.despachar} · ${cont.preparar} por preparar`,
			`<div class="tg-tabs">${LOG_ESTADOS.map(([k, l]) => `<button data-cola="${k}" class="${this.filtro === k ? "on" : ""}">${l} <span class="e360-badge ${k === "pago" && cont[k] ? "r" : k === "preparar" && cont[k] ? "a" : k === "despachar" && cont[k] ? "g" : k === "guia" && cont[k] ? "a" : ""}">${cont[k]}</span></button>`).join("")}</div>`) +
			`<div class="log-filtros"><input class="log-buscar form-control" placeholder="Factura, orden, cliente, guía…" value="${this.esc(this.buscar)}">
				<select class="tg-sede log-estado"><option value="">Estado</option>${LOG_ESTADOS.slice(1).map(([k, l]) => `<option value="${k}" ${this.filtro === k ? "selected" : ""}>${l}</option>`).join("")}</select>
				<select class="tg-sede log-vendedor"><option value="">Vendedor</option>${d.vendedores.map((v) => `<option ${v === this.vendedor ? "selected" : ""}>${this.esc(v)}</option>`).join("")}</select></div>
			<div class="log-leyenda"><span><i class="r"></i><b>Rojo</b> sin pago: confirmar el cobro antes de despachar</span><span><i class="a"></i><b>Naranja</b> por preparar: separar, serializar o poner la guía</span>
				<span><i class="m"></i><b>Morado</b> atrasada: más de ${d.config.horas_serializar} h sin serializar</span><span><i class="g"></i><b>Verde</b> lista: despachar ya (pagada o a crédito)</span>
				${d.tiles.hay_dian ? '<span><i class="x"></i><b>Gris</b> ya salió: esperando la DIAN</span>' : ""}</div>
			<div class="cc-scroll"><table class="tg-table log-cola"><thead><tr><th>#</th><th>Vendedor</th><th>Cliente</th><th>Siguiente paso</th><th>Pedido</th><th>Cómo sale</th><th>Espera</th><th>Total $</th><th>Acciones</th></tr></thead><tbody>
			${pg.filas.map((c) => `<tr class="log-${color(c)}">
				<td><b class="log-doc ${color(c)}">${this.link(c.doctype, c.doc)}</b>${c.dn ? `<div class="tg-muted">${this.link("Delivery Note", c.dn)}</div>` : ""}${c.doctype === "Sales Order" ? '<div class="tg-muted" style="font-size:11px">orden sin facturar</div>' : ""}</td>
				<td>${c.vendedor ? `<span class="e360-badge">${this.esc(c.vendedor.split(" ")[0].toUpperCase())}</span>` : ""}</td>
				<td><b>${this.esc(c.cliente)}</b>${c.origen ? `<div><span class="e360-badge b">${this.esc(c.origen)}${c.destino ? " → " + this.esc(c.destino) : ""}</span></div>` : ""}</td>
				<td><span class="log-paso ${color(c)}">${this.esc(c.paso)}</span>${pasos(c)}</td>
				<td><b>${this.num(c.und)}</b> und <span class="e360-badge">${c.refs} ref</span></td>
				<td>${como(c)}<div class="tg-muted">${c.credito ? "Crédito" : "Contado"}</div></td>
				<td class="nw"><b>${this.fecha(c.creado.slice(0, 10)).slice(0, 5)}</b> <span class="tg-muted">${c.creado.slice(11, 16)}</span><div class="${c.dias >= 1 ? "tg-down" : "tg-muted"}">${c.dias ? `hace ${c.dias} d` : `hace ${Math.round(c.horas)} h`}</div></td>
				<td>${this.num(c.total)}</td>
				<td>${this.acciones(c)}</td></tr>`).join("") || `<tr><td colspan="9" class="tg-empty">✅ Nada pendiente en esta cola</td></tr>`}
			</tbody></table></div>${pg.pie}`;
	}
	s_recepciones(d) {
		const r = d.recepciones_por_serializar;
		return this.titulo("📥 Facturas de compra para serializar", "recepciones o facturas de compra en borrador con productos serializados") +
			(r.map((x) => `<div class="tg-li"><span class="tg-rank">📥</span><div><b>${this.link(x.doctype, x.name)}</b><div class="tg-muted">${this.esc(x.proveedor)} · ${this.esc(x.responsable)}</div></div><div class="r"><b>${this.num(x.ser_req)} seriales</b><div class="tg-muted">${this.fecha(x.fecha)}</div></div></div>`).join("") || this.vacio("Sin facturas de compra en borrador"));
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
		return this.titulo(`${this.icon("corner-up-left")} Notas crédito por recibir`, `${t.length} esperando · ${this.cur(t.reduce((a, x) => a + x.valor, 0), true)}`) +
			(t.map((x) => `<div class="log-card a"><div><b>${this.link(x.doctype, x.name)}</b> · ${this.fecha(x.fecha)}<div class="tg-muted">${this.esc(x.cliente)}</div></div>
				<span class="e360-badge a">⏱ ${x.dias} días</span><div class="r"><b class="tg-down">${this.cur(x.valor, true)}</b>
				<a class="tg-btn log-recibir" href="/app/${frappe.router.slug(x.doctype)}/${encodeURIComponent(x.name)}">${this.icon("package")} Recibir</a></div></div>`).join("") || this.vacio("✅ Sin devoluciones pendientes"));
	}
	s_por_llegar(d) {
		const p = d.por_llegar;
		if (!p.length) return this.titulo(`${this.icon("truck")} Mercancía en camino del proveedor`) + this.vacio("✓ No hay órdenes de compra pendientes de recibir");
		const semana = p.filter((x) => x.dias <= 7).length, medio = p.filter((x) => x.dias > 7 && x.dias <= 20).length, viejas = p.filter((x) => x.dias > 20).length;
		const und = p.reduce((a, x) => a + x.pend, 0);
		const pg = this.paginar("por_llegar", p, 10);
		return this.titulo(`${this.icon("truck")} Mercancía en camino del proveedor`, `${p.length} órdenes · ${this.cur(p.reduce((a, x) => a + x.valor, 0))} por entrar a bodega`) +
			`<div class="e360-chips log-chips"><span class="g">${semana} de esta semana</span><span class="a">${medio} entre 8 y 20 días</span>${viejas ? `<span class="r">${viejas} de más de 20 días</span>` : ""}<span class="p">${this.num(und)} unidades</span></div>
			${pg.filas.map((x) => `<div class="log-card ${x.dias > 20 ? "r" : x.dias > 7 ? "a" : "g"}"><div><b>${this.link("Purchase Order", x.name)}</b> · ${this.esc(x.proveedor)}
				<div class="tg-muted">${x.items.map((i) => this.esc(i)).join(" · ")}${x.mas ? ` · +${x.mas}` : ""} · ${this.num(x.pend)} und${x.atraso > 0 ? ` · <span class="tg-down">${x.atraso} d tarde</span>` : ""}</div></div>
				<span class="e360-badge ${x.dias > 20 ? "r" : x.dias > 7 ? "a" : "g"}">⏱ ${x.dias} días</span><div class="r"><b>${this.cur(x.valor, true)}</b><div class="tg-muted">${this.fecha(x.fecha)}</div></div></div>`).join("")}${pg.pie}`;
	}
	s_sin_guia(d) {
		const g = d.sin_guia || [];
		if (!g.length) return "";
		return this.titulo("🏷 Rótulos pendientes de guía", "enviados por transportadora sin número de guía asignado") +
			g.slice(0, 12).map((x) => `<div class="log-card a"><div><b>${this.link("Delivery Note", x.name)}</b> → ${this.esc(x.cliente)}
				<div class="tg-muted">${this.esc((x.transporte || "").toUpperCase())}${x.ciudad ? " · " + this.esc(x.ciudad.toUpperCase()) : ""}${x.doc !== x.name ? ` · ${this.esc(x.doc)}` : ""}</div></div>
				<div class="r"><b class="tg-amber">${x.horas < 2 ? "recién" : this.dias_txt(x.dias)}</b><div class="tg-muted">sin guía</div></div>
				<button class="tg-btn log-guia" data-guia="${this.esc(x.name)}">${this.icon("pencil")} Guía</button></div>`).join("");
	}
	s_por_facturar(d) {
		if (!d.tiles.por_facturar) return "";
		return this.titulo("🧾 Despachado sin facturar", `${d.tiles.por_facturar} notas de entrega enviadas que aún no tienen factura`,
			d.tiles.por_facturar > 8 ? `<a class="tg-link" href="/app/delivery-note?status=To%20Bill">Ver todas →</a>` : "") +
			(d.por_facturar.slice(0, 8).map((x) => `<div class="tg-li"><span class="tg-rank">🧾</span><div><b>${this.link("Delivery Note", x.name)}</b><div class="tg-muted">${this.esc(x.cliente)}</div></div><div class="r"><b>${this.cur(x.valor)}</b><div class="${x.dias > 2 ? "tg-down" : "tg-muted"}">${this.dias_txt(x.dias)}</div></div></div>`).join("") || this.vacio("✅ Todo lo despachado está facturado"));
	}
	s_rendimiento(d) {
		const r = d.rendimiento;
		const c = (cls, icon, l, x) => `<div class="log-kpi ${cls}"><div class="tg-label">${icon} ${l}</div><div class="tg-big">${this.num(x.tuyos)}</div><div class="tg-muted">tuyas hoy · ${this.num(x.total)} del equipo</div></div>`;
		return this.titulo("🎖 Tu rendimiento del día") +
			`<div class="log-kpis">${c("g", "🚚", "FVs despachadas", r.despachadas)}${c("a", "↩", "NCs recibidas", r.devoluciones)}${c("p", "📥", "FCs contabilizadas", r.fcs || r.recepciones)}${c("b", "🔢", "Seriales ingresados", r.seriales)}</div>`;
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

	s_areas(d) {
		return this.areas_html(d.areas, "Indicadores de bodega",
			"Despachos, recepción, inventario, traslados y conteo · toca cualquier indicador para abrir la lista o el reporte de ERPNext ya filtrado");
	}
};
