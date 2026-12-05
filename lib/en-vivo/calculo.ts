// Inicio «En vivo» (29-nov) — piezas puras: sin base, sin red. La idea
// salió de un video que trajo el usuario (un equipo celebrando frente a un
// tablero de ventas del día en un televisor); el diseño es el de Zilonix.

import { aCentavos, desdeCentavos } from "@/lib/finanzas/utilidad-venta";

export const MONEDA_DEFECTO = "COP";
export const HORAS_DIA = 24;
export const MAX_ULTIMAS_VENTAS = 8;
// Cada cuánto el navegador vuelve a preguntar. Las ventas de ML entran por
// los avisos (casi al instante) y el despertador de 5 min; 20 s basta para
// que el contador «se mueva» sin cargar la base.
export const SEGUNDOS_REFRESCO = 20;

export type TotalMoneda = { moneda: string; total: string; pedidos: number };

// La moneda que se pinta: la del mayor número de pedidos de hoy (empate →
// orden alfabético, para que nunca cambie entre refrescos), o COP si no hay
// ventas. Las demás quedan avisadas aparte, nunca sumadas: no se mezclan
// monedas.
export function elegirMoneda(filas: TotalMoneda[]): string {
  const conVentas = filas.filter((f) => f.pedidos > 0);
  if (conVentas.length === 0) return MONEDA_DEFECTO;
  return [...conVentas].sort((a, b) => b.pedidos - a.pedidos || a.moneda.localeCompare(b.moneda))[0].moneda;
}

// 24 casillas (hora de Bogotá 0–23) con lo vendido en la moneda elegida.
// Solo para dibujar: Number alcanza para la altura de una barra.
export function serieHoras(filas: { hora: number; moneda: string; total: string }[], moneda: string): number[] {
  const serie = Array.from({ length: HORAS_DIA }, () => 0);
  for (const f of filas) {
    if (f.moneda !== moneda || !Number.isInteger(f.hora) || f.hora < 0 || f.hora >= HORAS_DIA) continue;
    const valor = Number(f.total);
    if (Number.isFinite(valor)) serie[f.hora] += valor;
  }
  return serie;
}

// Variación de hoy contra ayer a la misma hora, en %. null si ayer a esta
// hora no había ventas (no hay contra qué comparar: nunca «+∞ %»).
export function variacionPct(hoy: string, ayer: string): number | null {
  const h = Number(hoy);
  const a = Number(ayer);
  if (!Number.isFinite(h) || !Number.isFinite(a) || a <= 0) return null;
  return Math.round(((h - a) / a) * 100);
}

// Avance hacia la meta del día, 0–100+ (puede pasar de 100).
export function avanceMeta(vendido: number, meta: number | null): number | null {
  if (meta === null || !(meta > 0) || !Number.isFinite(vendido)) return null;
  return Math.floor((vendido / meta) * 100);
}

// Se celebra solo al CRUZAR la meta con la pantalla abierta: venía por
// debajo y ahora llegó o pasó. Abrir Inicio con la meta ya cumplida no
// celebra (no sería «en vivo»).
export function cruzoMeta(anterior: number, actual: number, meta: number | null): boolean {
  return meta !== null && meta > 0 && anterior < meta && actual >= meta;
}

// Las ventas de la lista que no estaban en la vuelta anterior.
export function idsNuevos(anteriores: ReadonlySet<string>, actuales: { id: string }[]): string[] {
  return actuales.filter((v) => !anteriores.has(v.id)).map((v) => v.id);
}

// Monto de la meta escrito por el Dueño: solo dígitos (se aceptan puntos o
// comas de miles, que es como se escribe en Colombia). Devuelve el texto
// para numeric(14,2) o null si no sirve. Sin decimales: es una meta.
export function leerMontoMeta(entrada: unknown): string | null {
  if (typeof entrada !== "string") return null;
  const limpio = entrada.replace(/[\s.,$]/g, "");
  if (!/^\d{1,12}$/.test(limpio)) return null;
  const sinCeros = limpio.replace(/^0+/, "");
  if (sinCeros === "") return null;
  return `${sinCeros}.00`;
}

// Ranking por categoría (3-dic): la categoría propia del SKU (skus.categoria,
// lista fija de lib/inventario/categorias-foto-producto.ts). Monto = lo de
// las líneas de esa categoría; pedidos = pedidos que traen al menos una.
export type VentasCategoria = { categoria: string; total: string; pedidos: number };
export type FilaCategoria = { categoria: string | null; moneda: string; total: string; pedidos: number };

// Puro (sin base): filtra la moneda, ordena de mayor a menor monto (en
// centavos BigInt, empate por nombre) y separa lo que no tiene categoría.
export function rankingCategorias(filas: FilaCategoria[], moneda: string): { porCategoria: VentasCategoria[]; sinCategoria: number } {
  const conCategoria: (VentasCategoria & { c: bigint })[] = [];
  let sinCategoria = 0;
  for (const f of filas) {
    if (f.moneda !== moneda) continue;
    if (!f.categoria) {
      sinCategoria += Number(f.pedidos);
      continue;
    }
    conCategoria.push({ categoria: f.categoria, total: f.total, pedidos: Number(f.pedidos), c: aCentavos(f.total) });
  }
  const porCategoria = conCategoria
    .sort((a, b) => (b.c > a.c ? 1 : b.c < a.c ? -1 : a.categoria.localeCompare(b.categoria)))
    .map(({ categoria, c, pedidos }) => ({ categoria, total: desdeCentavos(c), pedidos }));
  return { porCategoria, sinCategoria };
}

// Una línea vendida hoy, ya con su categoría (null = sin categoría). En
// vivo arma estas líneas en lib/en-vivo/datos.ts: ML con la categoría
// principal de Mercado Libre, Falabella con la del SKU.
export type LineaCategoria = { pedido: string; moneda: string; categoria: string | null; monto: string };

// Agrupa por (categoría, moneda): suma en centavos y cuenta pedidos
// distintos (un pedido con dos líneas de la misma categoría cuenta una vez).
export function agruparLineasCategoria(lineas: LineaCategoria[]): FilaCategoria[] {
  const grupos = new Map<string, { categoria: string | null; moneda: string; c: bigint; pedidos: Set<string> }>();
  for (const l of lineas) {
    const clave = JSON.stringify([l.categoria, l.moneda]);
    const g = grupos.get(clave) ?? { categoria: l.categoria, moneda: l.moneda, c: BigInt(0), pedidos: new Set<string>() };
    g.c += aCentavos(l.monto);
    g.pedidos.add(l.pedido);
    grupos.set(clave, g);
  }
  return [...grupos.values()].map((g) => ({ categoria: g.categoria, moneda: g.moneda, total: desdeCentavos(g.c), pedidos: g.pedidos.size }));
}
