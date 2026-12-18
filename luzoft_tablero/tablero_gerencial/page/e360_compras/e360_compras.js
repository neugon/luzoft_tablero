// Executive 360 · Compras — Centro de Compras: qué pedir hoy, a quién y cuánto.
frappe.pages["e360-compras"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Executive 360 · Compras", single_column: true });
	wrapper.tablero = new E360Compras(page);
};
frappe.pages["e360-compras"].on_page_show = function (wrapper) {
	if (wrapper.tablero && wrapper.tablero.data) wrapper.tablero.cargar(true);
};

const CC_ESTADOS = {
	sin_stock: ["Sin stock", "r"], ordenar: ["Ordenar ya", "a"], poco: ["Alcanza para poco", "a"],
	cubierto: ["Cubierto", "g"], sin_demanda: ["Sin demanda", ""], inactivo: ["Inactivo", ""],
};
const CC_TEND = { creciendo: ["↗ Creciendo", "tg-up"], decreciendo: ["↘ Decreciendo", "tg-down"], estable: ["— Estable", "tg-muted"], sin_datos: ["— Sin datos", "tg-muted"] };

class E360Compras extends E360Base {
	constructor(page) {
		super(page, { metodo: "luzoft_tablero.api_compras.get_compras", periodos: [] });
		this.sede = "";
		this.f = { q: "", estado: "", marca: "", grupo: "", proveedor: "", tendencia: "", solo_pedido: 0, solo_venta: 0 };
		this.tab = "sugerencias";
		this.$root.on("change", ".cc-sede", (e) => { this.sede = e.target.value; this.cargar(); });
		this.$root.on("input", ".cc-q", frappe.utils.debounce((e) => { this.f.q = e.target.value.toLowerCase(); this.vistas.pag_tabla = 1; this.render_section("tabla"); this.$root.find(".cc-q").focus().val(e.target.value); }, 250));
		this.$root.on("change", "[data-f]", (e) => {
			const k = e.currentTarget.dataset.f;
			this.f[k] = e.currentTarget.type === "checkbox" ? (e.currentTarget.checked ? 1 : 0) : e.currentTarget.value;
			this.vistas.pag_tabla = 1;
			this.render_section("tabla");
		});
		this.$root.on("click", "[data-estado]", (e) => { this.f.estado = $(e.currentTarget).data("estado"); this.tab = "sugerencias"; this.render_section("tabla"); this.ir("tabla"); });
		this.$root.on("click", ".cc-limpiar", () => { Object.keys(this.f).forEach((k) => (this.f[k] = typeof this.f[k] === "number" ? 0 : "")); this.render_section("tabla"); });
		this.$root.on("click", "[data-tab]", (e) => { this.tab = $(e.currentTarget).data("tab"); this.render_section("tabla"); });
		this.$root.on("click", "[data-prov]", (e) => { this.f.proveedor = $(e.currentTarget).data("prov"); this.f.solo_pedido = 1; this.tab = "sugerencias"; this.render_section("tabla"); this.ir("tabla"); });
		this.$root.on("click", "[data-armar]", (e) => this.armar($(e.currentTarget).data("armar")));
		this.$root.on("change", ".cc-proy-item", (e) => this.proyectar(e.target.value));
		this.$root.on("click", "[data-proy]", (e) => { this.proyectar($(e.currentTarget).data("proy")); this.ir("proyeccion"); });
		this.cargar();
	}
	args() { return { sede: this.sede }; }
	ir(s) { const el = this.$root.find(`section[data-s="${s}"]`)[0]; el && el.scrollIntoView({ behavior: "smooth", block: "start" }); }
	estado(e) { const [l, c] = CC_ESTADOS[e] || [e, ""]; return `<span class="e360-badge ${c}">${l}</span>`; }
	item_link(i) { return `<a href="/app/item/${encodeURIComponent(i)}" onclick="event.stopPropagation()" class="cc-ref">${this.esc(i)}</a>`; }
	antes_de_render() {
		if (this.f.proveedor && this.f.proveedor !== "__sin" && !this.data.items.some((i) => i.proveedor === this.f.proveedor)) this.f.proveedor = "";
		if (!this.proy_item) {
			const it = this.data.items || [];
			const c = it.find((i) => i.estado === "ordenar") || it.find((i) => i.estado === "poco" && i.ritmo > 0) || it.find((i) => i.estado === "sin_stock");
			this.proy_item = c ? c.item : null;
		}
	}
	armar(prov) {
		const g = this.data.decision.filas.find((x) => x.proveedor === prov);
		if (!g) return;
		frappe.confirm(`Se creará una <b>orden de compra en borrador</b> para <b>${this.esc(g.nombre)}</b> con ${g.refs} referencias por ${this.cur(g.valor, true)}. La puedes revisar y ajustar antes de enviarla. ¿Continuar?`, () => {
			frappe.call({ method: "luzoft_tablero.api_compras.armar_oc", args: { proveedor: prov, items: g.items }, freeze: true, freeze_message: "Armando la orden…" })
				.then((r) => r.message && frappe.set_route("Form", "Purchase Order", r.message));
		});
	}
	proyectar(item) {
		if (!item) return;
		this.proy_item = item;
		frappe.call({ method: "luzoft_tablero.api_compras.proyeccion", args: { item, sede: this.sede } }).then((r) => { this.proy = r.message; this.render_section("proyeccion"); });
	}

