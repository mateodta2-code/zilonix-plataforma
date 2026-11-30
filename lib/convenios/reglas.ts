// Convenios entre empresas (28-nov) — reglas puras, sin base de datos, para
// que se puedan probar sin Postgres.

export type EstadoConvenio = "pendiente" | "activo" | "pausado" | "rechazado" | "revocado";

export const ETIQUETA_ESTADO_CONVENIO: Record<EstadoConvenio, string> = {
  pendiente: "Pendiente de aprobación",
  activo: "Convenio activo",
  pausado: "Pausado",
  rechazado: "Rechazado",
  revocado: "Revocado",
};

// Qué puede hacer la empresa dueña desde cada estado. Un convenio
// rechazado o revocado no se reactiva: la vendedora vuelve a pedirlo.
const TRANSICIONES: Record<EstadoConvenio, EstadoConvenio[]> = {
  pendiente: ["activo", "rechazado"],
  activo: ["pausado", "revocado"],
  pausado: ["activo", "revocado"],
  rechazado: [],
  revocado: [],
};

export function transicionesPermitidas(desde: EstadoConvenio): EstadoConvenio[] {
  return TRANSICIONES[desde] ?? [];
}

export function puedeTransicionar(desde: EstadoConvenio, hacia: EstadoConvenio): boolean {
  return transicionesPermitidas(desde).includes(hacia);
}

export function esEstadoConvenio(valor: string): valor is EstadoConvenio {
  return valor in TRANSICIONES;
}

// Solo una bodega propia (con stock dentro de ZILONIX) puede ser pública:
// Full y las de terceros son de referencia y no se pueden despachar por convenio.
export function puedeSerPublica(tipo: string): boolean {
  return tipo === "propia";
}

export type LineaConvenio = { sku: string; cantidad: number };

// Suma los SKU repetidos y rechaza líneas sin SKU o con cantidades inválidas.
export function agruparLineasConvenio<T extends { sku: string; cantidad: number }>(lineas: T[]): { sku: string; cantidad: number }[] {
  const acumulado = new Map<string, number>();
  for (const l of lineas) {
    const sku = l.sku.trim().toUpperCase();
    if (!sku) throw new Error("Hay un producto del pedido sin SKU: asígnale uno antes de enviarlo.");
    if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) throw new Error("Las cantidades deben ser enteros mayores que 0.");
    acumulado.set(sku, (acumulado.get(sku) ?? 0) + l.cantidad);
  }
  if (acumulado.size === 0) throw new Error("El pedido no tiene productos para enviar.");
  return [...acumulado].map(([sku, cantidad]) => ({ sku, cantidad }));
}
