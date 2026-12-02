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
export type NodoCuenta = { id: string; nombre: string; marketplace: Marketplace; movimientos: number; conteos: Conteos };
export type Movimiento = { id: string; tipo: TipoMovimiento; ts: string; cuentaId: string; pedido: string };
export type DatosConstelacion = {
  generadoTs: string;
  totalMovimientos: number;
  totales: Conteos;
  cuentas: NodoCuenta[];
  // Cuentas conectadas que no se dibujan (pasan de MAX_CUENTAS_CONSTELACION).
  cuentasFuera: number;
  movimientos: Movimiento[];
};

// Más de 4 cuentas no caben sin que las órbitas choquen: se dibujan las 4
// con más movimiento y la pantalla avisa cuántas quedaron fuera.
export const MAX_CUENTAS_CONSTELACION = 4;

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

