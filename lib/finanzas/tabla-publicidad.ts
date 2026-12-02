import { and, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasMl, publicidadMetricasDiarias } from "@/db/schema";
import { leerConfiguracionFinanzas } from "@/lib/configuracion-finanzas";
import { requierePermiso } from "@/lib/permisos";
import { ACOS_MAXIMO } from "@/lib/publicidad/config";
import { conIva } from "./indicadores";
import { MONEDA_PUBLICIDAD, type Tramo } from "./tablero";
import { aCentavos, desdeCentavos } from "./utilidad-venta";

// Inicio (Refs #143, #255) — tabla «Publicidad · inversión por cuenta»
// que reemplaza el gráfico de barras. Una fila por cuenta ML de la
// empresa (las que no gastaron salen en cero, el gráfico las ocultaba)
// y una fila Σ TOTAL.
//
// Fuente: publicidad_metricas_diarias, SOLO nivel 'campana' (misma regla
// de leerPublicidadTramo en tablero.ts): el nivel 'cuenta' puede faltar
// y sumar los dos duplicaría el gasto. Solo lee lo ya sincronizado: no
// llama a Mercado Libre.
//
// Ojo con los nombres: la columna `ventas_publicidad` de la base es la
// CANTIDAD de ventas con publicidad; el valor en plata es `monto_total`.
// (En lib/publicidad/kpis.ts `ventasPublicidad` es plata — no mezclar.)
//
// Decisión de Sharel: el ACOS se calcula sobre la inversión SIN IVA (lo
// que reporta Mercado Libre) y el ROI sobre la inversión CON IVA (lo que
// de verdad sale de la caja). Ambos se recalculan con las sumas del
// tramo, nunca promediando ratios por día ni por cuenta.

// ---------------------------------------------------------------------------
// Parte pura
// ---------------------------------------------------------------------------

// Umbrales del color del ACOS, como fracción en texto decimal (sin
// float). El rojo es el mismo tope de lib/publicidad/config.ts.
export const ACOS_LIMITE_VERDE = "0.10";
export const ACOS_LIMITE_ROJO = ACOS_MAXIMO;

export type BandaAcos = "verde" | "naranja" | "rojo";

export type CeldaAcos =
  // `texto` con 1 decimal y punto: "2.4".
  | { tipo: "valor"; texto: string; banda: BandaAcos }
  // Gasto > 0 sin valor de ventas: no hay ACOS posible, se marca en rojo.
  | { tipo: "sinVentas" }
  // Falta el valor de ventas (NULL en la base): no se inventa.
  | { tipo: "sinDato" };

// Lo que devuelve la base por cuenta (sumas del tramo). `filas` = filas
// de métricas que encontró el LEFT JOIN: 0 es «cuenta sin publicidad»
// (ceros), > 0 con una suma null es «sin dato» (todas las filas NULL).
export type SumaCuentaPublicidad = {
  cuentaMlId: string;
  nickname: string;
  filas: number;
  costo: string | null;
  ventas: string | null;
  valor: string | null;
};

export type FilaTablaPublicidad = {
  cuentaMlId: string | null; // null en la fila Σ TOTAL
  nickname: string;
  invSinIva: string;
  invConIva: string | null; // null: IVA de publicidad sin configurar
  ventas: number | null; // null: sin dato
  valorVentas: string | null; // null: sin dato
  acos: CeldaAcos;
  roi: string | null; // "34.5"; null: IVA sin configurar o sin dato
};

export type TablaPublicidad = {
  desde: string;
  hasta: string;
  moneda: string;
  iva: string | null;
  filas: FilaTablaPublicidad[];
  total: FilaTablaPublicidad | null; // null: la empresa no tiene cuentas
};

const CERO = BigInt(0);
const DIEZ = BigInt(10);

// a ÷ b con 1 decimal, redondeo half-up (a, b ≥ 0, b > 0), en décimas.
function decimasHalfUp(numerador: bigint, denominador: bigint): bigint {
  return (numerador * DIEZ * BigInt(2) + denominador) / (denominador * BigInt(2));
}

function textoDecimas(decimas: bigint): string {
  return `${decimas / DIEZ}.${decimas % DIEZ}`;
}

// Fracción "0.20" → décimas de punto porcentual (200).
function fraccionADecimasPct(fraccion: string): bigint {
  return aCentavos(fraccion) * DIEZ;
}

export function bandaAcos(decimas: bigint): BandaAcos {
  if (decimas >= fraccionADecimasPct(ACOS_LIMITE_ROJO)) return "rojo";
  if (decimas >= fraccionADecimasPct(ACOS_LIMITE_VERDE)) return "naranja";
  return "verde";
}

// ACOS % = inversión SIN IVA ÷ valor ventas ads × 100.
export function calcularAcos(invSinIva: string, valorVentas: string | null): CeldaAcos {
  if (valorVentas === null) return { tipo: "sinDato" };
  const costo = aCentavos(invSinIva);
  const valor = aCentavos(valorVentas);
  if (valor === CERO) return costo === CERO ? { tipo: "valor", texto: "0.0", banda: "verde" } : { tipo: "sinVentas" };
  const decimas = decimasHalfUp(costo * BigInt(100), valor);
  return { tipo: "valor", texto: textoDecimas(decimas), banda: bandaAcos(decimas) };
}

// ROI = valor ventas ads ÷ inversión CON IVA ("34.5", se pinta «34.5x»).
export function calcularRoi(valorVentas: string | null, invConIva: string | null): string | null {
  if (valorVentas === null || invConIva === null) return null;
  const inversion = aCentavos(invConIva);
  if (inversion === CERO) return "0.0";
  return textoDecimas(decimasHalfUp(aCentavos(valorVentas), inversion));
}