	render() {
		const d = this.data, k = d.kpis, oc = d.oc;
		const sedes = d.config.sedes.map((s) => `<option value="${this.esc(s.name)}" ${s.name === this.sede ? "selected" : ""}>${s.is_group ? "▸ " : ""}${this.esc(s.name)}</option>`).join("");
		this.pintar(
			`<div class="tg-head"><div><div class="tg-hello"><span class="cc-logo">${this.icon("shopping-cart")}</span> Centro de Compras</div>
				<div class="tg-sub">Sugerencias del día · velocidad ponderada · mínimo por rotación · armar órdenes</div></div>
				<div class="tg-controls"><select class="tg-sede cc-sede"><option value="">Todas las bodegas</option>${sedes}</select>
					<button class="tg-btn" data-export="sugerencias">Excel</button><a class="tg-btn" href="/app/configuracion-tablero">Configurar</a>
					<a class="tg-btn" href="/app/executive-360">Executive 360</a><button class="tg-btn tg-refresh">↻ Actualizar</button></div></div>
			<div class="cc-kpis">
				<div class="log-click" data-estado="pedir"><span class="cc-i r">${this.icon("shopping-cart")}</span><div><b class="tg-down">${k.pedir}</b> Pedir hoy<div class="tg-muted">Inversión: ${this.cur(k.inversion, true)}</div></div></div>
				<div class="log-click" data-estado="sin_stock"><span class="cc-i r">${this.icon("package")}</span><div><b class="tg-down">${k.agotados}</b> Agotado con demanda<div class="tg-muted">${k.agotados_por_pedir} por pedir · el resto ya viene en camino</div></div></div>
				<div class="log-click" data-estado="poco"><span class="cc-i a">${this.icon("clock")}</span><div><b>${k.poco}</b> Alcanza para poco<div class="tg-muted">no cubren la reposición</div></div></div>
				<div class="log-click" data-estado="cubierto"><span class="cc-i g">${this.icon("check")}</span><div><b>${k.cubierto}</b> Cubierto<div class="tg-muted">stock suficiente</div></div></div>
				<div class="log-click" data-estado="sin_demanda"><span class="cc-i">${this.icon("moon")}</span><div><b>${k.sin_demanda}</b> Sin demanda<div class="tg-muted">no rotan</div></div></div>
			</div>
			${oc.n ? `<div class="e360-alert bad cc-banner log-click" data-tab="ordenes">🚚 <b>${oc.n} órdenes de compra sin llegar · ${this.cur(oc.valor)}</b> · de ${oc.min} a ${oc.max} días · ${oc.viejas} con más de 15 · reclama al proveedor antes de comprar afuera
				${oc.ventas_esperan ? `<span class="e360-badge r">${oc.ventas_esperan} ventas pagadas las esperan</span>` : ""}</div>` : ""}
			<section data-s="decision"></section>
			<section data-s="tabla"></section>
			<div class="tg-grid-2"><section data-s="proyeccion"></section><section data-s="niveles"></section></div>
			<div class="tg-grid-2"><section data-s="perdidas"></section><section data-s="traslados"></section></div>
			<section data-s="matriz"></section>
			<section data-s="agotarse"></section>
			<div class="tg-foot">Velocidad = 50% última semana + 30% último mes + 20% últimos 3 meses (salidas reales por venta) · Mínimo = reorden del artículo o ${d.config.meses} meses de rotación · Lead time por defecto ${d.config.lead} días</div>`
		);
		if (this.proy_item) this.proyectar(this.proy_item);
	}

