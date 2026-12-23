// Executive 360 · Menú completo de Gerencia (los grupos de la barra izquierda, igual que NexControl).
// Cada opción es una de tres cosas (el shell está en public/js/e360_shell.js):
//   crear: tablero propio que se abre como pestaña dentro del shell
//   url:   pantalla nativa de ERPNext { ruta: [...] para frappe.set_route, filtros } (sale del shell; "Atrás" regresa).
//          dt = doctype para ocultarla si el usuario no tiene permiso de lectura
//   pronto: todavía no está construida; muestra qué va a hacer
// El grupo "Principal" vive en tablero_gerencial.js porque monta los tableros.
// pagina = página de Executive 360 que exige la opción (se oculta a quien no tenga permiso de esa página).
// Al final del archivo están los menús por perfil (Logística y Bodega), armados con estas mismas opciones.

const _l = (dt, filtros) => ({ ruta: ["List", dt], filtros });
const _r = (rep, filtros) => ({ ruta: ["query-report", rep], filtros });
const _t = (dt) => ({ ruta: ["Tree", dt] });
const _f = (dt, name) => ({ ruta: name ? ["Form", dt, name] : ["Form", dt] });
const _td = (vista) => _r("Tablero Detalle", { vista });

window.E360_MENU_EXTRA = [
	{
		grupo: "comercial", titulo: "Comercial", icon: "shopping-cart", color: "#10b981",
		items: [
			{ key: "cotizaciones", titulo: "Cotizaciones", icon: "file-text", url: _l("Quotation"), dt: "Quotation" },
			{ key: "remisiones", titulo: "Remisiones", icon: "package", url: _l("Delivery Note"), dt: "Delivery Note" },
			{ key: "facturacion", titulo: "Facturación", icon: "receipt", url: _l("Sales Invoice"), dt: "Sales Invoice" },
			{ key: "integridad-dian", titulo: "Integridad DIAN", icon: "shield-check", pronto: "Facturas sin CUFE, rechazadas o pendientes de enviar a la DIAN, con su estado y qué hacer." },
			{ key: "notas-credito", titulo: "Notas Crédito", icon: "undo-2", url: _l("Sales Invoice", { is_return: 1 }), dt: "Sales Invoice" },
			{ key: "notas-debito", titulo: "Notas Débito", icon: "redo-2", url: _l("Sales Invoice", { is_debit_note: 1 }), dt: "Sales Invoice" },
			{ key: "recibos-caja", titulo: "Recibos de Caja", icon: "wallet", url: _l("Payment Entry", { payment_type: "Receive" }), dt: "Payment Entry" },
			{ key: "inter-sucursal", titulo: "Ventas inter-sucursal", icon: "arrow-left-right", pronto: "Lo que una sede le vende o traslada a otra, para que no infle las ventas del grupo." },
			{ key: "metas", titulo: "Metas y comisiones", icon: "target", pronto: "Metas por vendedor y mes, y la liquidación de comisiones por tramo de cumplimiento (el cálculo ya está en Dashboard x Vendedor)." },
			{ key: "informes-ventas", titulo: "Informes Ventas", icon: "chart-column", pronto: "Ventas por periodo, sede, canal, marca y categoría, con comparativo y exportación." },
			{ key: "facturas-referencia", titulo: "Facturas por Referencia", icon: "search", pronto: "Todas las facturas donde salió una referencia, a qué precio y a quién." },
			{ key: "rent-vendedor", titulo: "Rentabilidad x Vendedor", icon: "user-check", pronto: "Cuánto deja cada vendedor después de costo, descuentos y comisión." },
			{ key: "segmentacion", titulo: "Segmentación de clientes", icon: "users", pronto: "Clientes por frecuencia, monto y última compra: los que crecen, los que se están yendo y los perdidos." },
			{ key: "rent-clientes", titulo: "Rentabilidad de Clientes", icon: "hand-coins", pronto: "Margen real por cliente, contando descuentos, devoluciones y días de pago." },
			{ key: "promociones", titulo: "Promociones", icon: "badge-percent", pronto: "Promociones vigentes y cuánto vendió y dejó cada una." },
		],
	},
	{
		grupo: "compras", titulo: "Compras", icon: "shopping-bag", color: "#f59e0b",
		items: [
			{ key: "ordenes-compra", titulo: "Órdenes de Compra", icon: "clipboard-list", url: _l("Purchase Order"), dt: "Purchase Order" },
			{ key: "compras-extra", titulo: "Compras extraordinarias", icon: "circle-alert", pronto: "Compras fuera de lo normal (más caras, primera vez, sin lista). Mientras tanto están en el Centro de Excepciones." },
			{ key: "facturas-compra", titulo: "Facturas de Compra", icon: "file-input", url: _l("Purchase Invoice"), dt: "Purchase Invoice" },
			{ key: "cxp", titulo: "Cuentas por Pagar", icon: "credit-card", url: _td("cxp"), dt: "Purchase Invoice" },
			{ key: "centro-compras", titulo: "Centro de Compras", icon: "shopping-bag", crear: (pg) => new E360Compras(pg), pagina: "e360-compras" },
			{ key: "predictivo", titulo: "Análisis Predictivo", icon: "trending-up", pronto: "Proyección de demanda por referencia y cuándo se acaba el stock." },
			{ key: "promo-proveedor", titulo: "Promociones de proveedor", icon: "tag", pronto: "Descuentos y bonificaciones que ofrece cada proveedor y cuándo vencen." },
			{ key: "informe-compras", titulo: "Informe de Compras", icon: "chart-column", pronto: "Compras por proveedor, marca y periodo, con variación de costos." },
		],
	},
	{
		grupo: "inventario", titulo: "Inventario", icon: "boxes", color: "#8b5cf6",
		items: [
			{ key: "productos", titulo: "Productos", icon: "package", url: _l("Item"), dt: "Item" },
			{ key: "seriales", titulo: "Seriales", icon: "scan-barcode", url: _l("Serial No"), dt: "Serial No" },
			{ key: "bodegas", titulo: "Bodegas", icon: "warehouse", url: _t("Warehouse"), dt: "Warehouse" },
			{ key: "traslados", titulo: "Traslados", icon: "arrow-left-right", url: _l("Stock Entry", { purpose: "Material Transfer" }), dt: "Stock Entry" },
			{ key: "movimientos", titulo: "Movimientos", icon: "move", url: _l("Stock Entry"), dt: "Stock Entry" },
			{ key: "kardex", titulo: "Kardex General", icon: "list", url: _r("Stock Ledger"), dt: "Stock Ledger Entry" },
			{ key: "toma-fisica", titulo: "Toma Física", icon: "clipboard-check", url: _l("Stock Reconciliation"), dt: "Stock Reconciliation" },
			{ key: "app-conteo", titulo: "App de Conteo", icon: "smartphone", pronto: "Conteo desde el celular escaneando códigos, que se vuelve una Toma Física." },
			{ key: "inv-ejecutivo", titulo: "Inventario Ejecutivo", icon: "gauge", pronto: "Valor del inventario por bodega, marca y categoría, rotación y días de inventario." },
			{ key: "stock-fecha", titulo: "Stock a una Fecha", icon: "calendar", url: _r("Stock Balance"), dt: "Stock Ledger Entry" },
			{ key: "stock-negativo", titulo: "Stock Negativo", icon: "circle-minus", pronto: "Referencias que quedaron en negativo, en qué bodega y por qué movimiento." },
			{ key: "obsoletas", titulo: "Referencias Obsoletas", icon: "archive", pronto: "Referencias que ya no se compran ni se venden y siguen en el catálogo." },
			{ key: "stock-muerto", titulo: "Stock Muerto", icon: "skull", pronto: "Inventario sin movimiento hace X días y cuánta plata tiene quieta." },
			{ key: "sku", titulo: "Ventas y Compras por SKU", icon: "barcode", pronto: "Por referencia: comprado, vendido, costo y precio en el tiempo." },
			{ key: "envios", titulo: "Informe de Envíos", icon: "truck", pronto: "Despachos por transportadora, ciudad y tiempo de entrega." },
			{ key: "comprado-vendido", titulo: "Comprado vs Vendido", icon: "scale", pronto: "Lo que se compró contra lo que se vendió por referencia, para ver sobrecompras." },
		],
	},
	{
		grupo: "cartera", titulo: "Cuentas por Cobrar", icon: "hand-coins", color: "#ef4444",
		items: [
			{ key: "cxc", titulo: "Cartera / CxC", icon: "wallet", url: _td("cxc"), dt: "Sales Invoice" },
			{ key: "centro-cobro", titulo: "Centro de Cobro", icon: "phone-call", pronto: "Lista de cobro del día: a quién llamar, gestiones, acuerdos de pago y cobro jurídico." },
		],
	},
	{
		grupo: "contabilidad", titulo: "Contabilidad", icon: "calculator", color: "#0ea5e9",
		items: [
			{ key: "dash-contable", titulo: "Dashboard contable", icon: "layout-dashboard", pronto: "Resultados del mes, balance resumido y alertas contables." },
			{ key: "plan-cuentas", titulo: "Plan de cuentas", icon: "list-tree", url: _t("Account"), dt: "Account" },
			{ key: "asientos", titulo: "Asientos contables", icon: "notebook-pen", url: _l("Journal Entry"), dt: "Journal Entry" },
			{ key: "libro-diario", titulo: "Libro Diario", icon: "book-open", url: _r("General Ledger", { categorize_by: "Categorize by Voucher (Consolidated)" }), dt: "GL Entry" },
			{ key: "libro-mayor", titulo: "Libro Mayor", icon: "book", url: _r("General Ledger", { categorize_by: "Categorize by Account" }), dt: "GL Entry" },
			{ key: "balance-prueba", titulo: "Balance de Prueba", icon: "scale", url: _r("Trial Balance"), dt: "GL Entry" },
			{ key: "estados", titulo: "Estados financieros", icon: "file-chart-column", url: { ruta: ["financial-reports"] }, dt: "GL Entry" },
			{ key: "notas-contables", titulo: "Notas de Contabilidad", icon: "sticky-note", pronto: "Notas a los estados financieros (NIIF) por periodo." },
			{ key: "auxiliar", titulo: "Auxiliar contable", icon: "user-search", url: _r("General Ledger", { categorize_by: "Categorize by Party" }), dt: "GL Entry" },
			{ key: "razones", titulo: "Razones financieras", icon: "percent", pronto: "Liquidez, endeudamiento, rotación y rentabilidad, mes a mes." },
			{ key: "resoluciones", titulo: "Resoluciones DIAN", icon: "stamp", pronto: "Resoluciones de facturación vigentes, consecutivos usados y alerta antes de que se acaben." },
			{ key: "monitoreo-dian", titulo: "Monitoreo DIAN", icon: "radar", pronto: "Estado del envío de documentos electrónicos a la DIAN en tiempo real." },
			{ key: "tesoreria", titulo: "Tesorería", icon: "landmark", pronto: "Saldos de bancos, movimientos del día y pagos programados." },
			{ key: "gastos-fijos", titulo: "Gastos Fijos", icon: "repeat", pronto: "Gastos que se repiten cada mes y su comportamiento. Los pagos recurrentes ya se cargan en Flujo de Caja." },
			{ key: "pagos-proveedores", titulo: "Pagos a Proveedores", icon: "send", url: _l("Payment Entry", { payment_type: "Pay" }), dt: "Payment Entry" },
			{ key: "saldo-terceros", titulo: "Saldo a terceros", icon: "users", pronto: "Saldo de cada tercero en todas sus cuentas, en una sola vista." },
			{ key: "caja-menor", titulo: "Caja menor", icon: "coins", pronto: "Gastos de caja menor, soportes y reembolsos." },
			{ key: "conciliacion", titulo: "Conciliación bancaria", icon: "check-check", url: _f("Bank Reconciliation Tool"), dt: "Bank Transaction" },
			{ key: "impuestos", titulo: "Impuestos", icon: "file-spreadsheet", pronto: "IVA, retenciones e ICA por periodo, listos para declarar." },
			{ key: "reglas-contables", titulo: "Reglas contables", icon: "settings-2", pronto: "Qué cuenta usa cada tipo de documento, producto y tercero." },
		],
	},
	{
		grupo: "centros-costo", titulo: "Centros de Costo", icon: "chart-pie", color: "#14b8a6",
		items: [
			{ key: "centros", titulo: "Centros de costo", icon: "list-tree", url: _t("Cost Center"), dt: "Cost Center" },
			{ key: "presupuestos", titulo: "Presupuestos", icon: "wallet-cards", url: _l("Budget"), dt: "Budget" },
			{ key: "reglas-asignacion", titulo: "Reglas asignación", icon: "split", url: _l("Cost Center Allocation"), dt: "Cost Center Allocation" },
			{ key: "informes-cc", titulo: "Informes CC", icon: "chart-column", pronto: "Resultados por centro de costo contra presupuesto." },
		],
	},
	{
		grupo: "cierre", titulo: "Cierre y NIIF", icon: "lock", color: "#64748b",
		items: [
			{ key: "activos", titulo: "Activos fijos", icon: "building-2", url: _l("Asset"), dt: "Asset" },
			{ key: "cierre-periodo", titulo: "Cierre mensual / anual", icon: "calendar-check", url: _l("Period Closing Voucher"), dt: "Period Closing Voucher" },
		],
	},
	{
		grupo: "maestros", titulo: "Maestros", icon: "database", color: "#a855f7",
		items: [
			{ key: "clientes", titulo: "Clientes", icon: "user", url: _l("Customer"), dt: "Customer" },
			{ key: "proveedores", titulo: "Proveedores", icon: "truck", url: _l("Supplier"), dt: "Supplier" },
			{ key: "vendedores", titulo: "Vendedores", icon: "user-check", url: _t("Sales Person"), dt: "Sales Person" },
			{ key: "marcas", titulo: "Marcas", icon: "tag", url: _l("Brand"), dt: "Brand" },
			{ key: "categorias", titulo: "Categorías", icon: "folder-tree", url: _t("Item Group"), dt: "Item Group" },
		],
	},
	{
		grupo: "herramientas", titulo: "Herramientas", icon: "wrench", color: "#f97316",
		items: [
			{ key: "trazabilidad", titulo: "Trazabilidad de Factura", icon: "route", pronto: "Toda la vida de una factura: cotización, pedido, remisión, guía, pagos y notas." },
		],
	},
	{
		grupo: "crm", titulo: "CRM", icon: "contact", color: "#ec4899",
		items: [
			{ key: "crm", titulo: "Abrir CRM", icon: "external-link", url: () => frappe.boot.e360_crm_url || { ruta: ["crm"] } },
		],
	},
	{
		grupo: "sistema", titulo: "Sistema", icon: "settings", color: "#475569",
		items: [
			{ key: "sucursales-conf", titulo: "Sucursales", icon: "map-pin", url: _f("Configuracion Tablero"), dt: "Configuracion Tablero" },
			{ key: "saldos-iniciales", titulo: "Saldos Iniciales", icon: "flag", url: _f("Opening Invoice Creation Tool"), dt: "Sales Invoice" },
			{ key: "usuarios", titulo: "Usuarios y permisos", icon: "shield", url: _l("User"), dt: "User" },
			{ key: "cierres-contables", titulo: "Cierres contables", icon: "lock", url: _l("Accounting Period"), dt: "Accounting Period" },
			{ key: "auditoria", titulo: "Auditoría", icon: "history", pronto: "Quién cambió qué y cuándo: precios, costos, documentos anulados y permisos." },
			{ key: "mi-empresa", titulo: "Mi Empresa", icon: "building", url: () => _f("Company", frappe.defaults.get_default("company")), dt: "Company" },
			{ key: "socios", titulo: "Tablero de Socios", icon: "briefcase", pronto: "Resumen para socios: resultados, patrimonio, dividendos y caja." },
		],
	},
];

