// Reglas puras de la vista «Constelación» (1-dic-2026): estados, textos,
// clasificación de envíos y detección de subidas. SIN imports de base de
// datos: las usa también el componente del navegador
// (components/en-vivo/Constelacion.tsx). La lectura vive en constelacion.ts.

export const ESTADOS_CONSTELACION = ["ventas", "preparando", "listo", "en_camino", "novedad", "entregado"] as const;
export type EstadoConstelacion = (typeof ESTADOS_CONSTELACION)[number];

export const ETIQUETA_ESTADO: Record<EstadoConstelacion, string> = {
  ventas: "Ventas hoy",
  preparando: "Por preparar",
  listo: "Listo para despachar",
  en_camino: "En camino",
  novedad: "Novedad",
  entregado: "Entregado hoy",
};

// Texto corto para las burbujas del dibujo (el largo va en las tarjetas).
export const ETIQUETA_CORTA: Record<EstadoConstelacion, string> = {
  ventas: "Ventas",
  preparando: "Preparar",
  listo: "Listos",
  en_camino: "En camino",
  novedad: "Novedad",
  entregado: "Entregados",
};

export type TipoMovimiento = "venta" | "despachado" | "listo" | "en_camino" | "entregado" | "novedad";
export const ETIQUETA_MOVIMIENTO: Record<TipoMovimiento, string> = {
  venta: "Venta",
  despachado: "Despachado por tu equipo",
  listo: "Listo para despachar",
  en_camino: "En camino",
  entregado: "Entregado",
  novedad: "Novedad",
};

export type Marketplace = "ml" | "falabella";
export const NOMBRE_MARKETPLACE: Record<Marketplace, string> = { ml: "Mercado Libre", falabella: "Falabella" };

export type Conteos = Record<EstadoConstelacion, number>;
// vendido (2-dic-2026): plata vendida hoy en `DatosConstelacion.moneda`.
export type NodoCuenta = { id: string; nombre: string; marketplace: Marketplace; movimientos: number; conteos: Conteos; vendido: number };
export type Movimiento = { id: string; tipo: TipoMovimiento; ts: string; cuentaId: string; pedido: string };
export type DatosConstelacion = {
  generadoTs: string;
  totalMovimientos: number;
  totales: Conteos;
  // Plata vendida hoy (todas las cuentas) en la moneda de más pedidos, la
  // misma regla que el resto de En vivo. Otras monedas no se mezclan.
  moneda: string;
  vendido: number;
  cuentas: NodoCuenta[];
  // Cuentas conectadas que no se dibujan (pasan de MAX_TIENDAS_CONSTELACION).
  cuentasFuera: number;
  movimientos: Movimiento[];
};

// Las 4 tiendas que más venden hoy son hexágonos grandes con sus 6
// burbujas (más de 4 no caben sin que las órbitas choquen). Las demás
// (2-dic-2026, pedido del usuario para vendedores con 15-20 tiendas) flotan
// alrededor en pequeño; al tocar una pasa a grande en el lugar de la 4.ª y
// al tocarla otra vez todo vuelve al orden normal.
export const MAX_CUENTAS_CONSTELACION = 4;
// Tiendas que se dibujan en total (grandes + flotantes) sin montarse. Las
// que pasen de aquí (las que menos venden) solo suman en las tarjetas.
export const MAX_TIENDAS_CONSTELACION = 30;

// Qué tiendas van grandes y cuáles flotan. `cuentas` llega ordenada (las
// que más venden primero). La elegida (una flotante que se tocó) cambia de
// lugar con la 4.ª grande: esa pasa a flotar en el sitio que dejó la
// elegida, así las demás no se mueven.
export function repartirTiendas(
  cuentas: NodoCuenta[],
  elegida: string | null
): { grandes: NodoCuenta[]; flotantes: NodoCuenta[]; elegida: string | null } {
  const grandes = cuentas.slice(0, MAX_CUENTAS_CONSTELACION);
  const flotantes = cuentas.slice(MAX_CUENTAS_CONSTELACION);
  const i = elegida ? flotantes.findIndex((c) => c.id === elegida) : -1;
  if (i < 0) return { grandes, flotantes, elegida: null };
  const cuarta = grandes[grandes.length - 1];
  return {
    grandes: [...grandes.slice(0, -1), flotantes[i]],
    flotantes: flotantes.map((c, k) => (k === i ? cuarta : c)),
    elegida: flotantes[i].id,
  };
}