	s_decision(d) {
		const x = d.decision;
		if (!x.filas.length) return this.titulo("🎯 Decisión de hoy") + this.vacio("✅ No hay nada que pedir hoy");
		const tarj = (f) => `<div class="cc-prov ${f.proveedor ? "" : "sin"}"><b class="tg-ellipsis">${this.esc(f.nombre)}</b>
			<div class="tg-muted">${f.refs} refs${f.sin_stock ? ` · <span class="tg-down">${f.sin_stock} agotadas</span>` : ""} · <b>${this.cur(f.valor)}</b></div>
			<div class="cc-prov-a"><button class="tg-btn" data-prov="${this.esc(f.proveedor || "__sin")}">Ver</button>
			${f.proveedor ? `<button class="tg-btn cc-armar" data-armar="${this.esc(f.proveedor)}">Armar OC</button>` : `<span class="tg-muted">asigna proveedor en el artículo</span>`}</div></div>`;
		return `<div class="cc-decision"><div class="cc-dec-h"><span class="cc-i b">🎯</span><div><b>Decisión de hoy</b><div class="tg-muted">${x.refs} refs · ${x.proveedores} proveedores</div><div class="tg-mid">${this.cur(x.valor)}</div></div></div>
			<div class="cc-provs">${x.filas.slice(0, 4).map(tarj).join("")}${x.filas.length > 4 ? `<div class="cc-prov mas"><b>+${x.filas.length - 4} proveedores</b><div class="tg-muted">${x.filas.slice(4).reduce((a, f) => a + f.refs, 0)} refs · ${this.cur(x.filas.slice(4).reduce((a, f) => a + f.valor, 0))}</div></div>` : ""}</div></div>`;
	}

