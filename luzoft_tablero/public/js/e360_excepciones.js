// Executive 360 · Centro de Excepciones: compras y ventas que se salieron de lo normal y alguien debe mirar.
window.E360Excepciones = class E360Excepciones extends E360Base {
	constructor(page) {
		super(page, { metodo: "luzoft_tablero.api_excepciones.get_excepciones", periodos: [] });
		this.f = { estado: "Sin aprobar", area: "", motivo: "", buscar: "", per: "30d", pagina: 1 };
		this.sel = new Set();
		const R = this.$root;
		R.on("click", "[data-estado]", (e) => { this.f.estado = $(e.currentTarget).data("estado"); this.f.pagina = 1; this.cargar(); });
		R.on("click", "[data-area]", (e) => { this.f.area = $(e.currentTarget).data("area"); this.f.pagina = 1; this.cargar(); });
		R.on("click", "[data-per]", (e) => this.set_per($(e.currentTarget).data("per")));
		R.on("change", ".ex-motivo", (e) => { this.f.motivo = e.target.value; this.f.pagina = 1; this.cargar(); });
		R.on("input", ".ex-buscar", frappe.utils.debounce((e) => { this.f.buscar = e.target.value; this.f.pagina = 1; this.cargar(); }, 600));
		R.on("click", "[data-pag]", (e) => { this.f.pagina = $(e.currentTarget).data("pag"); this.cargar(); });
		R.on("click", ".ex-actualizar", () => { this.actualizar = 1; this.cargar(); });
		R.on("click", ".ex-excel", () => this.excel());
		R.on("change", ".ex-chk", (e) => { const n = e.target.value; e.target.checked ? this.sel.add(n) : this.sel.delete(n); this.pie(); });
		R.on("change", ".ex-todos", (e) => { this.$root.find(".ex-chk").prop("checked", e.target.checked).each((_, c) => (e.target.checked ? this.sel.add(c.value) : this.sel.delete(c.value))); this.pie(); });
		R.on("click", "[data-explicar]", (e) => this.explicar($(e.currentTarget).data("explicar")));
		R.on("click", "[data-aprobar]", (e) => this.decidir([$(e.currentTarget).data("aprobar")], "aprobar"));
		R.on("click", "[data-devolver]", (e) => this.decidir([$(e.currentTarget).data("devolver")], "devolver"));
		R.on("click", ".ex-masivo", (e) => this.decidir([...this.sel], $(e.currentTarget).data("accion")));
		this.cargar();
		this.timer = setInterval(() => { if (this.$root.is(":visible") && !document.hidden) this.cargar(true); }, 15 * 60 * 1000);
	}
	rango() {
		const t = frappe.datetime.get_today(), add = frappe.datetime.add_days;
		return { hoy: [t, t], "7d": [add(t, -6), t], "30d": [add(t, -29), t], mes: [frappe.datetime.month_start(), t], todo: [null, null], custom: this.custom || [add(t, -29), t] }[this.f.per];
	}
	set_per(p) {
		if (p !== "custom") { this.f.per = p; this.f.pagina = 1; return this.cargar(); }
		const d = new frappe.ui.Dialog({ title: "Entre fechas", fields: [{ fieldname: "desde", label: "Desde", fieldtype: "Date", reqd: 1 }, { fieldname: "hasta", label: "Hasta", fieldtype: "Date", reqd: 1, default: frappe.datetime.get_today() }],
			primary_action_label: "Aplicar", primary_action: (v) => { this.custom = [v.desde, v.hasta]; this.f.per = "custom"; d.hide(); this.cargar(); } });
		d.show();
	}
	args() {
		const [desde, hasta] = this.rango();
		const a = { estado: this.f.estado, area: this.f.area, motivo: this.f.motivo, buscar: this.f.buscar, pagina: this.f.pagina, desde, hasta, actualizar: this.actualizar || 0 };
		this.actualizar = 0;
		return a;
	}
	explicar(n) {
		const c = this.data.casos.find((x) => x.name === n);
		frappe.prompt([{ fieldname: "texto", fieldtype: "Small Text", label: "¿Por qué pasó?", reqd: 1, default: c.explicacion || "" }],
			(v) => frappe.call({ method: "luzoft_tablero.api_excepciones.explicar", args: { name: n, texto: v.texto }, freeze: true }).then(() => this.cargar(true)),
			`Explicar · ${c.doc}`, "Guardar explicación");
	}
	decidir(names, accion) {
		if (!names.length) return;
		const ap = accion === "aprobar";
		frappe.prompt([{ fieldname: "texto", fieldtype: "Small Text", label: ap ? "Nota (queda escrita en el documento)" : "¿Qué necesitas que Compras aclare?", reqd: ap ? 0 : 1 }],
			(v) => frappe.call({ method: "luzoft_tablero.api_excepciones.decidir", args: { names: JSON.stringify(names), accion, texto: v.texto }, freeze: true })
				.then((r) => { frappe.show_alert({ message: `${r.message} caso(s) ${ap ? "aprobado(s)" : "devuelto(s)"}`, indicator: ap ? "green" : "orange" }); this.sel.clear(); this.cargar(true); }),
			ap ? `Aprobar ${names.length} caso(s)` : `Devolver ${names.length} caso(s)`, ap ? "✓ Aprobar" : "↩ Devolver");
	}
	excel() {
		const rows = [["Motivo", "Documento", "Tercero", "Fecha", "Plata en juego", "Estado", "Producto", "Cant.", "Costo/Precio", "Detalle", "Explicación"]];
		this.data.casos.forEach((c) => c.lineas.forEach((l) => rows.push([c.titulo, c.doc, c.tercero, c.fecha, c.monto, c.estado, l.item, l.qty, l.precio || l.costo, l.texto, c.explicacion || ""])));
		frappe.tools.downloadify(rows, null, "Centro de Excepciones");
	}
	pie() { this.$root.find(".ex-nsel").text(`${this.sel.size} seleccionadas`); }

	render() {
		const d = this.data, k = d.kpis, c = d.cuenta;
		const per = [["hoy", "Hoy"], ["7d", "7 días"], ["30d", "30 días"], ["mes", "Este mes"], ["todo", "Todo"], ["custom", "📅 Entre fechas"]];
		const [desde, hasta] = this.rango();
		const motivoEmo = Object.fromEntries(d.motivos.map((m) => [m.key, m.emoji]));
		const sl = k.sin_lista || {};
		this.pintar(`<div class="tg-head"><div><div class="tg-hello">👁 Centro de Excepciones</div>
				<div class="tg-sub">Compras y ventas que se salieron de lo normal y alguien debe mirar · las de <b>compras</b> las aprueba Gerencia y las de <b>ventas</b> también la dirección comercial · Compras escribe la <b>explicación</b> de cada caso · se actualiza sola cada 15 minutos</div></div></div>
			<div class="ex-acc"><button class="tg-btn ex-actualizar">🔄 Actualizar ahora</button><button class="tg-btn ex-xls">📗 Exportar Excel</button></div>
			<div class="ex-filtros">
				<div class="tg-tabs">${[["Sin aprobar", "⏳ Sin aprobar"], ["Devuelta", "↩ Devueltas"], ["Aprobada", "✓ Aprobadas"], ["Todas", "Todas"]].map(([v, l]) => `<button data-estado="${v}" class="${this.f.estado === v ? "on" : ""}">${l} <span class="e360-badge">${c[v] || 0}</span></button>`).join("")}</div>
				<div class="tg-tabs">${per.map(([v, l]) => `<button data-per="${v}" class="${this.f.per === v ? "on" : ""}">${l}</button>`).join("")}</div>
				<div class="tg-muted ex-fechas">📅 por fecha del documento · ${desde ? `${desde} a ${hasta}` : "todo el historial"}</div>
				${d.solo_compras ? "" : `<div class="tg-tabs">${[["", "Todas"], ["Compras", "🛒 Compras"], ["Ventas", "🧾 Ventas"]].map(([v, l]) => `<button data-area="${v}" class="${this.f.area === v ? "on" : ""}">${l}</button>`).join("")}</div>`}
				<select class="tg-sede ex-motivo"><option value="">Cualquier motivo</option>${d.motivos.map((m) => `<option value="${m.key}" ${this.f.motivo === m.key ? "selected" : ""}>${m.emoji} ${this.esc(m.titulo)}</option>`).join("")}</select>
				<input class="form-control ex-buscar" placeholder="🔎 Factura, cliente, proveedor, producto o persona…" value="${this.esc(this.f.buscar)}">
			</div>
			<div class="ex-kpis">
				<div class="o"><small>⏳ Casos sin aprobar</small><b>${k.sin_aprobar}</b><span>${Object.entries(k.por_motivo).map(([m, n]) => `${motivoEmo[m]} ${n}`).join(" · ") || "—"}</span></div>
				<div class="r"><small>💸 Plata en juego</small><b>${this.cur(k.plata, true)}</b><span>lo que se dejó de ganar o se pagó de más${k.primera_vez ? ` · aparte, ${this.cur(k.primera_vez, true)} en ${k.n_primera} compra(s) de primera vez` : ""}</span></div>
				<div class="a"><small>🧾 Ventas</small><b>${k.ventas}</b><span>ventas con poca ganancia o precio por debajo de la lista</span></div>
				<div class="p"><small>🛒 Compras</small><b>${k.compras}</b><span>sobrecosto ${this.cur(k.sobrecosto, true)}</span></div>
				<div class="b"><small>🗂 Compras sin lista acordada</small><b class="${flt(sl.pct) > 30 ? "tg-down" : ""}">${sl.pct === null || sl.pct === undefined ? "—" : this.pct(sl.pct)}</b> <span>${this.cur(sl.valor || 0, true)}</span>
					<span>${sl.refs || 0} ref · ${sl.proveedores || 0} proveedores${(sl.top || []).map((t) => ` · ${this.esc(t.proveedor)} ${this.cur(t.valor, true)}`).join("")}</span></div>
			</div>
			<div class="ex-masa"><label><input type="checkbox" class="ex-todos"> Seleccionar todo</label> <span class="tg-muted ex-nsel">0 seleccionadas</span>
				<span class="r"><span class="tg-amber">📝 ${k.sin_explicar} sin explicar</span> <span class="tg-muted">${d.total} casos</span>
				<button class="tg-btn ex-masivo" data-accion="devolver">↩ Devolver con observación</button><button class="tg-btn ex-ok ex-masivo" data-accion="aprobar">✓ Aprobar con nota</button></span></div>
			<div class="ex-casos">${d.casos.map((x) => this.caso(x)).join("") || `<div class="tg-card tg-empty">✅ No hay casos ${this.f.estado === "Todas" ? "" : this.f.estado.toLowerCase()} con estos filtros</div>`}</div>
			${d.paginas > 1 ? `<div class="tg-pager"><button class="tg-btn" ${d.pagina <= 1 ? "disabled" : ""} data-pag="${d.pagina - 1}">‹ anterior</button><span>página ${d.pagina} de ${d.paginas}</span><button class="tg-btn" ${d.pagina >= d.paginas ? "disabled" : ""} data-pag="${d.pagina + 1}">siguiente ›</button></div>` : ""}
			<div class="tg-card ex-ayuda"><b>Cómo leer un caso:</b> arriba dice qué pasó, en qué documento, con quién y cuánta plata está en juego. En el centro va cada producto: lo que costó, contra qué se compara y cuánto ganaría la empresa si se vende en cada lista (verde = gana lo esperado o más, ámbar = se queda corto, rojo = gana muy poco o pierde). Abajo va la conversación y los botones.
				📝 <b>Explicar</b>: Compras cuenta por qué pasó. ↩ <b>Devolver</b>: quien aprueba se lo regresa a Compras pidiendo más información; cuando Compras responde vuelve a la lista. ✓ <b>Aprobar</b> cierra el caso y deja la nota escrita en el documento.
				${Object.keys(d.reglas.pisos).length ? `Ganancia mínima esperada: ${Object.entries(d.reglas.pisos).map(([l, p]) => `${this.esc(l)} ${this.pct((100 * p) / (100 + p), 2)}`).join(" · ")}.` : ""}
				Se avisa en compras cuando la diferencia pasa del ${this.pct(d.reglas.tol)} (últimos ${d.reglas.dias} días) y en ventas cuando la factura deja menos del ${this.pct(d.reglas.margen, 0)}.
				${d.reglas.excluir.length ? `No entran: ${d.reglas.excluir.map((x) => this.esc(x)).join(", ")}, ni las ventas ya autorizadas por Gerencia.` : "No entran las ventas ya autorizadas por Gerencia."} <a href="/app/configuracion-tablero">Cambiar reglas</a></div>`);
		this.$root.find(".ex-xls").on("click", () => this.excel());
	}
	caso(x) {
		const est = { "Sin aprobar": ["⏳ SIN APROBAR", "a"], Devuelta: ["↩ DEVUELTA", "r"], Aprobada: ["✓ APROBADA", "g"] }[x.estado];
		const dt = { "Sales Invoice": "sales-invoice", "Purchase Invoice": "purchase-invoice" }[x.doctype];
		const min = Math.max(Math.round((Date.now() - new Date(x.fecha.replace(" ", "T"))) / 60000), 0);
		const hace = min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : min < 2880 ? "ayer" : `hace ${Math.round(min / 1440)} días`;
		return `<div class="ex-caso ${x.area === "Compras" ? "c" : "v"} ${x.estado === "Aprobada" ? "ok" : ""}">
			<div class="ex-h"><div>${x.estado !== "Aprobada" ? `<input type="checkbox" class="ex-chk" value="${x.name}" ${this.sel.has(x.name) ? "checked" : ""}>` : ""}
				<b class="ex-t">${x.emoji} ${this.esc(x.titulo)}</b>
				<div><a class="ex-doc" href="/app/${dt}/${encodeURIComponent(x.doc)}">${this.esc(x.doc)}</a> <span class="tg-muted">${x.area === "Compras" ? "proveedor" : "cliente"}</span> <b>${this.esc(x.tercero)}</b>
					${x.vendedor ? ` · <span class="tg-muted">vendió</span> ${this.esc(x.vendedor)}` : ""}${x.usuario ? ` · <span class="tg-muted">lo guardó</span> ${this.esc(x.usuario)}` : ""}
					${x.veces > 1 ? ` · <span class="e360-badge a">${x.veces}.º caso de este ${x.area === "Compras" ? "proveedor" : "cliente"}</span>` : ""}</div>
				<div class="tg-muted">${this.esc(x.descripcion)}</div><div class="tg-muted">${x.fecha} · ${hace}</div></div>
				<div class="ex-monto"><b class="${x.motivo === "primera_vez" ? "" : "tg-down"}">${this.cur(x.monto, true)}</b><small>${this.esc(x.etiqueta).toUpperCase()}</small></div></div>
			${x.lineas.map((l) => this.linea(l, x)).join("")}
			${x.motivo === "primera_vez" ? '<div class="tg-muted ex-nota">Basta con revisar el costo esta vez: de aquí en adelante queda de referencia para las próximas compras.</div>' : ""}
			<div class="ex-pie"><span class="e360-badge ${est[1]}">${est[0]}</span>
				<div class="ex-conv">${x.conversacion.length ? x.conversacion.map((n) => `<div><b>${this.esc(n.tipo)}</b> · ${this.esc(n.quien)} · <span class="tg-muted">${n.cuando}</span><div>${this.esc(n.texto)}</div></div>`).join("") : `<span class="tg-muted">${x.area === "Compras" ? "Compras todavía no la ha explicado" : "Nadie la ha explicado todavía"}</span>`}</div>
				${x.estado !== "Aprobada" ? `<div class="ex-bts">${this.data.puede_explicar ? `<button class="tg-btn" data-explicar="${x.name}">📝 ${x.explicacion ? "Editar explicación" : "Explicar"}</button>` : ""}
					${x.puede_aprobar ? `<button class="tg-btn ex-ok" data-aprobar="${x.name}">✓ Aprobar</button><button class="tg-btn" data-devolver="${x.name}">↩ Devolver</button>` : ""}</div>` : `<div class="tg-muted">Aprobó ${this.esc(x.aprobado_por)}${x.nota ? `: ${this.esc(x.nota)}` : ""}</div>`}
			</div></div>`;
	}
	linea(l, x) {
		const a = l.anio || {};
		return `<div class="ex-l"><div class="ex-l-i"><b class="ex-ref">${this.esc(l.item)}</b> ${l.marca ? `<span class="e360-badge">${this.esc(l.marca)}</span>` : ""}<div class="tg-muted">${this.esc(l.nombre)}</div>
				<div>${this.num(l.qty)} und × ${this.cur(x.area === "Ventas" ? l.costo : l.costo, true)}${x.area === "Ventas" ? ` <span class="tg-muted">(costo)</span>` : ""} · ${this.esc(l.texto)}</div>
				<div class="tg-muted ex-anio"><b>EN EL AÑO:</b> ${a.compras ? `comprada ${a.compras} ${a.compras === 1 ? "vez" : "veces"} (${this.num(a.und_compradas)} und)` : "sin comprar"} · vendidas ${this.num(a.vendidas)} und · quedan ${this.num(a.quedan)} · ${a.acordada ? `📋 lista acordada ${a.acordada}` : "sin lista acordada"}</div></div>
			${(l.gana || []).length ? `<div class="ex-gana"><small>SI SE VENDE, LA EMPRESA GANA:</small><div>${l.gana.map((g) => `<div class="${g.estado || ""}"><small>${this.esc(g.lista).toUpperCase()}</small><b>${g.margen === null ? "—" : this.pct(g.margen)}</b><span>${g.precio ? this.cur(g.precio, true) : ""}</span></div>`).join("")}</div>
				${l.subir && l.subir.length ? `<div class="ex-subir">⚠ Con este costo el precio de venta se quedó corto. Para ganar lo mínimo debería subir a: ${l.subir.map((s) => `${this.esc(s.lista)} ${this.cur(s.precio, true)}`).join(" · ")}</div>` : ""}</div>` : ""}</div>`;
	}
};