// ---------------------------------------------------------------- menús por perfil
// Como en NexControl, cada perfil ve su propio menú. Se arma con las llaves de las opciones de arriba,
// así que una opción se define una sola vez. { seccion: "…" } pone un subtítulo dentro del grupo y
// { ref: "llave", alias: "dashboard" } muestra esa opción pero abre el tablero principal del perfil.
window.E360_PERFILES = {
	// Logística y Bodega: el mismo menú (en NexControl ambos perfiles abren el Dashboard Logística).
	logistica: [
		{ grupo: "comercial", items: ["cotizaciones", "remisiones", "facturacion", "integridad-dian", "notas-credito"] },
		{ grupo: "compras", items: ["ordenes-compra", "facturas-compra", "centro-compras", "predictivo"] },
		{ grupo: "inventario", items: ["productos", "seriales", "bodegas", "traslados", "movimientos", "app-conteo",
			{ seccion: "Reportes" }, "stock-negativo", "envios"] },
		{ grupo: "herramientas", items: ["trazabilidad"] },
	],
	// Compras: entra al Centro de Compras; el resto como el perfil "Analista de Compras" de NexControl.
	compras: [
		{ grupo: "comercial", items: ["cotizaciones", "facturacion", "integridad-dian", "notas-credito",
			{ seccion: "Reportes" }, "informes-ventas", "promociones"] },
		{ grupo: "compras", items: ["ordenes-compra", "compras-extra", "facturas-compra", { ref: "centro-compras", alias: "dashboard" },
			"predictivo", "promo-proveedor", { seccion: "Reportes" }, "informe-compras"] },
		{ grupo: "inventario", items: ["productos", "seriales", "bodegas", "traslados", "movimientos", "kardex", "toma-fisica", "app-conteo",
			{ seccion: "Reportes" }, "stock-negativo", "envios", "comprado-vendido"] },
		{ grupo: "contabilidad", items: ["auxiliar"] },
		{ grupo: "maestros", items: ["clientes", "proveedores"] },
		{ grupo: "herramientas", items: ["trazabilidad"] },
	],
};