	filtrar(items) {
		const f = this.f;
		return items.filter((i) => {
			if (i.estado === "inactivo" && f.estado !== "inactivo") return false;
			if (f.estado === "pedir" && !(i.sugerencia > 0)) return false;
			if (f.estado && f.estado !== "pedir" && f.estado !== "poco" && i.estado !== f.estado) return false;
			if (f.estado === "poco" && !["poco", "ordenar"].includes(i.estado)) return false;
			if (f.solo_pedido && !(i.sugerencia > 0)) return false;
			if (f.solo_venta && !(i.d30 > 0)) return false;
			if (f.marca && i.marca !== f.marca) return false;
			if (f.grupo && i.grupo !== f.grupo) return false;
			if (f.proveedor === "__sin" ? i.proveedor : f.proveedor && i.proveedor !== f.proveedor) return false;
			if (f.tendencia && i.tendencia !== f.tendencia) return false;
			if (f.q && !`${i.item} ${i.nombre}`.toLowerCase().includes(f.q)) return false;
			return true;
		});
	}
	s_tabla(d) {
		const tabs = `<div class="tg-tabs"><button data-tab="sugerencias" class="${this.tab === "sugerencias" ? "on" : ""}">🛒 Sugerencias</button><button data-tab="ordenes" class="${this.tab === "ordenes" ? "on" : ""}">📄 Órdenes de compra <span class="e360-badge">${d.oc.n}</span></button></div>
			<div class="e360-chips cc-chips"><span data-prov="__sin">Sin proveedor <b>${d.kpis.sin_proveedor}</b></span><span>Ya vienen en traslado <b>${d.kpis.en_traslado}</b></span><span>Ya pedidas en OC <b>${d.kpis.en_oc}</b></span></div>`;
		if (this.tab === "ordenes") {
			return `<div class="cc-tabs">${tabs}</div>` + (d.oc.filas.length ? `<table class="tg-table"><thead><tr><th>Orden</th><th>Proveedor</th><th>Pedida</th><th>Días</th><th>Llega</th><th>Recibido</th><th>Pendiente</th></tr></thead><tbody>
				${d.oc.filas.map((o) => `<tr><td>${this.link("Purchase Order", o.name)}</td><td>${this.esc(o.proveedor)}</td><td>${this.fecha(o.fecha)}</td><td class="${o.dias > 15 ? "tg-down" : ""}">${o.dias} d</td>
				<td>${this.fecha(o.llega)} ${o.atraso > 0 ? `<span class="e360-badge r">${o.atraso} d tarde</span>` : ""}</td><td>${this.pct(o.recibido, 0)}</td><td>${this.cur(o.valor, true)}</td></tr>`).join("")}</tbody></table>` : this.vacio("✓ No hay órdenes de compra pendientes de recibir"));
		}
		const items = d.items;
		const uniq = (k) => [...new Set(items.map((i) => i[k]).filter(Boolean))].sort();
		const sel = (k, label, ops, fmt) => `<label class="cc-sel"><span>${label}</span><select data-f="${k}"><option value="">Todos</option>${ops.map((o) => `<option value="${this.esc(o)}" ${this.f[k] === o ? "selected" : ""}>${this.esc(fmt ? fmt(o) : o)}</option>`).join("")}</select></label>`;
		const filas = this.filtrar(items);
		const inv = filas.reduce((a, i) => a + i.inversion, 0);
		this.tablas_export.sugerencias = {
			titulo: "Sugerencias de compra",
			cols: ["Estado", "Referencia", "Producto", "Marca", "Stock", "Venta 7 días", "Venta 30 días", "Mínimo", "Velocidad u/día", "Días de stock", "Sugerencia", "Inversión", "Tendencia", "Proveedor", "En OC", "En traslado", "En otras bodegas"],
			rows: filas.map((i) => [CC_ESTADOS[i.estado][0], i.item, i.nombre, i.marca, i.stock, i.d7, i.d30, i.minimo, i.ritmo, i.dias, i.sugerencia, i.inversion, i.tendencia, i.proveedor, i.en_oc, i.traslado, i.otras_sedes]),
		};
		const pg = this.paginar("tabla", filas, 25);
		const listas = d.config.listas;
		const margen = (i) => listas.length ? `<div class="cc-mg">${listas.map((l, n) => { const v = i.margenes[l]; return `<span title="${this.esc(l)}">P${n + 1} <b class="${v === null || v === undefined ? "tg-muted" : v < 15 ? "tg-amber" : "tg-up"}">${v === null || v === undefined ? "—" : this.pct(v, 0)}</b></span>`; }).join("")}</div>` : "";
		return `<div class="cc-tabs">${tabs}</div>
			<div class="cc-filtros"><input class="form-control cc-q" placeholder="Buscar por referencia o nombre del producto…" value="${this.esc(this.f.q)}">
				<label class="tg-check"><input type="checkbox" data-f="solo_pedido" ${this.f.solo_pedido ? "checked" : ""}> Solo con pedido sugerido</label>
				<label class="tg-check"><input type="checkbox" data-f="solo_venta" ${this.f.solo_venta ? "checked" : ""}> Solo con venta</label>
				<button class="tg-btn cc-limpiar">✕ Limpiar</button></div>
			<div class="cc-filtros">${sel("estado", "Alerta", ["pedir", "sin_stock", "ordenar", "poco", "cubierto", "sin_demanda", "inactivo"], (o) => (o === "pedir" ? "Pedir hoy" : CC_ESTADOS[o][0]))}
				${sel("marca", "Marca", uniq("marca"))}${sel("grupo", "Categoría", uniq("grupo"))}${sel("proveedor", "Proveedor", uniq("proveedor"))}
				${sel("tendencia", "Tendencia", Object.keys(CC_TEND), (o) => CC_TEND[o][0])}</div>
			${this.titulo("Sugerencias por producto", `${this.sede ? this.esc(this.sede) : "Todas las bodegas"} · ${filas.length} producto(s) · <b>inversión sugerida (filtro): ${this.cur(inv, true)}</b>`)}
			<div class="cc-scroll"><table class="tg-table cc-tabla"><thead><tr><th>Estado</th><th>Referencia · producto</th><th>Stock</th><th>7 días</th><th>Mínimo</th><th>Ritmo</th><th>Días</th><th>Sugerencia</th><th>Tendencia</th><th>Proveedor</th>${listas.length ? "<th>Margen</th>" : ""}</tr></thead><tbody>
			${pg.filas.map((i) => `<tr class="log-click" data-proy="${this.esc(i.item)}" title="Toca para ver su proyección">
				<td>${this.estado(i.estado)}</td>
				<td>${this.item_link(i.item)} ${i.marca ? `<span class="e360-badge">${this.esc(i.marca)}</span>` : ""}<div class="tg-muted tg-ellipsis">${this.esc(i.nombre)}</div></td>
				<td><b class="${i.stock <= 0 ? "tg-down" : ""}">${this.num(i.stock)}</b>${i.otras_sedes ? `<div class="tg-muted">${this.num(i.otras_sedes)} en otras</div>` : ""}</td>
				<td>${this.num(i.d7)}</td><td class="tg-blue"><b>${this.num(i.minimo)}</b></td><td>${this.num(i.ritmo, 2)}/d</td>
				<td class="${i.dias !== null && i.dias <= i.lead ? "tg-down" : ""}"><b>${i.stock <= 0 && i.ritmo > 0 ? "HOY" : i.dias === null ? "—" : this.num(i.dias, 0) + " d"}</b></td>
				<td><b class="tg-blue">${i.sugerencia ? this.num(i.sugerencia) + " u" : "—"}</b>${i.en_oc ? `<div><span class="e360-badge g">+${this.num(i.en_oc)} en ${this.esc(i.oc || "OC")}</span></div>` : ""}${i.traslado ? `<div><span class="e360-badge b">${this.num(i.traslado)} en traslado</span></div>` : ""}</td>
				<td class="${CC_TEND[i.tendencia][1]}">${CC_TEND[i.tendencia][0]}</td>
				<td>${i.proveedor ? this.esc(i.proveedor) : '<span class="tg-muted">— asignar —</span>'}</td>${listas.length ? `<td>${margen(i)}</td>` : ""}</tr>`).join("") || `<tr><td colspan="11" class="tg-empty">Nada con esos filtros</td></tr>`}
			</tbody></table></div>${pg.pie}
			<div class="cc-politica">🎯 <b>Política general:</b> mantener stock para cubrir <b>${d.config.meses}</b> meses de rotación. El mínimo = el mayor entre el nivel de reorden del artículo y rotación × meses. <a class="tg-link" href="/app/configuracion-tablero">Cambiar</a></div>`;
	}

