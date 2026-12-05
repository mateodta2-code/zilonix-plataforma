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

// Despacho automático al convenio (2-dic, Refs #849) — decisión pura, sin base
// de datos: la usan el gancho de ventas (crear el despacho) y la tarjeta de
// Despachos (explicar por qué NO se creó solo), así las dos nunca se contradicen.
export const HORAS_VENTA_RECIENTE_AUTOMATICO = 72;

export type MotivoSinDespachoAutomatico =
  | "no_pagado"
  | "full"
  | "ya_despachado"
  | "venta_vieja"
  | "convenio_inactivo"
  | "sku_no_coincide"
  | "sku_otro_proveedor"
  | "proveedor_no_coincide";

export const MENSAJE_SIN_DESPACHO_AUTOMATICO: Record<MotivoSinDespachoAutomatico, string> = {
  no_pagado: "No se despachó solo: el pedido no está pagado",
  full: "No se despachó solo: el pedido es de Full",
  ya_despachado: "No se despachó solo: el pedido ya salió",
  venta_vieja: "No se despachó solo: la venta no es reciente",
  convenio_inactivo: "No se despachó solo: el convenio no está activo",
  sku_no_coincide: "No se despachó solo: el SKU no está en el convenio",
  sku_otro_proveedor: "No se despachó solo: producto de otro proveedor, no va a la bodega del convenio",
  proveedor_no_coincide: "No se despachó solo: algún producto no es de este proveedor",
};

export type ConvenioParaDecision = {
  id: string;
  estado: string;
  modo: string;
  creadoTs: Date;
  decididoTs: Date | null;
  terceroId: string | null;
  // Nombre de la empresa dueña (snapshot del convenio), solo para el aviso
  // «Producto de otro proveedor, no va a <dueña>».
  duenaNombre?: string;
  // Modo bodega: disponible por SKU (en mayúscula) de SU bodega. Modo proveedor: se ignora.
  // Ya no decide si se despacha (regla de Sharel, 4-dic): solo elige el
  // convenio donde existen todos los SKU cuando hay más de uno.
  stock: Map<string, number>;
};

export type EntradaDecisionAutomatica = {
  pedido: { estado: string; fecha: Date; esFull: boolean; yaDespachado: boolean };
  lineas: { sku: string; cantidad: number }[];
  convenios: ConvenioParaDecision[];
  // Maestra de la vendedora: tercero de cada SKU (en mayúscula); ausente = sin proveedor.
  terceroPorSku: Map<string, string | null>;
  ahora: Date;
};

export type DecisionAutomatica =
  | { despachar: true; convenioId: string }
  | { despachar: false; motivo: MotivoSinDespachoAutomatico; duenaNombre?: string };

// Texto del aviso en Pendientes. Con «sku_otro_proveedor» nombra a la dueña
// cuando se sabe (todas las bodegas recientes son de la misma empresa).
export function mensajeSinDespachoAutomatico(d: { motivo: MotivoSinDespachoAutomatico; duenaNombre?: string }): string {
  if (d.motivo === "sku_otro_proveedor" && d.duenaNombre) return `No se despachó solo: producto de otro proveedor, no va a ${d.duenaNombre}`;
  return MENSAJE_SIN_DESPACHO_AUTOMATICO[d.motivo];
}

export function decidirDespachoAutomatico(e: EntradaDecisionAutomatica): DecisionAutomatica {
  const no = (motivo: MotivoSinDespachoAutomatico): DecisionAutomatica => ({ despachar: false, motivo });
  if (e.pedido.estado !== "paid") return no("no_pagado");
  if (e.pedido.esFull) return no("full");
  if (e.pedido.yaDespachado) return no("ya_despachado");
  const activos = e.convenios.filter((c) => c.estado === "activo").sort((a, b) => a.creadoTs.getTime() - b.creadoTs.getTime() || a.id.localeCompare(b.id));
  if (activos.length === 0) return no("convenio_inactivo");

  let lineas: { sku: string; cantidad: number }[];
  try {
    lineas = agruparLineasConvenio(e.lineas);
  } catch {
    return no("sku_no_coincide");
  }
  const limite = e.ahora.getTime() - HORAS_VENTA_RECIENTE_AUTOMATICO * 3600_000;
  // Regla de Sharel (5-dic, Refs #855; reemplaza la del 4-dic): un pedido va
  // al convenio de BODEGA solo si TODOS sus SKU existen en la dueña
  // (c.stock.has), haya o no stock — sin stock la reserva deja el saldo en
  // negativo y la tarjeta dice «Sin stock, escalar a la tienda». Si algún SKU
  // no existe en ninguna bodega reciente (producto de otro proveedor, o un
  // pedido mezclado, que no se parte), NO va: se queda en Pendientes de la
  // tienda con «sku_otro_proveedor». Antes iba igual a la primera bodega y la
  // dueña recibía tarjetas «SKU no existe en la bodega» que no eran suyas.
  let peor: MotivoSinDespachoAutomatico = "venta_vieja";
  let hayReciente = false;
  const duenasSinSku = new Set<string>();
  let hayBodegaSinSku = false;
  for (const c of activos) {
    if (e.pedido.fecha.getTime() < limite || (c.decididoTs && e.pedido.fecha.getTime() <= c.decididoTs.getTime())) continue;
    hayReciente = true;
    if (c.modo === "proveedor") {
      if (lineas.every((l) => c.terceroId !== null && e.terceroPorSku.get(l.sku) === c.terceroId)) return { despachar: true, convenioId: c.id };
      peor = "proveedor_no_coincide";
      continue;
    }
    if (lineas.every((l) => c.stock.has(l.sku))) return { despachar: true, convenioId: c.id };
    hayBodegaSinSku = true;
    duenasSinSku.add(c.duenaNombre ?? "");
  }
  if (hayBodegaSinSku) {
    const [unica] = duenasSinSku;
    return duenasSinSku.size === 1 && unica ? { despachar: false, motivo: "sku_otro_proveedor", duenaNombre: unica } : no("sku_otro_proveedor");
  }
  return no(hayReciente ? peor : "venta_vieja");
}

// «No puedo despachar» (Refs #855): la dueña devuelve el pedido a la tienda.
// Pura: la usan el servidor (validación) y los formularios (etiquetas). El
// CHECK de despachos_convenio y devolver_despacho_convenio validan lo mismo.
export type MotivoDevolucionConvenio = "sin_stock" | "producto_danado" | "otro";

export const ETIQUETA_MOTIVO_DEVOLUCION: Record<MotivoDevolucionConvenio, string> = {
  sin_stock: "Sin stock",
  producto_danado: "Producto dañado",
  otro: "Otro",
};

export const LARGO_MAXIMO_NOTA_DEVOLUCION = 300;

export function esMotivoDevolucion(valor: string): valor is MotivoDevolucionConvenio {
  // hasOwn y no `in`: «constructor» o «toString» heredados pasaban como motivo.
  return Object.hasOwn(ETIQUETA_MOTIVO_DEVOLUCION, valor);
}

// Devuelve el error para mostrar, o null si la devolución es válida. La
// nota es obligatoria solo con «Otro».
export function validarDevolucion(motivo: string, nota: string | null): string | null {
  if (!esMotivoDevolucion(motivo)) return "Elige el motivo.";
  const limpia = (nota ?? "").trim();
  if (motivo === "otro" && !limpia) return "Escribe una nota para el motivo «Otro».";
  if (limpia.length > LARGO_MAXIMO_NOTA_DEVOLUCION) return `La nota admite máximo ${LARGO_MAXIMO_NOTA_DEVOLUCION} caracteres.`;
  return null;
}
