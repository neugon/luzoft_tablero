// Carga en todas las pantallas el CSS global de "Configuración Tablero" (opcional).
(function () {
	const css = frappe.boot && frappe.boot.luzoft_tablero_css;
	if (!css) return;
	let s = document.getElementById("luzoft-tablero-css");
	if (!s) {
		s = document.createElement("style");
		s.id = "luzoft-tablero-css";
		document.head.appendChild(s);
	}
	s.textContent = css;
})();
