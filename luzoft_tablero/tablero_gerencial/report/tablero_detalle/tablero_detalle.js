// Detalle de cualquier cifra del Tablero Gerencial. Los filtros llegan desde el clic en el tablero.
frappe.query_reports["Tablero Detalle"] = {
	filters: [
		{ fieldname: "vista", label: "Vista", fieldtype: "Select", reqd: 1, default: "ventas",
		  options: [
			{ value: "ventas", label: "Ventas" }, { value: "cxc", label: "Cuentas por cobrar" },
			{ value: "cxp", label: "Cuentas por pagar" }, { value: "cotizaciones", label: "Cotizaciones" },
			{ value: "recaudos", label: "Recaudos" }, { value: "inventario", label: "Inventario" },
			{ value: "caja", label: "Caja proyectada" } ] },
		{ fieldname: "desde", depends_on: "eval:['ventas','cotizaciones','recaudos'].includes(doc.vista)", label: "Desde", fieldtype: "Date", default: frappe.datetime.month_start() },
		{ fieldname: "hasta", depends_on: "eval:['ventas','cotizaciones','recaudos'].includes(doc.vista)", label: "Hasta", fieldtype: "Date", default: frappe.datetime.get_today() },
		{ fieldname: "nivel", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Ver por", fieldtype: "Select", options: ["", "Factura", "Línea", "Cliente", "Artículo"] },
		{ fieldname: "sede", depends_on: "eval:['ventas','cxc'].includes(doc.vista)", label: "Sede", fieldtype: "Data" },
		{ fieldname: "segmento", depends_on: "eval:['ventas','cxc'].includes(doc.vista)", label: "Segmento", fieldtype: "Link", options: "Segmento Comercial" },
		{ fieldname: "vendedor", depends_on: "eval:['ventas','cotizaciones','cxc'].includes(doc.vista)", label: "Vendedor", fieldtype: "Data" },
		{ fieldname: "cliente", depends_on: "eval:['ventas','cxc'].includes(doc.vista)", label: "Cliente", fieldtype: "Link", options: "Customer" },
		{ fieldname: "proveedor", depends_on: "eval:['cxp'].includes(doc.vista)", label: "Proveedor", fieldtype: "Link", options: "Supplier" },
		{ fieldname: "grupo", depends_on: "eval:['ventas','inventario'].includes(doc.vista)", label: "Grupo de artículo", fieldtype: "Link", options: "Item Group" },
		{ fieldname: "bodega", depends_on: "eval:['inventario'].includes(doc.vista)", label: "Bodega", fieldtype: "Link", options: "Warehouse" },
		{ fieldname: "marca", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Marca", fieldtype: "Data" },
		{ fieldname: "lista", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Lista de precios", fieldtype: "Link", options: "Price List" },
		{ fieldname: "item", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Artículo", fieldtype: "Link", options: "Item" },
		{ fieldname: "condicion", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Condición", fieldtype: "Select", options: ["", "contado", "credito"] },
		{ fieldname: "bucket", depends_on: "eval:['cxc','cxp'].includes(doc.vista)", label: "Vence en", fieldtype: "Select",
		  options: ["", "vencido", "0-7", "8-15", "16-30", "30+"] },
		{ fieldname: "edad", depends_on: "eval:['cxc','cxp'].includes(doc.vista)", label: "Edad", fieldtype: "Select",
		  options: ["", "por_vencer", "0-30", "1-30", "31-60", "61-90", "90+"] },
		{ fieldname: "solo_vencido", depends_on: "eval:['cxc','cxp'].includes(doc.vista)", label: "Solo vencido", fieldtype: "Check" },
		{ fieldname: "margen_max", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Margen menor a (%)", fieldtype: "Float" },
		{ fieldname: "sin_costo", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Solo sin costo", fieldtype: "Check" },
		{ fieldname: "descuento_min", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Descuento desde (%)", fieldtype: "Float" },
		{ fieldname: "convertida", depends_on: "eval:['cotizaciones'].includes(doc.vista)", label: "¿Convertida?", fieldtype: "Select", options: ["", "Sí", "No"] },
		{ fieldname: "fecha", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Día", fieldtype: "Date" },
		{ fieldname: "factura", depends_on: "eval:['ventas'].includes(doc.vista)", label: "Factura", fieldtype: "Link", options: "Sales Invoice" },
		{ fieldname: "empresa", label: "Empresa", fieldtype: "Link", options: "Company", depends_on: "eval:doc.empresa" },
		{ fieldname: "dias", depends_on: "eval:['caja'].includes(doc.vista)", label: "Días a proyectar", fieldtype: "Int", default: 90 },
	],
	onload(report) {
		report.page.add_inner_button("← Volver al tablero", () => (window.history.length > 1 ? window.history.back() : frappe.set_route("executive-360")));
		// La misma información en la pantalla nativa de ERPNext, con el período y los filtros que aplican.
		report.page.add_inner_button("Abrir en ERPNext ↗", () => {
			const v = (k) => frappe.query_report.get_filter_value(k);
			const company = frappe.defaults.get_default("company");
			const entre = (campo) => (v("desde") && v("hasta") ? { [campo]: ["between", [v("desde"), v("hasta")]] } : {});
			const ir = {
				ventas: () => ["List", "Sales Invoice", { docstatus: 1, ...entre("posting_date"), ...(v("cliente") ? { customer: v("cliente") } : {}) }],
				cotizaciones: () => ["List", "Quotation", { docstatus: 1, ...entre("transaction_date") }],
				recaudos: () => ["List", "Payment Entry", { docstatus: 1, payment_type: "Receive", ...entre("posting_date") }],
				cxc: () => ["query-report", "Accounts Receivable", { company, ...(v("cliente") ? { party_type: "Customer", party: [v("cliente")] } : {}) }],
				caja: () => ["query-report", "Accounts Receivable", { company }],
				cxp: () => ["query-report", "Accounts Payable", { company, ...(v("proveedor") ? { party_type: "Supplier", party: [v("proveedor")] } : {}) }],
				inventario: () => ["query-report", "Stock Balance", { company, ...(v("bodega") ? { warehouse: v("bodega") } : {}) }],
			}[v("vista")];
			if (!ir) return;
			e360_ir(...ir());
		});
	},
};
