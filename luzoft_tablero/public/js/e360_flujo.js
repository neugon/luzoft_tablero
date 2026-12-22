// Executive 360 · Flujo de Caja Proyectado (Gerencia → Principal).
window.E360Flujo = class E360Flujo extends E360Base {
	constructor(page) {
		super(page, { metodo: "luzoft_tablero.api_flujo.get_flujo", periodos: [] });
		this.dias = 90;
		this.$root.on("click", "[data-dias]", (e) => { this.dias = $(e.currentTarget).data("dias"); this.cargar(); });
		this.$root.on("click", ".fl-agregar", () => this.agregar());
		this.$root.on("click", "[data-quitar]", (e) => this.llamar("quitar_recurrente", { idx: $(e.currentTarget).data("quitar") }));
		this.$root.on("click", ".fl-minimo", () => this.llamar("guardar_minimo", { valor: this.$root.find(".fl-min-v").val() }));
		this.cargar();
	}
	args() { return { dias: this.dias }; }
	llamar(m, args) {
		return frappe.call({ method: "luzoft_tablero.api_flujo." + m, args, freeze: true }).then(() => { frappe.show_alert({ message: "Guardado · recalculando", indicator: "green" }); this.cargar(); });
	}
	agregar() {
		const $f = this.$root.find(".fl-form");
		const v = (k) => $f.find(`[name="${k}"]`).val();
		this.llamar("agregar_recurrente", { concepto: v("concepto"), valor: v("valor"), frecuencia: v("frecuencia"), dia: v("dia"), tipo: v("tipo"), mes: v("mes") });
	}
	M(v) { // $289,4 M · $4,44 mil M
		const a = Math.abs(flt(v)), s = v < 0 ? "-" : "";
		if (a >= 1e9) return `${s}$${(a / 1e9).toLocaleString("es-CO", { maximumFractionDigits: 2 })} mil M`;
		if (a >= 1e6) return `${s}$${(a / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} M`;
		return `${s}$${Math.round(a).toLocaleString("es-CO")}`;
	}
	dia(iso) { return new Date(iso + "T12:00:00").toLocaleDateString("es-CO", { day: "numeric", month: "short" }).replace(".", ""); }

	render() {
		const d = this.data, H = d.dias;
		const est = { sano: ["✅ Caja sana en el horizonte", "ok", `El punto más bajo proyectado (${this.M(d.punto_bajo)} el ${this.dia(d.fecha_punto_bajo)}) se mantiene por encima de tu mínimo de ${this.M(d.minimo)}.`],
			alerta: ["⚠ La caja baja de tu mínimo", "", `El ${this.dia(d.fecha_punto_bajo)} el saldo llegaría a ${this.M(d.punto_bajo)}, por debajo de tu mínimo de ${this.M(d.minimo)}. Revisa cobros y pagos de esas semanas.`],
			riesgo: ["🚨 Caja en rojo", "bad", `El ${this.dia(d.fecha_punto_bajo)} el saldo llegaría a ${this.M(d.punto_bajo)}: faltaría plata para cubrir los pagos. Anticipa cobros o negocia plazos.`] }[d.estado];
		const b = d.bancos;
		this.pintar(`<div class="tg-head"><div><div class="tg-hello">📈 Flujo de Caja Proyectado</div>
				<div class="tg-sub">Pronóstico 30/60/90 días con el comportamiento de pago real de tus clientes y proveedores</div></div></div>
			<div class="fl-bar"><div>${[30, 60, 90].map((x) => `<button data-dias="${x}" class="${H === x ? "on" : ""}">${x} días</button>`).join("")}<button class="tg-refresh">↻ Actualizar</button></div>
				<span class="tg-muted">Calculado ${d.calculado}</span></div>
			<div class="fl-kpis">
				<div><small>Saldo hoy (caja + bancos)</small><b>${this.M(d.saldo_hoy)}</b><span>según contabilidad (${b.cuentas} cuenta(s)${b.prefijo ? " " + b.prefijo : ""})</span></div>
				<div><small>Punto más bajo</small><b class="${d.punto_bajo < d.minimo ? "tg-down" : "tg-green"}">${this.M(d.punto_bajo)}</b><span>el ${this.dia(d.fecha_punto_bajo)}</span></div>
				<div><small>Entradas ${H}d</small><b>${this.M(d.entradas)}</b><span>cartera + contado + estimados</span></div>
				<div><small>Salidas ${H}d</small><b>${this.M(d.salidas)}</b><span>proveedores + nómina + recurrentes</span></div>
				<div><small>Saldo al día ${H}</small><b class="${d.saldo_final < 0 ? "tg-down" : ""}">${this.M(d.saldo_final)}</b><span>mínimo deseado: ${this.M(d.minimo)}</span></div>
			</div>
			<div class="e360-alert ${est[1]} fl-alert"><b>${est[0]}</b><div>${est[2]}</div></div>
			<section data-s="grafica"></section>
			<div class="fl-dos"><section data-s="semanas"></section><section data-s="recurrentes"></section></div>
			<section data-s="supuestos"></section>`);
	}
	s_grafica(d) {
		const W = 1000, Hh = 240, PX = 40, PT = 20, PB = 30, s = d.serie, n = s.length - 1;
		const vals = s.map((x) => x.saldo).concat([d.minimo, 0]);
		const mx = Math.max(...vals), mn = Math.min(...vals), rg = mx - mn || 1;
		const X = (i) => PX + (i * (W - 2 * PX)) / n, Y = (v) => PT + ((mx - v) / rg) * (Hh - PT - PB);
		const linea = s.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(x.saldo).toFixed(1)}`).join(" ");
		const area = `${linea} L${X(n)} ${Y(Math.max(mn, 0))} L${X(0)} ${Y(Math.max(mn, 0))} Z`;
		const ie = s.findIndex((x) => x.estimado);
		const pb = s.findIndex((x) => x.fecha === d.fecha_punto_bajo);
		const meses = s.map((x, i) => [x, i]).filter(([x, i]) => i === 0 || x.fecha.endsWith("-01"));
		return this.titulo(`📈 Proyección diaria de saldo — próximos ${d.dias} días`) +
			`<svg class="tg-linechart fl-chart" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none">
				${ie > 0 ? `<rect x="${X(ie)}" y="${PT - 8}" width="${X(n) - X(ie)}" height="${Hh - PT - PB + 8}" class="fl-est"/><text x="${X(ie) + 6}" y="${PT + 6}" class="tick">estimado →</text>` : ""}
				<path d="${area}" class="fl-area"/>
				<line x1="${PX}" x2="${W - PX}" y1="${Y(0)}" y2="${Y(0)}" class="fl-cero"/><text x="${PX + 4}" y="${Y(0) + 12}" class="tick" style="fill:var(--tg-red)">$0</text>
				${d.minimo ? `<line x1="${PX}" x2="${W - PX}" y1="${Y(d.minimo)}" y2="${Y(d.minimo)}" class="fl-min"/><text x="${W - PX}" y="${Y(d.minimo) - 6}" text-anchor="end" class="lbl" style="fill:#d97706">mínimo ${this.M(d.minimo)}</text>` : ""}
				<path d="${linea}" class="fl-linea"/>
				<circle cx="${X(pb)}" cy="${Y(d.punto_bajo)}" r="5" class="fl-pb"/><text x="${Math.min(X(pb) + 8, W - 160)}" y="${Y(d.punto_bajo) - 8}" class="lbl">${this.M(d.punto_bajo)}</text>
				${meses.map(([x, i]) => `<text x="${X(i)}" y="${Hh - 8}" text-anchor="${i ? "middle" : "start"}" class="tick">${this.dia(x.fecha)}</text>`).join("")}
				${s.filter((_, i) => i % 3 === 0).map((x) => `<rect x="${X(s.indexOf(x)) - 6}" y="${PT}" width="12" height="${Hh - PT - PB}" fill="transparent"><title>${this.dia(x.fecha)}: ${this.M(x.saldo)}${x.entradas !== undefined ? ` · entra ${this.M(x.entradas)} · sale ${this.M(x.salidas)}` : ""}</title></rect>`).join("")}
			</svg>
			<div class="tg-muted">La línea punteada horizontal es tu mínimo de caja.${d.inicio_estimado ? ` Desde el <b>${this.dia(d.inicio_estimado)}</b> la curva incluye recaudo <b>estimado</b> de ventas a crédito futuras (${this.M(d.supuestos.credito)}/día hábil, tu ritmo real de los últimos 60 días).` : ""}</div>`;
	}
	s_semanas(d) {
		return this.titulo("📅 Detalle semanal") +
			`<table class="tg-table fl-sem"><thead><tr><th>Semana</th><th class="r">Entradas</th><th class="r">Salidas</th><th class="r">Neto</th><th class="r">Saldo final</th></tr></thead><tbody>
			${d.semanas.map((w) => `<tr><td>${this.dia(w.desde)} – ${this.dia(w.hasta)}</td><td class="r tg-green">${this.M(w.entradas)}</td><td class="r">${this.M(w.salidas)}</td>
				<td class="r ${w.neto < 0 ? "tg-down" : "tg-green"}">${this.M(w.neto)}</td><td class="r"><b class="${w.saldo < d.minimo ? "tg-down" : ""}">${this.M(w.saldo)}</b></td></tr>`).join("")}</tbody></table>`;
	}
	s_recurrentes(d) {
		const op = (a, sel) => a.map((x) => `<option ${x === sel ? "selected" : ""}>${x}</option>`).join("");
		return this.titulo("🔁 Pagos recurrentes (arriendos, cuotas, impuestos…)") +
			`<div class="tg-muted">La nómina ya está incluida automáticamente. Agrega aquí arriendos, cuotas de créditos e impuestos para afinar el pronóstico.</div>
			${d.recurrentes.length ? `<table class="tg-table sm fl-rec"><tbody>${d.recurrentes.map((r) => `<tr><td><b>${this.esc(r.concepto)}</b><div class="tg-muted">${r.frecuencia} · día ${r.dia}${r.frecuencia === "Anual" && r.mes ? ` del mes ${r.mes}` : ""}</div></td>
				<td class="r ${r.tipo === "Entrada" ? "tg-green" : "tg-down"}">${r.tipo === "Entrada" ? "+" : "−"}${this.M(r.valor)}</td><td class="r"><button class="tg-btn" data-quitar="${r.idx}" title="Quitar">✕</button></td></tr>`).join("")}</tbody></table>` : ""}
			<div class="fl-form">
				<label class="w2"><span>Concepto</span><input name="concepto" placeholder="Arriendo bodega"></label>
				<label><span>Valor</span><input name="valor" type="number" min="0" placeholder="5000000"></label>
				<label><span>Frecuencia</span><select name="frecuencia">${op(["Mensual", "Quincenal", "Semanal", "Anual"], "Mensual")}</select></label>
				<label><span>Día del mes</span><input name="dia" type="number" min="1" max="31" value="1"></label>
				<label><span>Mes (anual)</span><input name="mes" type="number" min="1" max="12" placeholder="—"></label>
				<label><span>Tipo</span><select name="tipo">${op(["Salida", "Entrada"], "Salida")}</select></label>
				<button class="tg-btn v-primary fl-agregar">+ Agregar</button>
			</div>
			<div class="fl-minbox"><label><span>Mínimo de caja deseado</span><input class="fl-min-v" type="number" min="0" value="${Math.round(d.minimo)}"></label><button class="tg-btn fl-minimo">Guardar mínimo</button></div>`;
	}
	s_supuestos(d) {
		const s = d.supuestos;
		const frec = { Monthly: "mensual", Fortnightly: "quincenal", Bimonthly: "quincenal", Weekly: "semanal" }[s.frecuencia_nomina] || "";
		return this.titulo("🧠 Supuestos del modelo (todos medidos de tus datos reales)") +
			`<ul class="fl-sup">
				<li><b>Cartera:</b> cada factura entra en su vencimiento <b>+ el atraso promedio real de ese cliente</b> (si tiene 3+ pagos; si no, el atraso general: ${s.atraso_general} días). ${s.clientes_con_historia} clientes tienen su propio atraso.</li>
				<li><b>Cartera vieja</b> (vencida &gt;60 días, ${this.M(s.cartera_vieja)}): entra a tu ritmo real de recaudo de cartera vieja — ${this.M(s.ritmo_cartera_vieja)}/día.</li>
				<li><b>Ventas de contado:</b> ${this.M(s.contado)}/día hábil (promedio 60 días) — línea estimada.</li>
				<li><b>Ventas a crédito futuras:</b> ${this.M(s.credito)}/día hábil, cobradas desde el plazo promedio (${s.plazo} días) + el atraso general.</li>
				<li><b>Proveedores:</b> facturas por vencer en su fecha de vencimiento; deuda vencida (${this.M(s.deuda_vieja)}) al ritmo real de pago de ${this.M(s.ritmo_proveedores)}/día.</li>
				<li><b>Nómina:</b> ${s.nomina ? `${this.M(s.nomina_por_pago)} los días 15 y último de cada mes (tu última liquidación ${frec} válida: ${this.M(s.nomina)})` : "$0 — no hay recibos de nómina enviados todavía"}.</li>
				<li><b>Pagos recurrentes:</b> ${d.recurrentes.length ? `${d.recurrentes.length} registrados` : "ninguno registrado"}.</li>
			</ul><div class="tg-muted">Es un <b>pronóstico</b>, no una promesa: úsalo para anticipar, no para comprometer.</div>`;
	}
};
