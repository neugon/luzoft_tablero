// Executive 360 · Capital de Trabajo (Gerencia → Principal): cartera vs cuentas por pagar y flujo del mes.
window.E360Capital = class E360Capital extends E360Base {
	constructor(page) {
		super(page, { metodo: "luzoft_tablero.api_capital.get_capital", periodos: [] });
		this.cargar();
	}
	args() { return {}; }
	rango() { const t = frappe.datetime.get_today(); return [frappe.datetime.month_start(), t]; }

	lado(x, titulo, vista, modulo, cls) {
		return `<div class="ct-lado ${cls}"><div class="tg-title"><h3>📥 ${titulo}</h3><a class="tg-btn" href="${modulo}">Ir al módulo →</a></div>
			<div class="ct-dos">
				<div class="tg-drill" ${this.da({ vista })}><small>${vista === "cxc" ? "Total cartera" : "Total deuda"}</small><b>${this.cur(x.total, true)}</b><span class="tg-muted">${this.num(x.docs)} documentos · ${this.num(x.terceros)} ${vista === "cxc" ? "clientes" : "proveedores"}</span></div>
				<div class="bad tg-drill" ${this.da({ vista, solo_vencido: 1 })}><small>Vencida</small><b class="tg-down">${this.cur(x.vencida, true)}</b><span class="tg-muted">${x.total ? this.pct((100 * x.vencida) / x.total, 0) : "0%"} del total</span></div>
			</div>
			<div class="tg-muted ct-ant">Antigüedad <small>(0–30 d incluye lo que aún no vence)</small></div>
			<div class="ct-edades">${x.edades.map((e, i) => `<div class="e${i} tg-drill" ${this.da({ vista, edad: e.key })}><span>${e.label}</span><b>${this.cur(e.valor, true)}</b></div>`).join("")}</div></div>`;
	}
	top(x, titulo, vista, campo, ccls) {
		return `<div class="tg-card"><div class="tg-title"><h3>🔝 ${titulo}</h3></div>
			<table class="tg-table"><thead><tr><th>${campo === "cliente" ? "Cliente" : "Proveedor"}</th><th class="r">Saldo</th><th class="r">Facturas</th><th></th></tr></thead><tbody>
			${x.top.map((t) => `<tr class="tg-drill" ${this.da({ vista, [campo]: t.tercero })}><td><b>${this.esc((t.nombre || "").toUpperCase())}</b>${t.vencido ? `<div class="tg-muted">${this.cur(t.vencido, true)} vencido</div>` : ""}</td>
				<td class="r"><b class="${ccls}">${this.cur(t.saldo, true)}</b></td><td class="r">${this.num(t.docs)}</td><td class="r"><span class="tg-btn">→</span></td></tr>`).join("") || `<tr><td colspan="4" class="tg-empty">Sin saldos pendientes</td></tr>`}
			</tbody></table></div>`;
	}
	render() {
		const d = this.data, f = d.flujo, b = d.bancos;
		const est = { sano: ["✓ Sano", "tg-green"], ajustado: ["⚠ Ajustado", "tg-amber"], riesgo: ["✗ En riesgo", "tg-down"] }[d.estado];
		const mes = new Date(f.mes + "T12:00:00").toLocaleDateString("es-CO", { month: "long", year: "numeric" });
		this.pintar(`<div class="tg-head"><div><div class="tg-hello">💰 Capital de Trabajo</div><div class="tg-sub">Cartera por cobrar vs cuentas por pagar · vista 360°</div></div>
			<div class="tg-controls"><button class="tg-btn tg-refresh">↻ Actualizar</button></div></div>
			<div class="ct-hero ${d.neto < 0 ? "neg" : ""}"><div><small>Capital de trabajo neto</small><b class="${d.neto < 0 ? "tg-down" : "tg-green"}">${this.cur(d.neto, true)}</b>
				<span class="tg-muted">${this.cur(d.corriente.bancos, true)} bancos + ${this.cur(d.cxc.total, true)} cartera + ${this.cur(d.corriente.inventario, true)} inventario − ${this.cur(d.cxp.total, true)} deuda</span></div>
				<div class="r"><small>Ratio cobertura</small><b class="${est[1]}">${d.ratio === null ? "—" : this.num(d.ratio, 2) + "x"}</b><span class="${est[1]}">${est[0]}</span>
				<span class="tg-muted" style="font-size:11.5px">(bancos + cartera + inventario) ÷ deuda · sano desde 1,5x</span></div></div>
			<div class="tg-grid-2">${this.lado(d.cxc, "Cartera por cobrar (CxC)", "cxc", "/app/query-report/Accounts Receivable", "g")}${this.lado(d.cxp, "Cuentas por pagar (CxP)", "cxp", "/app/query-report/Accounts Payable", "r")}</div>
			<div class="tg-grid-2">${this.top(d.cxc, "Top 5 clientes con cartera", "cxc", "cliente", "tg-amber")}${this.top(d.cxp, "Top 5 proveedores con deuda", "cxp", "proveedor", "tg-down")}</div>
			<div class="tg-card"><div class="tg-title"><h3>📅 Flujo del mes en curso</h3><span class="tg-muted">${mes}</span></div>
				<div class="ct-flujo">
					<div class="g tg-drill" ${this.da({ vista: "recaudos" })}><small>Cobros recibidos</small><b class="tg-green">${this.cur(f.cobros, true)}</b><span class="tg-muted">${f.n_cobros} pagos de clientes</span></div>
					<a class="r" href="/app/payment-entry?payment_type=Pay&docstatus=1&posting_date=${encodeURIComponent(JSON.stringify([">=", f.mes]))}"><small>Pagos realizados</small><b class="tg-down">${this.cur(f.pagos, true)}</b><span class="tg-muted">${f.n_pagos} pagos a proveedores</span></a>
					<div class="a"><small>Flujo neto del mes</small><b class="${f.neto < 0 ? "tg-down" : "tg-green"}">${this.cur(f.neto, true)}</b><span class="tg-muted">cobros − pagos</span></div>
					<a href="/app/account?account_type=%5B%22in%22%2C%5B%22Bank%22%2C%22Cash%22%5D%5D&is_group=0"><small>Saldo bancos y cajas · contable</small><b>${this.cur(b.saldo, true)}</b>
						<span class="tg-muted">${b.cuentas} cuenta(s)${b.prefijo ? " " + b.prefijo : ""}${b.excluidas ? ` · ${b.excluidas} tarjeta(s) excluida(s)` : " · tarjetas excluidas"}</span></a>
				</div></div>
			<div class="tg-foot">Saldos por documento desde el Payment Ledger, con su vencimiento real · toca cualquier cifra para ver los documentos</div>`);
	}
};
