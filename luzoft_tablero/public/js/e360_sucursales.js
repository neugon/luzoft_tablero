// Executive 360 · Comparativo de Sucursales (Gerencia → Principal). Cada sucursal: empresa, sede o las dos.
window.E360Sucursales = class E360Sucursales extends E360Base {
	constructor(page) {
		super(page, { metodo: "luzoft_tablero.api_sucursales.get_comparativo", periodos: [] });
		this.per = "mes";
		this.$root.on("click", "[data-per]", (e) => {
			const p = $(e.currentTarget).data("per");
			if (p !== "custom") { this.per = p; return this.cargar(); }
			const d = new frappe.ui.Dialog({
				title: "Periodo personalizado",
				fields: [{ fieldname: "desde", label: "Desde", fieldtype: "Date", reqd: 1 }, { fieldname: "hasta", label: "Hasta", fieldtype: "Date", reqd: 1, default: frappe.datetime.get_today() }],
				primary_action_label: "Aplicar",
				primary_action: (v) => { this.per = "custom"; this.custom = [v.desde, v.hasta]; d.hide(); this.cargar(); },
			});
			d.show();
		});
		this.cargar();
	}
	args() { return { periodo: this.per, desde: (this.custom || [])[0], hasta: (this.custom || [])[1] }; }
	rango() { return this.data ? [this.data.rango.desde, this.data.rango.hasta] : super.rango(); }
	base(s) { const f = {}; if (s.sede) f.sede = s.sede; if (this.data.modo !== "sedes" || s.empresa) f.empresa = s.empresa; return f; }

	render() {
		const d = this.data, S = d.sucursales;
		const per = [["hoy", "Hoy"], ["mes", "Este mes"], ["anio", "Este año"], ["historico", "Histórico"], ["custom", "📅 Personalizado"]];
		const etiqueta = { hoy: "Hoy", mes: "Este mes", anio: "Este año", historico: "Histórico", custom: `${this.fecha(d.rango.desde)} → ${this.fecha(d.rango.hasta)}` }[d.periodo];
		const cab = `<div class="tg-head"><div><div class="tg-hello">📊 Comparativo de Sucursales</div>
			<div class="tg-sub">${S.map((s) => this.esc(s.nombre)).join(" vs ") || "Sucursales"} · ventas, utilidad, cartera, CxP, inventario y recaudo</div></div>
			<div class="tg-controls"><a class="tg-btn" href="/app/configuracion-tablero" title="Definir sucursales">${this.icon("settings")} Sucursales</a><button class="tg-btn tg-refresh">↻</button></div></div>
			<div class="su-per">${per.map(([k, l]) => `<button data-per="${k}" class="${d.periodo === k ? "on" : ""}">${l}</button>`).join("")}
				<span class="tg-muted">Comparando <b>${S.map((s) => this.esc(s.codigo)).join(" vs ")}</b> · ${etiqueta}</span></div>
			${d.modo !== "config" ? `<div class="e360-alert sm" style="margin-bottom:12px">ⓘ Comparando automáticamente ${d.modo === "empresas" ? "las empresas" : "las sedes con ventas"}. Para elegir qué se compara (y la bodega de cada una) usa <a href="/app/configuracion-tablero">Configuracion Tablero → Sucursales a comparar</a>.</div>` : ""}`;
		if (S.length < 2) {
			return this.pintar(cab + `<div class="tg-card tg-empty"><h3>Necesito al menos dos sucursales para comparar</h3>
				Hoy hay ${S.length === 1 ? "una sola sede o empresa con ventas" : "ninguna sucursal"}. Define las sucursales en
				<a href="/app/configuracion-tablero">Configuracion Tablero → Sucursales a comparar</a>: código (MED, CALI…), empresa, sede (centro de costo o sucursal) y bodega.</div>`);
		}
		this.pintar(cab + `
			<div class="su-cards">${S.map((s) => `<div class="su-card" style="--c:${s.color}"><h4>${this.esc(s.nombre)}</h4>
				<div class="su-grid">
					<div><small>Ventas (neto)</small><b class="tg-drill" ${this.da({ vista: "ventas", ...this.base(s) })}>${this.cur(s.venta, true)}</b></div>
					<div><small>Utilidad</small><b class="tg-green tg-drill" ${this.da({ vista: "ventas", nivel: "Factura", ...this.base(s) })}>${this.cur(s.utilidad, true)}</b></div>
					<div><small>Margen</small><b>${this.pct(s.margen)}</b></div><div><small>Facturas</small><b>${this.num(s.facturas)}</b></div>
					<div><small>Cartera</small><b class="tg-drill" ${this.da({ vista: "cxc", ...this.base(s) })}>${this.cur(s.cartera, true)}</b></div>
					<div><small>Vencida</small><b class="tg-down tg-drill" ${this.da({ vista: "cxc", solo_vencido: 1, ...this.base(s) })}>${this.cur(s.vencida, true)}</b></div>
				</div></div>`).join("")}</div>
			<div class="su-metricas">${this.metricas(S).join("")}</div>
			<div class="tg-grid-2"><section data-s="edades"></section><section data-s="tendencia"></section></div>
			<div class="tg-foot">${e360_txt().totales ? "Venta = Total facturado con IVA, neto de notas crédito · Utilidad = Total neto" : "Venta = neta sin IVA y de notas crédito"} · 🏆 = la mejor en cada indicador · toca "ver detalle" o una cifra para ver de dónde sale</div>`);
	}

	metricas(S) {
		const M = [
			["💰 " + e360_txt().venta, "Total facturado del período", "venta", "cur", "alto", { vista: "ventas" }],
			[e360_txt().totales ? "📈 Utilidad (total neto)" : "📈 Utilidad bruta", e360_txt().totales ? "Total neto sin IVA, neto de NC" : "Precio − costo, neto de NC · clic para ver pérdidas", "utilidad", "cur", "alto", { vista: "ventas", margen_max: 0 }],
			["🎯 Margen bruto", "Utilidad ÷ ventas", "margen", "pct", "alto", { vista: "ventas", nivel: "Artículo" }],
			["🧾 Nº de facturas", "Documentos de venta del período", "facturas", "num", "alto", { vista: "ventas", nivel: "Factura" }],
			["🎟 Ticket promedio", "Venta neta ÷ # facturas", "ticket", "cur", "alto", { vista: "ventas", nivel: "Factura" }],
			["💵 Recaudo del período", "Abonos recibidos", "recaudo", "cur", "alto", { vista: "recaudos" }],
			["🗂 Cartera por cobrar", "Saldo pendiente actual (CxC)", "cartera", "cur", null, { vista: "cxc" }],
			["⚠️ Cartera vencida", "Facturas ya vencidas · menos es mejor", "vencida", "cur", "bajo", { vista: "cxc", solo_vencido: 1 }],
			["🏷 Cuentas por pagar", "Saldo a proveedores (CxP)", "cxp", "cur", null, { vista: "cxp" }],
			["📦 Valor de inventario", "A costo, bodegas de la sucursal", "inventario", "cur", null, { vista: "inventario" }],
			["🥧 Participación en ventas", "% del total entre sucursales", "participacion", "pct", "alto", null],
			["📊 Crecimiento", `Ventas vs período anterior · vs ${this.data.anterior.desde} → ${this.data.anterior.hasta}`, "crecimiento", "var", "alto", null],
			["⏳ DSO · días de cartera", "Cartera ÷ ventas × días · menos es mejor", "dso", "dias", "bajo", null],
			["🔄 Rotación de inventario", "Costo de lo vendido ÷ inventario · veces en el período", "rotacion", "veces", "alto", null],
			["✅ Efectividad de recaudo", "Recaudado ÷ facturado (con IVA)", "efectividad", "pct", "alto", null],
		];
		const fmt = (t, v) => v === null || v === undefined ? "—" : t === "cur" ? this.cur(v, true) : t === "pct" ? this.pct(v) : t === "var" ? `<span class="${v < 0 ? "tg-down" : "tg-up"}">${v > 0 ? "+" : ""}${this.pct(v)}</span>`
			: t === "dias" ? `${this.num(v)} d` : t === "veces" ? `${this.num(v, 2)}×` : this.num(v);
		return M.map(([t, sub, k, tipo, mejor, drill]) => {
			const vals = S.map((s) => s[k]).filter((v) => v !== null && v !== undefined);
			if (!vals.length) return "";
			const max = Math.max(...vals.map((v) => Math.abs(v)), 1e-9);
			const top = mejor === "alto" ? Math.max(...vals) : mejor === "bajo" ? Math.min(...vals) : null;
			const ganador = top !== null && vals.length > 1 && vals.filter((v) => v === top).length === 1;
			const det = drill ? `<a class="tg-link tg-drill" ${this.da(drill)}>ver detalle ›</a>` : "";
			return `<div class="tg-card su-m"><div class="tg-title"><div><h3>${t}</h3><div class="tg-muted">${sub}</div></div>${det}</div>
				${S.map((s) => { const v = s[k]; return `<div class="su-row ${drill ? "tg-drill" : ""}" ${drill ? this.da({ ...drill, ...this.base(s) }) : ""}><b style="color:${s.color}">${this.esc(s.codigo)}</b>
					<div class="tg-hb"><span style="width:${v === null || v === undefined ? 0 : Math.max((100 * Math.abs(v)) / max, 2)}%;background:${s.color};opacity:${tipo === "var" && v < 0 ? 0.55 : 1}"></span></div>
					<span class="v">${fmt(tipo, v)}${ganador && v === top ? " 🏆" : ""}</span></div>`; }).join("")}</div>`;
		});
	}

	s_edades(d) {
		const col = { por_vencer: "#10b981", "1-30": "#d97706", "31-60": "#f97316", "61-90": "#ef4444", "90+": "#991b1b" };
		const lbl = { por_vencer: "Al día", "1-30": "1–30 d", "31-60": "31–60 d", "61-90": "61–90 d", "90+": "+90 d" };
		return this.titulo("🗂 Cartera por edades", "Distribución del saldo por antigüedad") +
			d.sucursales.map((s) => { const tot = Object.values(s.edades).reduce((a, b) => a + b, 0) || 1;
				return `<div class="su-edad"><div><b style="color:${s.color}">${this.esc(s.codigo)}</b><span class="tg-muted">${this.cur(s.cartera, true)}</span></div>
				<div class="tg-stackbar lg">${Object.keys(col).map((k) => `<span class="tg-drill" ${this.da({ vista: "cxc", edad: k, ...this.base(s) })} title="${lbl[k]}: ${this.cur(s.edades[k], true)}" style="width:${(100 * Math.max(s.edades[k], 0)) / tot}%;background:${col[k]}"></span>`).join("")}</div></div>`; }).join("") +
			`<div class="su-ley">${Object.keys(col).map((k) => `<span><i style="background:${col[k]}"></i>${lbl[k]}</span>`).join("")}</div>`;
	}
	s_tendencia(d) {
		const W = 560, H = 220, PX = 30, PY = 20, n = d.meses.length;
		const max = Math.max(...d.sucursales.flatMap((s) => s.tendencia), 1);
		const X = (i) => PX + (i * (W - 2 * PX)) / (n - 1), Y = (v) => H - PY - (v / max) * (H - 2 * PY - 10);
		const mes = (m) => new Date(m + "-15T12:00:00").toLocaleDateString("es-CO", { month: "short" });
		return this.titulo("📈 Tendencia de ventas", `${e360_txt().totales ? "Con IVA" : "Neto sin IVA"} · últimos 6 meses`) +
			`<svg class="tg-linechart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
				${[0.33, 0.66, 1].map((f) => `<line x1="${PX}" x2="${W - PX}" y1="${Y(max * f)}" y2="${Y(max * f)}" class="meta"/>`).join("")}
				${d.sucursales.map((s) => `<path d="${s.tendencia.map((v, i) => `${i ? "L" : "M"}${X(i)} ${Y(v)}`).join(" ")}" fill="none" stroke="${s.color}" stroke-width="2.5"/>
					${s.tendencia.map((v, i) => `<circle cx="${X(i)}" cy="${Y(v)}" r="3.5" fill="${s.color}"><title>${this.esc(s.codigo)} · ${mes(d.meses[i])}: ${this.cur(v, true)}</title></circle>`).join("")}`).join("")}
				${d.meses.map((m, i) => `<text x="${X(i)}" y="${H - 2}" text-anchor="middle" class="tick">${mes(m)}</text>`).join("")}
			</svg><div class="su-ley">${d.sucursales.map((s) => `<span><i style="background:${s.color};height:3px;width:18px"></i>${this.esc(s.codigo)}</span>`).join("")}</div>`;
	}
};
