// Issue #128 — tipo y texto del resumen de «Aplicar costos de la
// maestra». Archivo puro (sin base de datos) para que lo usen también
// los componentes de cliente.

export type ResumenAplicarCostos = {
  // Ventas que pasaron a tener costo congelado en esta pasada (incluye
  // órdenes hermanas del mismo envío que se congelaron juntas).
  congeladas: number;
  // Siguen sin congelar porque alguna línea no trae SKU de ML.
  sinCodigo: number;
  // Siguen sin congelar porque algún SKU no tiene costo en la maestra.
  sinCostoEnMaestra: number;
  // Todas las líneas con costo, pero otra regla del congelado lo impide
  // (forma de entrega desconocida, Flex sin valor).
  otrasReglas: number;
  // Ventas YA congeladas de estos SKU cuyo costo congelado difiere del de
  // la maestra hoy (sin corrección manual). No se tocan: se avisa para
  // que la persona use el recálculo de #131 con vista previa.
  congeladasConCostoDistinto: number;
};

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

// Texto para la persona: "N ventas pasaron a tener costo; M siguen sin
// costo (X sin SKU, Y con SKU que no está en la maestra)".
export function textoResumenAplicarCostos(r: ResumenAplicarCostos): string {
  const siguen = r.sinCodigo + r.sinCostoEnMaestra + r.otrasReglas;
  const detalle = [`${r.sinCodigo} sin SKU`, `${r.sinCostoEnMaestra} con SKU que no está en la maestra`];
  if (r.otrasReglas > 0) detalle.push(`${r.otrasReglas} por forma de entrega o Flex sin valor`);
  return `${plural(r.congeladas, "venta pasó", "ventas pasaron")} a tener costo; ${plural(siguen, "sigue", "siguen")} sin costo (${detalle.join(", ")}).`;
}
