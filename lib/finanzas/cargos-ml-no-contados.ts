import type { CargoMl } from "@/lib/ml/facturacion";

// Clasifica los cargos de la facturación de Mercado Libre (lib/ml/facturacion.ts)
// en tres grupos. Pura: sin base ni red, para poder probar cada regla.
//
// - registrar: cargos que Seller hoy no cuenta en ningún lado (Full,
//   publicaciones, cargos fijos). Fase 2: entran solos a Gastos como pagados.
// - yaContado: lo que ya resta en la utilidad de cada venta (cargo por
//   venta, Mercado Envíos, Product Ads) o cualquier cargo atado a una orden
//   o un envío. Registrarlo en Gastos lo contaría dos veces.
// - porRevisar: todo lo demás. Nunca se incluye ni se descarta en silencio:
//   una persona lo mira y, si se repite, se agrega a una de las listas.

export type GrupoCargoMl = "registrar" | "yaContado" | "porRevisar";

// fulfillment_info.type — lista documentada por ML (página Provisiones,
// sección Fulfillment). SPACE_CANCELLATION es la nota de crédito de un
// espacio comprado: entra con signo negativo (ver signoCargo).
export const TIPOS_FULL_A_REGISTRAR: ReadonlySet<string> = new Set([
  "WAREHOUSING",
  "AGING",
  "INBOUND_COLLECT",
  "INBOUND_PENALTY",
  "WITHDRAWAL",
  "OVERAGE",
  "SPACE_PURCHASE",
  "SPACE_CANCELLATION",
]);

// detail_sub_type que ya cuentan en la utilidad de la venta: CV (cargo por
// venta), CXD (cargo por Mercado Envíos), PADS (Product Ads). Códigos vistos
// en los ejemplos de la doc de Reportes de Facturación.
export const SUBTIPOS_YA_CONTADOS: ReadonlySet<string> = new Set(["CV", "CXD", "PADS"]);

// La doc no publica los códigos de costo de publicación ni de cargos fijos
// o suscripción (la lista "Valores posibles" sale vacía). Mientras no se
// confirmen con una respuesta real, se reconocen por el texto del cobro
// (transaction_detail). Solo se mira DESPUÉS de descartar lo atado a una
// orden, así un "costo fijo" de una venta nunca entra acá.
const TEXTO_PUBLICACION_O_FIJO = /(costo|cargo|tarifa)s? (de|por) (la |las )?publicaci|suscripci|cargo fijo|costo fijo|mensualidad/i;

export type MotivoClasificacion = "full" | "subtipo_ya_contado" | "atado_a_orden" | "publicacion_o_fijo" | "desconocido";

export function clasificarCargoMl(cargo: CargoMl): { grupo: GrupoCargoMl; motivo: MotivoClasificacion } {
  if (cargo.tipoFull && TIPOS_FULL_A_REGISTRAR.has(cargo.tipoFull)) return { grupo: "registrar", motivo: "full" };
  if (cargo.subtipo && SUBTIPOS_YA_CONTADOS.has(cargo.subtipo)) return { grupo: "yaContado", motivo: "subtipo_ya_contado" };
  if (cargo.ordenId || cargo.envioId) return { grupo: "yaContado", motivo: "atado_a_orden" };
  if (cargo.detalle && TEXTO_PUBLICACION_O_FIJO.test(cargo.detalle)) return { grupo: "registrar", motivo: "publicacion_o_fijo" };
  return { grupo: "porRevisar", motivo: "desconocido" };
}

// Lo que ve la pantalla por cargo.
export type CargoMlClasificado = {
  idCargo: string; // `${cuentaId}:${cargo.idCargo}` — estable, sirve de llave en la fase 2
  cuentaId: string;
  fecha: string | null;
  concepto: string; // subtipo o tipo Full; "—" si ML no manda ninguno
  detalle: string;
  monto: number; // con signo: negativo resta
  moneda: string;
  grupo: GrupoCargoMl;
  motivo: MotivoClasificacion;
};

export type TotalMoneda = { moneda: string; total: number };

export type CargosMlClasificados = Record<GrupoCargoMl, { cargos: CargoMlClasificado[]; totales: TotalMoneda[] }>;

// Una cuenta de ML factura en una sola moneda, pero varias cuentas pueden
// ser de sitios distintos: los totales nunca mezclan monedas.
function totalesPorMoneda(cargos: CargoMlClasificado[]): TotalMoneda[] {
  const mapa = new Map<string, number>();
  for (const c of cargos) mapa.set(c.moneda, (mapa.get(c.moneda) ?? 0) + c.monto);
  return [...mapa.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([moneda, total]) => ({ moneda, total: Math.round(total * 100) / 100 }));
}

export function clasificarCargosMl(
  porCuenta: readonly { cuentaId: string; monedaPorDefecto: string; cargos: readonly CargoMl[] }[]
): CargosMlClasificados {
  const grupos: Record<GrupoCargoMl, CargoMlClasificado[]> = { registrar: [], yaContado: [], porRevisar: [] };
  for (const { cuentaId, monedaPorDefecto, cargos } of porCuenta) {
    for (const cargo of cargos) {
      const { grupo, motivo } = clasificarCargoMl(cargo);
      grupos[grupo].push({
        idCargo: `${cuentaId}:${cargo.idCargo}`,
        cuentaId,
        fecha: cargo.fecha,
        concepto: cargo.tipoFull ?? cargo.subtipo ?? "—",
        detalle: cargo.detalle ?? "Sin detalle",
        monto: cargo.monto,
        moneda: cargo.moneda ?? monedaPorDefecto,
        grupo,
        motivo,
      });
    }
  }
  const resultado = {} as CargosMlClasificados;
  for (const grupo of ["registrar", "yaContado", "porRevisar"] as const) {
    const cargos = grupos[grupo].sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? "") || a.idCargo.localeCompare(b.idCargo));
    resultado[grupo] = { cargos, totales: totalesPorMoneda(cargos) };
  }
  return resultado;
}