	s_proyeccion(d) {
		const p = this.proy;
		const crit = d.items.filter((i) => i.ritmo > 0 && ["sin_stock", "ordenar", "poco"].includes(i.estado)).slice(0, 60);
		const sel = `<select class="tg-sede cc-proy-item">${crit.map((i) => `<option value="${this.esc(i.item)}" ${i.item === this.proy_item ? "selected" : ""}>${i.estado === "sin_stock" ? "🚨" : "⚠️"} ${this.esc(i.item)} · ${this.esc((i.nombre || "").slice(0, 30))}</option>`).join("")}</select>`;
		if (!p) return this.titulo("📈 Proyección de stock a 60 días", "fecha estimada de agotamiento si no compras", sel) + this.vacio("Escoge un producto");
		const W = 600, H = 220, PAD = 28, n = p.serie.length;
		const max = Math.max(...p.serie, p.minimo, 1) * 1.1;
		const X = (i) => PAD + (i / (n - 1)) * (W - 2 * PAD), Y = (v) => H - PAD - (v / max) * (H - 2 * PAD);
		const path = p.serie.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(" ");
		const svg = `<svg class="tg-linechart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
			<line x1="${PAD}" x2="${W - PAD}" y1="${Y(p.minimo)}" y2="${Y(p.minimo)}" class="meta"/><text x="${W - PAD}" y="${Y(p.minimo) - 6}" text-anchor="end" class="lbl" style="fill:var(--tg-amber)">Mínimo: ${this.num(p.minimo)}</text>
			<line x1="${X(Math.min(p.lead, n - 1))}" x2="${X(Math.min(p.lead, n - 1))}" y1="${PAD}" y2="${H - PAD}" class="ideal" stroke-dasharray="4 4"/><text x="${X(Math.min(p.lead, n - 1)) + 4}" y="${H - PAD - 8}" class="tick">un pedido hoy llega en ${p.lead} d</text>
			${p.agota !== null ? `<line x1="${X(p.agota)}" x2="${X(p.agota)}" y1="${PAD}" y2="${H - PAD}" style="stroke:var(--tg-red)" stroke-dasharray="3 3"/><text x="${X(p.agota) + 4}" y="${PAD + 14}" class="lbl" style="fill:var(--tg-red)">${p.agota ? "Agotado día " + p.agota : "Ya agotado"}</text>` : ""}
			<path d="${path}" class="real"/><text x="${PAD + 4}" y="${Math.max(Y(p.serie[0]) - 6, PAD + 30)}" class="lbl b">Stock hoy: ${this.num(p.serie[0])}</text>
			${[0, 15, 30, 45, 60].filter((t) => t < n).map((t) => `<text x="${X(t)}" y="${H - 6}" text-anchor="middle" class="tick">${t ? "D+" + t : "Hoy"}</text>`).join("")}</svg>`;
		const nivel = p.agota !== null && p.agota <= p.lead ? `<div class="tg-down"><b>🚨 CRÍTICO</b> · ${p.agota ? `Agotamiento estimado: ${this.fecha(p.fecha_agota)} (día +${p.agota})` : "Ya está agotado"} · el proveedor tarda ${p.lead} d</div>`
			: p.agota !== null ? `<div class="tg-amber">⚠ Se agota el ${this.fecha(p.fecha_agota)} (día +${p.agota}) · pedir antes del día ${p.agota - p.lead}</div>` : `<div class="tg-up">✅ Alcanza más de 60 días</div>`;
		return this.titulo("📈 Proyección de stock a 60 días", "si no compras nada (lo que viene en OC entra en su fecha)", sel) + svg + nivel +
			`<div class="tg-muted">Vende ${this.num(p.ritmo, 2)} u/día · sugerencia ${this.num(p.sugerencia)} u${p.proveedor ? " · " + this.esc(p.proveedor) : ""}</div>`;
	}
	s_niveles(d) {
		const max = Math.max(...d.niveles.map((n) => n.n), 1);
		const col = { sin_stock: "var(--tg-red)", ordenar: "var(--tg-amber)", poco: "#f97316", cubierto: "var(--tg-green)", sin_demanda: "#64748b", inactivo: "#475569" };
		return this.titulo("📊 Distribución por nivel de alerta", "cuántos productos y cuánto dinero (inversión sugerida) por nivel") +
			d.niveles.map((n) => `<div class="cc-nivel log-click" data-estado="${n.key}"><div><b>${n.label}</b><span class="tg-muted">${this.num(n.n)} producto(s)${n.valor ? ` · ${this.cur(n.valor, true)}` : ""}</span></div>
				<div class="tg-hb"><span style="width:${(100 * n.n) / max}%;background:${col[n.key]}"></span></div></div>`).join("");
	}
	s_perdidas(d) {
		const p = d.perdidas;
		const max = Math.max(...p.filas.map((f) => f.valor), 1);
		return this.titulo("💸 Ventas perdidas por agotado", "cotizaciones vivas (30 días) que piden referencias hoy sin stock") +
			(p.refs ? `<div class="cc-big"><b class="tg-down">${this.cur(p.total, true)}</b> <span class="tg-muted">en cotizaciones vivas que piden ${p.refs} referencia(s) agotada(s) · ${this.num(p.unidades)} unidades</span></div>
				${p.filas.map((f) => `<div class="cc-perd log-click" data-proy="${this.esc(f.item)}"><div><span class="cc-ref">${this.esc(f.item)}</span> · ${this.esc((f.nombre || "").slice(0, 45))}</div>
					<div class="r"><b class="tg-down">${this.cur(f.valor, true)}</b> <span class="tg-muted">${this.num(f.qty)}u en ${f.cot} cotización(es)</span></div>
					<div class="tg-hb" style="grid-column:1/-1;max-width:none"><span style="width:${(100 * f.valor) / max}%;background:var(--tg-red)"></span></div></div>`).join("")}
				<div class="tg-muted tg-top">Valor a precio cotizado. Reponer estas referencias convierte cotizaciones abiertas en ventas.</div>` : this.vacio("✅ Ninguna cotización viva pide productos agotados"));
	}
	s_traslados(d) {
		const t = d.traslados;
		if (!t.sede) return this.titulo("🔁 Traslado antes que compra", "críticos de una bodega con stock en las otras") + this.vacio("Escoge una bodega arriba para ver qué traer de las otras antes de comprar");
		return this.titulo("🔁 Traslado antes que compra", `críticos de ${this.esc(t.sede)} con stock disponible en otras bodegas`) +
			(t.n ? `<div class="tg-muted"><b class="tg-blue">${t.n}</b> referencia(s) crítica(s) aquí tienen stock en otra bodega — traslada antes de comprar:</div>
				${t.filas.map((i) => `<div class="tg-li"><span class="tg-rank">🔁</span><div><span class="cc-ref">${this.esc(i.item)}</span> · ${this.esc((i.nombre || "").slice(0, 38))}<div class="tg-muted">${CC_ESTADOS[i.estado][0].toLowerCase()} · vende ${this.num(i.ritmo * 7)}u/7d</div></div>
					<div class="r">${i.otras.map((o) => `<div><b>${this.num(o.qty)}</b> <span class="tg-muted">en ${this.esc(o.bodega)}</span></div>`).join("")}</div></div>`).join("")}
				<a class="tg-btn tg-top" href="/app/stock-entry/new?stock_entry_type=Material%20Transfer">🚚 Crear traslado</a>` : this.vacio("✅ Nada crítico que se pueda traer de otra bodega"));
	}
	s_matriz(d) {
		const m = d.matriz, c = m.cuadros || {};
		const q = (k, cls, emo, t, sub, accion) => { const x = c[k] || { n: 0, top: [] }; return `<div class="cc-cuad ${cls}"><div class="h"><b>${emo} ${t}</b><span>${x.n}</span></div><div class="tg-muted">${sub}</div>
			${x.top.map((i) => `<div class="cc-qi log-click" data-proy="${this.esc(i.item)}"><span><span class="cc-ref">${this.esc(i.item)}</span> ${this.esc((i.nombre || "").slice(0, 26))}</span><span class="tg-muted">${this.num(i.ritmo * 7)}u/7d · ${i.dias === null ? "—" : this.num(i.dias, 0) + "d"}</span></div>`).join("")}
			${x.n > 5 ? `<div class="tg-muted">+ ${x.n - 5} más (filtra la tabla para verlos)</div>` : ""}<div class="cc-acc">→ ${accion}</div></div>`; };
		return this.titulo("🎯 Matriz de decisión de compras", "Urgencia (¿alcanza el stock al próximo pedido?) × Importancia (¿qué tanto vende?) · según el movimiento real") +
			`<div class="cc-matriz">${q("urgente_importante", "r", "🔴", "Urgente e importante", "Se venden bien y no alcanzan al próximo pedido", "Pedir HOY — prioridad absoluta")}
			${q("urgente", "a", "🟠", "Urgente", "Se agotan pronto, venta moderada", "Incluir en la próxima OC")}
			${q("importante", "b", "🔵", "Importante, aún con stock", "Los que más venden — vigilar cobertura", "Planear compra con calma")}
			${q("baja", "", "⚪", "Venta baja", "Se mueven poco y hay tiempo", "Revisar en la compra mensual")}</div>
			<div class="tg-muted tg-top">Importante = vende ≥ la mediana semanal (${this.num(m.corte, 1)} u). Urgente = el inventario no alcanza al tiempo de entrega del proveedor.</div>`;
	}
	s_agotarse(d) {
		const a = d.agotarse;
		const max = Math.max(...a.map((i) => i.dias || 0), 1);
		return this.titulo("⏳ Los próximos en agotarse", "top 10 por días de inventario restantes según la venta real · la acción del día") +
			(a.map((i) => `<div class="cc-ago log-click" data-proy="${this.esc(i.item)}"><div><span class="cc-ref">${this.esc(i.item)}</span> · ${this.esc((i.nombre || "").slice(0, 50))}</div>
				<div class="r"><b class="${i.dias <= i.lead ? "tg-down" : "tg-amber"}">${i.dias < 1 ? "¡HOY!" : this.num(i.dias, 0) + " día(s)"}</b> <span class="tg-muted">· vende ${this.num(i.ritmo, 1)}/día · quedan ${this.num(i.stock)}</span></div>
				<div class="tg-hb" style="grid-column:1/-1;max-width:none"><span style="width:${Math.max((100 * i.dias) / max, 3)}%;background:${i.dias <= i.lead ? "var(--tg-red)" : "var(--tg-amber)"}"></span></div></div>`).join("") || this.vacio("Nada en riesgo de agotarse")) +
			`<div class="tg-muted tg-top">Rojo: se agota antes de que alcance a llegar un pedido (tiempo de entrega del proveedor). Pide hoy.</div>`;
	}
}
