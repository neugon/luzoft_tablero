// Executive 360 · Aprobaciones de Gerencia (margen, venta bajo costo y precio cotizado).
// - En cotizaciones, órdenes y facturas de venta: aviso del estado y botón para pedir la autorización.
// - En el Tablero Gerencial: bandeja de pendientes, decisión, historial y reglas.
(function () {
	const M = "luzoft_tablero.aprobaciones.";
	const TIPO_CLS = { "Venta bajo costo": "r", Margen: "a", "Precio cotizado": "p" };
	const esc = (s) => frappe.utils.escape_html(s == null ? "" : String(s));
	const cur = (v) => format_currency(v || 0, frappe.defaults.get_default("currency") || "COP", 0);
	const pct = (v) => `${flt(v).toLocaleString("es-CO", { maximumFractionDigits: 2 })} %`;
	const fecha = (s) => (s ? frappe.datetime.str_to_user(s).slice(0, 16) : "");
	const badge = (t) => `<span class="aut-tipo ${TIPO_CLS[t] || ""}">${esc(t)}</span>`;
	const impacto = (f) => f.tipo === "Venta bajo costo" ? [f.perdida, "pérdida"] : f.tipo === "Margen" ? [f.brecha_piso, "bajo el piso"] : [f.bajo_lista, "bajo la lista"];

	const A = (window.e360_aut = {
		solicitar(doctype, name) {
			frappe.hide_msgprint && frappe.hide_msgprint();
			const d = new frappe.ui.Dialog({
				title: "Solicitar autorización a Gerencia",
				fields: [
					{ fieldtype: "HTML", options: `<div class="text-muted small">Gerencia verá las líneas, el costo y el margen. Cuéntale por qué necesitas este precio.</div>` },
					{ fieldname: "motivo", fieldtype: "Small Text", label: "Motivo", reqd: 1 },
				],
				primary_action_label: "Enviar a Gerencia",
				primary_action: (v) => {
					frappe.call({ method: M + "solicitar", args: { doctype, name, motivo: v.motivo }, freeze: true }).then((r) => {
						d.hide();
						r.message && frappe.show_alert({ message: r.message.msg, indicator: r.message.estado === "Pendiente" ? "orange" : "green" }, 7);
						if (cur_frm && cur_frm.doc.name === name) cur_frm.reload_doc();
					});
				},
			});
			d.show();
		},

		// ---------------------------------------------------------------- bandeja
		abrir_bandeja() {
			if (!A.dlg) {
				A.dlg = new frappe.ui.Dialog({ title: "Aprobaciones pendientes", size: "extra-large", fields: [{ fieldtype: "HTML", fieldname: "html" }] });
				A.$b = A.dlg.fields_dict.html.$wrapper.addClass("aut-root");
				A.$b.on("input", ".aut-q", frappe.utils.debounce((e) => { A.q = e.target.value.toLowerCase(); A.pintar_lista(); A.$b.find(".aut-q").focus().val(e.target.value); }, 200));
				A.$b.on("click", "[data-tipo]", (e) => { A.tipo = $(e.currentTarget).data("tipo"); A.pintar_lista(); });
				A.$b.on("click", "[data-decidir]", (e) => A.ver($(e.currentTarget).data("decidir")));
				A.$b.on("click", ".aut-volver", () => A.cargar());
				A.$b.on("click", ".aut-actualizar", () => A.cargar());
				A.$b.on("click", ".aut-hist", () => A.cargar(1));
				A.$b.on("click", ".aut-reglas", () => A.ver_reglas());
				A.$b.on("click", "[data-dec]", (e) => A.decidir($(e.currentTarget).data("dec")));
			}
			A.dlg.show();
			A.cargar();
		},
		cargar(historial) {
			A.historial = historial ? 1 : 0;
			A.tipo = A.tipo || "";
			frappe.call({ method: M + "bandeja", args: { historial: A.historial } }).then((r) => {
				A.filas = r.message.filas;
				A.dlg.set_title(A.historial ? "Historial y decisiones" : "Aprobaciones pendientes");
				A.pintar_lista();
				if (!A.historial) A.badge(A.filas.length);
			});
		},
		pintar_lista() {
			const tipos = ["Venta bajo costo", "Margen", "Precio cotizado"];
			const filas = A.filas.filter((f) => (!A.tipo || f.tipo === A.tipo) &&
				(!A.q || `${f.cliente} ${f.doc} ${f.name} ${f.pide} ${f.vendedor}`.toLowerCase().includes(A.q)));
			const n = (t) => A.filas.filter((f) => !t || f.tipo === t).length;
			const chip = (t, l) => `<button data-tipo="${t}" class="${(A.tipo || "") === t ? "on" : ""}">${l} <b>${n(t)}</b></button>`;
			A.$b.html(`
				<div class="aut-top"><div class="text-muted">${A.historial ? "Decisiones de los últimos 60 días" : `${A.filas.length} pendiente(s)`}</div>
					<button class="btn btn-default btn-sm ${A.historial ? "aut-volver" : "aut-actualizar"}">${A.historial ? "← Volver a pendientes" : "Actualizar"}</button></div>
				<input class="form-control aut-q" placeholder="Buscar cliente, documento, vendedor o referencia…" value="${esc(A.q || "")}">
				<div class="aut-chips">${chip("", "Todas")}${tipos.map((t) => chip(t, t)).join("")}</div>
				<div class="aut-lista">${filas.map((f) => {
					const [v, l] = impacto(f);
					return `<div class="aut-fila"><div class="aut-main">${badge(f.tipo)} <b>${esc(f.cliente)}</b> · ${esc(f.doc)} <span class="text-muted">(${esc(f.name)})</span>
						<div class="text-muted small">Pide ${esc(f.pide)}${f.vendedor ? " · " + esc(f.vendedor) : ""} · ${f.lineas} línea(s)${f.motivo ? " · " + esc(f.motivo) : ""}</div>
						${A.historial ? `<div class="small"><span class="aut-est ${f.estado === "Aprobada" ? "g" : "r"}">${esc(f.estado)}</span> por ${esc(f.decidio)} · ${fecha(f.fecha_decision)}${f.comentario ? " · <i>" + esc(f.comentario) + "</i>" : ""}</div>` : ""}</div>
						<div class="aut-imp"><b>${cur(v)}</b><div class="text-muted small">${l}</div></div>
						<div class="text-muted small aut-f">${fecha(f.fecha)}</div>
						<button class="btn btn-primary btn-sm" data-decidir="${esc(f.name)}">${A.historial ? "Ver" : "Decidir"}</button></div>`;
				}).join("") || `<div class="aut-vacio">${A.historial ? "Sin decisiones recientes" : "✅ Nada pendiente por aprobar"}</div>`}</div>
				<div class="aut-pie">${A.historial ? "" : `<button class="btn btn-default btn-sm aut-hist">Historial y decisiones</button>`}
					<button class="btn btn-default btn-sm aut-reglas">Reglas de autorización</button></div>`);
		},
		ver(name) {
			frappe.call({ method: M + "detalle", args: { name } }).then((r) => {
				const a = (A.actual = r.message);
				const pendiente = a.estado === "Pendiente";
				const k = (cls, l, v) => `<div class="aut-k ${cls}"><div class="text-muted">${l}</div><b>${cur(v)}</b></div>`;
				A.dlg.set_title(`Autorización ${a.name} · ${a.tipo}`);
				A.$b.html(`
					<div class="aut-top"><div><h4 style="margin:0">${esc(a.cliente)} · ${esc(a.doc)}</h4>
						<div class="text-muted">${esc(a.pide)}${a.vendedor ? " · " + esc(a.vendedor) : ""} · ${fecha(a.fecha)}${a.lista ? " · " + esc(a.lista) : ""} · ${esc(__(a.doctype))}</div></div>
						<span class="aut-est ${a.estado === "Aprobada" ? "g" : a.estado === "Pendiente" ? "" : "r"}">${esc(a.estado)}</span></div>
					<div class="aut-motivo">Motivo · ${esc(a.motivo || "sin motivo")}</div>
					${a.vigente === false ? `<div class="aut-aviso">⚠ El documento cambió después de la solicitud (o ya no está en borrador). Revísalo antes de decidir: esta aprobación ya no le aplicaría.</div>` : ""}
					<div class="aut-ks">${k("r", "Pérdida en líneas", a.perdida)}${k("g", "Utilidad de las líneas", a.utilidad)}${k("a", "Diferencia frente a lista", a.bajo_lista)}${k("p", "Impacto al piso", a.brecha_piso)}</div>
					<div class="aut-scroll"><table class="table table-sm aut-t"><thead><tr><th>Referencia</th><th>Tipo</th><th>Cant.</th><th>Neto c/u</th><th>Lista hoy</th><th>Costo c/u</th><th>Margen s/venta</th><th>Utilidad s/costo</th><th>Utilidad total</th><th>Pérdida</th><th>Brecha al piso</th><th>Bajo lista</th></tr></thead><tbody>
					${a.lineas_det.map((l) => `<tr><td><b>${esc(l.item_code)}</b><div class="text-muted small">${esc(l.item_name)}</div></td><td>${badge(l.tipo)}</td><td>${flt(l.qty)}</td>
						<td>${cur(l.neto)}</td><td>${l.lista ? cur(l.lista) : "—"}</td><td>${cur(l.costo)}</td><td class="${l.margen_venta < 0 ? "text-danger" : ""}">${pct(l.margen_venta)}</td><td>${pct(l.utilidad_costo)}</td>
						<td><span class="aut-est ${l.utilidad_total < 0 ? "r" : "g"}">${cur(l.utilidad_total)}</span></td><td>${cur(l.perdida)}</td><td>${cur(l.brecha_piso)}</td><td>${cur(l.bajo_lista)}</td></tr>`).join("")}
					</tbody></table></div>
					<div class="text-muted small">Margen sobre venta = utilidad / precio neto. Utilidad sobre costo = utilidad / costo. La brecha al piso mide cuánto falta para alcanzar el mínimo (margen mínimo o piso de la categoría). Una diferencia contra lista no implica pérdida.</div>
					${pendiente ? `<textarea class="form-control aut-com" rows="2" placeholder="Comentario para el vendedor (obligatorio si rechazas)"></textarea>
						<div class="aut-acc"><button class="btn btn-success" data-dec="Aprobada">✓ Aprobar</button><button class="btn btn-default aut-rech" data-dec="Rechazada">Rechazar</button></div>`
						: `<div class="aut-motivo">Decidió ${esc(a.decidio)} · ${fecha(a.fecha_decision)}${a.comentario ? " · " + esc(a.comentario) : ""}</div>`}
					<div class="aut-pie"><button class="btn btn-default btn-sm" onclick="e360_aut.cargar(${A.historial})">${A.historial ? "Volver al historial" : "Volver a pendientes"}</button>
						<a class="btn btn-default btn-sm" href="${a.url}" target="_blank">Corregir documento ↗</a></div>`);
			});
		},
		decidir(decision) {
			const comentario = A.$b.find(".aut-com").val();
			frappe.call({ method: M + "decidir", args: { name: A.actual.name, decision, comentario }, freeze: true }).then(() => {
				frappe.show_alert({ message: `${A.actual.name}: ${decision.toLowerCase()}`, indicator: decision === "Aprobada" ? "green" : "red" });
				A.cargar();
			});
		},
		ver_reglas() {
			frappe.call({ method: M + "reglas" }).then((r) => {
				const g = r.message;
				A.dlg.set_title("Reglas de autorización");
				A.$b.html(`<div class="aut-motivo">${g.activo ? "✅ <b>Activas</b>: un documento que rompa una regla no se puede enviar sin aprobación." : "⏸ <b>Apagadas</b>: los documentos se envían sin pedir autorización."}</div>
					<table class="table table-sm"><tbody>
					<tr><td>Documentos revisados</td><td><b>${g.docs.map((d) => __(d)).join(", ") || "ninguno"}</b></td></tr>
					<tr><td>Margen mínimo sobre la venta</td><td><b>${pct(g.margen)}</b></td></tr>
					<tr><td>Descuento permitido bajo la lista</td><td><b>${g.tolerancia >= 100 ? "no se revisa la lista" : pct(g.tolerancia)}</b></td></tr>
					<tr><td>Vigencia de una aprobación</td><td><b>${g.vigencia} días</b></td></tr>
					${g.pisos.map((p) => `<tr><td>Piso sobre el costo · ${esc(p.lista)}</td><td><b>${pct(p.piso)}</b></td></tr>`).join("")}</tbody></table>
					<div class="aut-pie"><button class="btn btn-default btn-sm" onclick="e360_aut.cargar()">Volver a pendientes</button>
					<a class="btn btn-primary btn-sm" href="/app/configuracion-tablero" target="_blank">Cambiar reglas ↗</a></div>`);
			});
		},
		badge(n) {
			$(".aut-badge").text(n || "").toggle(!!n);
		},
		contar() {
			frappe.call({ method: M + "contar", type: "GET" }).then((r) => r.message !== null && r.message !== undefined && A.badge(r.message));
		},
	});

	// enlace "Solicitar autorización" del mensaje que detiene el envío
	// (en fase de captura, antes de que el router de Frappe tome el enlace)
	document.addEventListener("click", (e) => {
		const a = e.target.closest && e.target.closest('a[href^="#e360-solicitar/"]');
		if (!a) return;
		e.preventDefault();
		e.stopPropagation();
		const [, dt, name] = decodeURIComponent(a.getAttribute("href")).split("/");
		setTimeout(() => A.solicitar(dt, name), 300);
	}, true);

	// avisos en tiempo real para quien tenga la bandeja abierta o el tablero a la vista
	$(document).on("app_ready", () => {
		frappe.realtime.on("e360_aprobaciones", () => {
			if ($(".aut-badge").length) A.contar();
			if (A.dlg && A.dlg.display && !A.historial && !A.$b.find(".aut-com").length) A.cargar();
		});
	});

	// ---------------------------------------------------------------- formularios de venta
	const DOCS = ["Quotation", "Sales Order", "Sales Invoice"];
	DOCS.forEach((dt) =>
		frappe.ui.form.on(dt, {
			refresh(frm) {
				if (frm.is_new() || frm.doc.docstatus !== 0 || frm.doc.is_return) return;
				frappe.call({ method: M + "estado_documento", args: { doctype: dt, name: frm.doc.name }, type: "GET" }).then((r) => {
					const s = r.message;
					if (!s || s.estado === "ok") return;
					const pedir = `<a class="btn btn-xs btn-primary" style="margin-left:8px" href="#e360-solicitar/${encodeURIComponent(dt)}/${encodeURIComponent(frm.doc.name)}">Solicitar autorización</a>`;
					const msg = {
						Aprobada: [`✓ Gerencia aprobó estos precios (${esc(s.name)}). Ya lo puedes enviar.`, "green"],
						Pendiente: [`⏳ Esperando a Gerencia: ${esc(s.name)} · ${esc(s.tipo)}.`, "orange"],
						Rechazada: [`✗ Gerencia rechazó ${esc(s.name)}${s.comentario ? ": " + esc(s.comentario) : ""}. Corrige los precios o pide de nuevo. ${pedir}`, "red"],
						Requiere: [`Este documento necesita autorización de Gerencia (${esc(s.tipo)} en ${s.lineas} línea(s)). ${pedir}`, "red"],
					}[s.estado];
					if (msg) frm.dashboard.set_headline_alert(msg[0], msg[1]);
				});
			},
		})
	);
})();