function fila(cuentaMlId: string | null, nickname: string, invSinIva: string, invConIva: string | null, ventas: number | null, valorVentas: string | null): FilaTablaPublicidad {
  return { cuentaMlId, nickname, invSinIva, invConIva, ventas, valorVentas, acos: calcularAcos(invSinIva, valorVentas), roi: calcularRoi(valorVentas, invConIva) };
}

// Suma de una columna; si alguna cuenta no tiene el dato, el total
// tampoco (un total parcial daría un ACOS/ROI que parece real y no lo es).
function sumarOpcional<T>(valores: (T | null)[], sumar: (a: T, b: T) => T, cero: T): T | null {
  let acumulado = cero;
  for (const v of valores) {
    if (v === null) return null;
    acumulado = sumar(acumulado, v);
  }
  return acumulado;
}

const sumarMontos = (a: string, b: string) => desdeCentavos(aCentavos(a) + aCentavos(b));

export function armarTablaPublicidad(
  sumas: SumaCuentaPublicidad[],
  iva: string | null,
  tramo: { desde: string; hasta: string }
): TablaPublicidad {
  const filas = sumas
    .map((s) => {
      const sinDatos = s.filas === 0;
      const invSinIva = desdeCentavos(aCentavos(s.costo ?? "0.00"));
      const invConIva = iva === null ? null : conIva(invSinIva, iva);
      const ventas = sinDatos ? 0 : s.ventas === null ? null : Number(s.ventas);
      const valorVentas = sinDatos ? "0.00" : s.valor === null ? null : desdeCentavos(aCentavos(s.valor));
      return fila(s.cuentaMlId, s.nickname, invSinIva, invConIva, ventas, valorVentas);
    })
    // Mayor a menor inversión sin IVA; desempate (y las de $0) por nickname.
    .sort((a, b) => {
      const diferencia = aCentavos(b.invSinIva) - aCentavos(a.invSinIva);
      if (diferencia !== CERO) return diferencia > CERO ? 1 : -1;
      return a.nickname.localeCompare(b.nickname, "es");
    });

  const total =
    filas.length === 0
      ? null
      : fila(
          null,
          "Σ TOTAL",
          filas.reduce((s, f) => sumarMontos(s, f.invSinIva), "0.00"),
          // Suma de la columna (cuadra con lo que se ve arriba); el ROI del
          // total sale de esta suma, no de promediar los ROI por cuenta.
          iva === null ? null : filas.reduce((s, f) => sumarMontos(s, f.invConIva as string), "0.00"),
          sumarOpcional(filas.map((f) => f.ventas), (a, b) => a + b, 0),
          sumarOpcional(filas.map((f) => f.valorVentas), sumarMontos, "0.00")
        );

  return { desde: tramo.desde, hasta: tramo.hasta, moneda: MONEDA_PUBLICIDAD, iva, filas, total };
}

// ---------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------

// Postgres «undefined_table» / «undefined_object»: la migración de
// publicidad (0011) todavía no está en ese entorno. Copia de la de
// tablero.ts (privada allá; esa lógica no se toca desde este cambio).
function esObjetoInexistente(error: unknown): boolean {
  for (let e: unknown = error; e; e = (e as { cause?: unknown }).cause) {
    const codigo = (e as { code?: unknown }).code;
    if (codigo === "42P01" || codigo === "42704") return true;
  }
  return false;
}

export async function leerTablaPublicidad(empresaId: string, usuarioId: string, tramo: Tramo): Promise<TablaPublicidad> {
  await requierePermiso(usuarioId, empresaId, "finanzas", "consultar");
  const config = await leerConfiguracionFinanzas(empresaId);
  const iva = config?.ivaPublicidad ?? null;
  const rango = { desde: tramo.desdeTexto, hasta: tramo.hastaTexto };
  const m = publicidadMetricasDiarias;
  try {
    // En su propia transacción: si la tabla no existe, el error no
    // aborta ninguna otra lectura.
    const sumas = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .select({
          cuentaMlId: cuentasMl.id,
          nickname: cuentasMl.nickname,
          filas: sql<number>`count(${m.id})::int`,
          costo: sql<string | null>`sum(${m.costo})::text`,
          ventas: sql<string | null>`sum(${m.ventasPublicidad})::text`,
          valor: sql<string | null>`sum(${m.montoTotal})::text`,
        })
        .from(cuentasMl)
        // Filtros de la métrica en el ON (no en el WHERE): así la cuenta
        // sin publicidad en el tramo sigue saliendo, con ceros.
        .leftJoin(
          m,
          and(
            eq(m.cuentaMlId, cuentasMl.id),
            eq(m.empresaId, empresaId),
            eq(m.nivel, "campana"),
            gte(m.fecha, tramo.desdeTexto),
            lte(m.fecha, tramo.hastaTexto)
          )
        )
        .where(eq(cuentasMl.empresaId, empresaId))
        .groupBy(cuentasMl.id, cuentasMl.nickname)
        // Cuentas activas; una desconectada solo si gastó en el tramo,
        // para que el total cuadre con la publicidad de las tarjetas.
        .having(or(isNull(cuentasMl.desconectadaTs), sql`count(${m.id}) > 0`))
    );
    return armarTablaPublicidad(sumas, iva, rango);
  } catch (error) {
    if (esObjetoInexistente(error)) return armarTablaPublicidad([], iva, rango);
    throw error;
  }
}
