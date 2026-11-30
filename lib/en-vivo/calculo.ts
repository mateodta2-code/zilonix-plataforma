// Inicio «En vivo» (29-nov) — piezas puras: sin base, sin red. La idea
// salió de un video que trajo el usuario (un equipo celebrando frente a un
// tablero de ventas del día en un televisor); el diseño es el de Zilonix.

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

// «hace 3 min», «hace 2 h»; lo de menos de un minuto es «justo ahora».
export function haceCuanto(fechaIso: string, ahora: Date): string {
  const ms = ahora.getTime() - new Date(fechaIso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) return "justo ahora";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `hace ${min} min`;
  return `hace ${Math.floor(min / 60)} h`;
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

// «Mercado Libre · tienda» / «Falabella · tienda» para la lista de últimas ventas.
export function etiquetaVenta(marketplace: "ml" | "falabella", tienda: string): string {
  return `${marketplace === "falabella" ? "Falabella" : "Mercado Libre"} · ${tienda}`;
}
