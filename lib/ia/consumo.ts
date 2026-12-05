import { randomUUID } from "crypto";
import { eq, gte, sql } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentes, auditoria, clavesIa, iaConsumo, iaPrecios } from "@/db/schema";
import { PROVEEDORES } from "./adaptadores";
import { gastoMesEmpresa, inicioMesColombia, topeMensualUsd } from "./presupuesto";

// Lecturas y escrituras de la pantalla «Consumo de IA».
export type ResumenConsumo = {
  tope: number | null;
  gastoEmpresa: number;
  gastoTotal: number;
  porAgente: { nombre: string; proveedor: string; origen: string; llamadas: number; tokens: number; costo: number }[];
  porProveedor: { proveedor: string; llamadas: number; costo: number }[];
  porClave: { alias: string; proveedor: string; ultimos4: string; llamadas: number; costo: number }[];
  modelosSinPrecio: { proveedor: string; modelo: string }[];
};

export async function resumenConsumoMes(ahora = new Date()): Promise<ResumenConsumo> {
  const desde = inicioMesColombia(ahora);
  const num = (v: unknown) => Number(v ?? 0);
  const [porAgente, porProveedor, porClave, gastoEmpresa, precios, enUso] = await Promise.all([
    dbSuperadmin
      .select({
        nombre: agentes.nombre,
        proveedor: iaConsumo.proveedor,
        origen: iaConsumo.origen,
        llamadas: sql<number>`count(*)`,
        tokens: sql<number>`coalesce(sum(${iaConsumo.tokensEntrada} + ${iaConsumo.tokensSalida}), 0)`,
        costo: sql<string>`coalesce(sum(${iaConsumo.costoUsd}), 0)`,
      })
      .from(iaConsumo)
      .leftJoin(agentes, eq(agentes.id, iaConsumo.agenteId))
      .where(gte(iaConsumo.creadoTs, desde))
      .groupBy(agentes.nombre, iaConsumo.proveedor, iaConsumo.origen),
    dbSuperadmin
      .select({ proveedor: iaConsumo.proveedor, llamadas: sql<number>`count(*)`, costo: sql<string>`coalesce(sum(${iaConsumo.costoUsd}), 0)` })
      .from(iaConsumo)
      .where(gte(iaConsumo.creadoTs, desde))
      .groupBy(iaConsumo.proveedor),
    dbSuperadmin
      .select({ alias: clavesIa.alias, proveedor: clavesIa.proveedor, ultimos4: clavesIa.ultimos4, llamadas: sql<number>`count(*)`, costo: sql<string>`coalesce(sum(${iaConsumo.costoUsd}), 0)` })
      .from(iaConsumo)
      .innerJoin(clavesIa, eq(clavesIa.id, iaConsumo.claveIaId))
      .where(gte(iaConsumo.creadoTs, desde))
      .groupBy(clavesIa.alias, clavesIa.proveedor, clavesIa.ultimos4),
    gastoMesEmpresa(ahora),
    dbSuperadmin.select().from(iaPrecios),
    dbSuperadmin.selectDistinct({ proveedor: agentes.proveedor, modelo: agentes.modelo }).from(agentes),
  ]);
  const conPrecio = new Set(precios.map((p) => `${p.proveedor}|${p.modelo}`));
  const filasAgente = porAgente.map((f) => ({ nombre: f.nombre ?? "(sin agente)", proveedor: f.proveedor, origen: f.origen, llamadas: num(f.llamadas), tokens: num(f.tokens), costo: num(f.costo) }));
  return {
    tope: topeMensualUsd(),
    gastoEmpresa,
    gastoTotal: filasAgente.reduce((s, f) => s + f.costo, 0),
    porAgente: filasAgente.sort((a, b) => b.costo - a.costo),
    porProveedor: porProveedor.map((f) => ({ proveedor: f.proveedor, llamadas: num(f.llamadas), costo: num(f.costo) })).sort((a, b) => b.costo - a.costo),
    porClave: porClave.map((f) => ({ ...f, llamadas: num(f.llamadas), costo: num(f.costo) })).sort((a, b) => b.costo - a.costo),
    modelosSinPrecio: enUso.filter((m) => !conPrecio.has(`${m.proveedor}|${m.modelo}`)),
  };
}

export async function listarPrecios() {
  return dbSuperadmin.select().from(iaPrecios).orderBy(iaPrecios.proveedor, iaPrecios.modelo);
}

export class PrecioInvalidoError extends Error {}

export async function guardarPrecio(usuarioId: string, e: { proveedor: string; modelo: string; entrada: string; salida: string }): Promise<void> {
  if (!(PROVEEDORES as readonly string[]).includes(e.proveedor)) throw new PrecioInvalidoError("Elige un proveedor válido.");
  const modelo = e.modelo.trim();
  if (!modelo || modelo.length > 120) throw new PrecioInvalidoError("Escribe el modelo.");
  const entrada = Number(e.entrada.replace(",", "."));
  const salida = Number(e.salida.replace(",", "."));
  if (!Number.isFinite(entrada) || !Number.isFinite(salida) || entrada < 0 || salida < 0 || entrada > 100_000 || salida > 100_000) {
    throw new PrecioInvalidoError("Los precios deben ser números de 0 en adelante (USD por millón de tokens).");
  }
  await dbSuperadmin.transaction(async (tx) => {
    await tx
      .insert(iaPrecios)
      .values({ id: randomUUID(), proveedor: e.proveedor, modelo, usdEntradaMillon: entrada.toFixed(4), usdSalidaMillon: salida.toFixed(4) })
      .onConflictDoUpdate({ target: [iaPrecios.proveedor, iaPrecios.modelo], set: { usdEntradaMillon: entrada.toFixed(4), usdSalidaMillon: salida.toFixed(4), actualizadoTs: new Date() } });
    await tx.insert(auditoria).values({
      id: randomUUID(),
      usuarioId,
      actorTipo: "persona",
      accion: "guardar_precio_ia",
      entidad: "ia_precio",
      entidadId: null,
      detalle: `${e.proveedor} · ${modelo} · ${entrada}/${salida}`,
    });
  });
}