// Devuelve los grupos del perfil con sus opciones completas, detrás del grupo "Principal" que se le pase.
window.e360_menu_perfil = (perfil, principal) => {
	const grupos = {};
	(window.E360_MENU_EXTRA || []).forEach((g) => (grupos[g.grupo] = g));
	const resto = (window.E360_PERFILES[perfil] || []).map((p) => {
		const g = grupos[p.grupo];
		if (!g) return null;
		const items = p.items.map((k) => {
			if (typeof k === "string") return g.items.find((it) => it.key === k);
			if (k.ref) {
				// la misma opción, pero que abre otra del shell (alias) en vez de su propio tablero
				const base = g.items.find((it) => it.key === k.ref);
				if (!base) return null;
				const { crear, pagina, ...resto } = base;
				return { ...resto, alias: k.alias };
			}
			return k;
		}).filter(Boolean);
		return { ...g, items };
	}).filter(Boolean);
	return [principal].concat(resto);
};

// Enlace real (para abrir en otra pestaña con Ctrl/clic central) y navegación dentro del Desk.
window.e360_href = (u) => {
	if (typeof u === "string") return u;
	const [tipo, dt, name] = u.ruta, sl = (x) => frappe.router.slug(x);
	let path = tipo === "List" ? sl(dt) : tipo === "Tree" ? `${sl(dt)}/view/tree` : tipo === "query-report" ? `query-report/${encodeURIComponent(dt)}`
		: tipo === "Form" ? (name ? `${sl(dt)}/${encodeURIComponent(name)}` : sl(dt)) : u.ruta.join("/");
	return `/app/${path}${u.filtros ? "?" + new URLSearchParams(u.filtros) : ""}` ;
};
window.e360_abrir = (u) => {
	if (typeof u === "string") return window.open(u, "_blank", "noopener");
	if (u.filtros) frappe.route_options = { ...u.filtros };
	frappe.set_route(...u.ruta);
};