// Substatus de ML (lib/ml/despachos.ts, tabla oficial /shipment_statuses).
const SUBESTADOS_POR_PREPARAR = new Set(["", "ready_to_print", "invoice_pending"]);
const SUBESTADOS_YA_SALIO = new Set(["picked_up", "dropped_off", "out_for_delivery", "at_the_door"]);
const SUBESTADOS_NOVEDAD = new Set(["delayed", "contact_with_carrier_required"]);

export function conteosVacios(): Conteos {
  return { ventas: 0, preparando: 0, listo: 0, en_camino: 0, novedad: 0, entregado: 0 };
}

// En qué burbuja va un envío según su status/substatus de ML. null = no se
// dibuja (cancelado, entregado otro día, desconocido).
export function clasificarEnvio(status: string | null, substatus: string | null, entregadoHoy: boolean): EstadoConstelacion | null {
  const sub = substatus ?? "";
  switch (status) {
    case "pending":
    case "handling":
      return "preparando";
    case "ready_to_ship":
      if (SUBESTADOS_YA_SALIO.has(sub)) return "en_camino";
      return SUBESTADOS_POR_PREPARAR.has(sub) ? "preparando" : "listo";
    case "shipped":
      return SUBESTADOS_NOVEDAD.has(sub) ? "novedad" : "en_camino";
    case "not_delivered":
      return "novedad";
    case "delivered":
      return entregadoHoy ? "entregado" : null;
    default:
      return null;
  }
}

// Falabella (1-dic-2026): estados de GetOrders v2 (Statuses.Status) tal
// como los guarda lib/falabella/pedidos.ts. «failed» no es venta
// (lib/ventas/ventas-del-dia.ts) y «canceled» tampoco: no se dibujan. Un
// estado nuevo que no esté aquí no se dibuja (nunca se adivina).
export function clasificarFalabella(estado: string | null, entregadoHoy: boolean): EstadoConstelacion | null {
  switch (estado) {
    case "pending":
      return "preparando";
    case "ready_to_ship":
      return "listo";
    case "shipped":
      return "en_camino";
    case "delivered":
      return entregadoHoy ? "entregado" : null;
    case "returned":
      return "novedad";
    default:
      return null;
  }
}

// Movimiento de la lista para un evento de Falabella (cambio de estado).
export function movimientoFalabella(estado: string): TipoMovimiento | null {
  switch (estado) {
    case "ready_to_ship":
      return "listo";
    case "shipped":
      return "en_camino";
    case "delivered":
      return "entregado";
    case "returned":
      return "novedad";
    default:
      return null;
  }
}

// Qué burbujas subieron entre un refresco y el siguiente (para las
// partículas). Solo cuentas y estados que ya existían antes: la primera
// carga no dispara nada.
export function burbujasQueSubieron(antes: NodoCuenta[] | null, ahora: NodoCuenta[]): { cuentaId: string; estado: EstadoConstelacion }[] {
  if (!antes) return [];
  const previo = new Map(antes.map((c) => [c.id, c.conteos]));
  const subidas: { cuentaId: string; estado: EstadoConstelacion }[] = [];
  for (const cuenta of ahora) {
    const p = previo.get(cuenta.id);
    if (!p) continue;
    for (const estado of ESTADOS_CONSTELACION) if (cuenta.conteos[estado] > p[estado]) subidas.push({ cuentaId: cuenta.id, estado });
  }
  return subidas;
}

