import { randomUUID } from "crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { auditoria, clavesIa, usuarios } from "@/db/schema";
import { cifrarClaveIa, descifrarClaveIa } from "@/lib/cifrado";
import { enmascararSecretos } from "./filtroSecretos";
import { obtenerProveedor, PROVEEDORES, VARIABLE_CLAVE_EMPRESA, type Proveedor } from "./adaptadores";

// Claves de IA (PR 2 y PR 7). Reglas:
// · Se guardan SOLO cifradas (AES-256-GCM) y se descifran únicamente aquí, en
//   el servidor, en el momento de la llamada.
// · Después de guardarlas NUNCA se devuelven: las listas solo traen alias y
//   los últimos 4 caracteres.
// · Al guardar se prueba con una llamada mínima; si falla, no se guarda.
// · Cada persona apaga solo las suyas. Una clave personal que falla no pasa
//   sola a la clave de la empresa.
export class ErrorClaveIa extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorClaveIa";
  }
}

export type ClaveResuelta = { apiKey: string; claveIaId: string | null; origen: "empresa" | "personal" };

export async function resolverClave(entrada: { proveedor: Proveedor; origenClave: string; claveIaId: string | null }): Promise<ClaveResuelta> {
  if (entrada.origenClave === "personal") {
    if (!entrada.claveIaId) throw new ErrorClaveIa("El agente usa una clave personal, pero no tiene ninguna asignada.");
    const [fila] = await dbSuperadmin.select().from(clavesIa).where(eq(clavesIa.id, entrada.claveIaId));
    if (!fila) throw new ErrorClaveIa("La clave personal de este agente ya no existe.");
    if (!fila.activa) throw new ErrorClaveIa(`La clave personal «${fila.alias}» está apagada. Su dueño debe encenderla o asignar otra.`);
    if (fila.proveedor !== entrada.proveedor) throw new ErrorClaveIa("La clave asignada es de otro proveedor distinto al del agente.");
    return { apiKey: descifrarClaveIa(fila.claveCifrada), claveIaId: fila.id, origen: "personal" };
  }
  // Clave de la empresa: primero las guardadas en claves_ia (sin dueño), luego la variable de Railway.
  const guardadas = await dbSuperadmin
    .select()
    .from(clavesIa)
    .where(and(isNull(clavesIa.usuarioId), eq(clavesIa.proveedor, entrada.proveedor), eq(clavesIa.activa, true)))
    .orderBy(asc(clavesIa.creadoTs));
  if (guardadas[0]) return { apiKey: descifrarClaveIa(guardadas[0].claveCifrada), claveIaId: guardadas[0].id, origen: "empresa" };
  const variable = VARIABLE_CLAVE_EMPRESA[entrada.proveedor];
  const valor = process.env[variable];
  if (!valor) throw new ErrorClaveIa(`Falta la clave de la empresa para este proveedor: configura ${variable} en Railway.`);
  return { apiKey: valor, claveIaId: null, origen: "empresa" };
}

export type ClaveVisible = {
  id: string;
  usuarioId: string | null;
  duenoNombre: string | null;
  proveedor: Proveedor;
  alias: string;
  ultimos4: string;
  activa: boolean;
  creadoTs: Date;
  ultimoUso: Date | null;
};

// Lista SIN la clave. `duenoNombre` nulo = clave de la empresa.
export async function listarClaves(): Promise<ClaveVisible[]> {
  const filas = await dbSuperadmin
    .select({
      id: clavesIa.id,
      usuarioId: clavesIa.usuarioId,
      duenoNombre: usuarios.nombre,
      proveedor: clavesIa.proveedor,
      alias: clavesIa.alias,
      ultimos4: clavesIa.ultimos4,
      activa: clavesIa.activa,
      creadoTs: clavesIa.creadoTs,
      ultimoUso: clavesIa.ultimoUso,
    })
    .from(clavesIa)
    .leftJoin(usuarios, eq(usuarios.id, clavesIa.usuarioId))
    .orderBy(desc(clavesIa.creadoTs));
  return filas as ClaveVisible[];
}

export function validarEntradaClave(entrada: { proveedor: string; alias: string; apiKey: string; modelo: string }): string | null {
  if (!(PROVEEDORES as readonly string[]).includes(entrada.proveedor)) return "Elige un proveedor válido.";
  if (!entrada.alias.trim() || entrada.alias.trim().length > 60) return "Ponle un nombre a la clave (máximo 60 caracteres).";
  if (entrada.apiKey.trim().length < 20) return "Esa clave es demasiado corta. Pega la clave completa.";
  if (/\s/.test(entrada.apiKey.trim())) return "La clave no debe tener espacios.";
  if (!entrada.modelo.trim()) return "Escribe un modelo para probar la clave.";
  return null;
}

// Guarda una clave: la prueba primero con una llamada mínima. `dueno` nulo =
// clave de la empresa. Devuelve el id; nunca la clave.
export async function guardarClave(
  superadminUsuarioId: string,
  dueno: string | null,
  entrada: { proveedor: Proveedor; alias: string; apiKey: string; modelo: string }
): Promise<string> {
  const apiKey = entrada.apiKey.trim();
  try {
    await obtenerProveedor(entrada.proveedor).chat({
      apiKey,
      modelo: entrada.modelo.trim(),
      sistema: "Responde solo con la palabra: ok",
      mensajes: [{ rol: "user", contenido: "ok" }],
      maxTokens: 16,
    });
  } catch (e) {
    throw new ErrorClaveIa(`La clave no funcionó, así que no se guardó. ${enmascararSecretos(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
  }
  const id = randomUUID();
  await dbSuperadmin.transaction(async (tx) => {
    await tx.insert(clavesIa).values({
      id,
      usuarioId: dueno,
      proveedor: entrada.proveedor,
      alias: entrada.alias.trim(),
      claveCifrada: cifrarClaveIa(apiKey),
      ultimos4: apiKey.slice(-4),
    });
    await tx.insert(auditoria).values({
      id: randomUUID(),
      usuarioId: superadminUsuarioId,
      actorTipo: "persona",
      accion: "conectar_clave_ia",
      entidad: "clave_ia",
      entidadId: id,
      detalle: `${entrada.proveedor} · ${entrada.alias.trim()} · ${dueno ? "personal" : "empresa"}`,
    });
  });
  return id;
}

// Apagar o encender. Una clave personal solo la toca su dueño; la de la
// empresa, cualquier superadmin.
export async function cambiarEstadoClave(superadminUsuarioId: string, claveId: string, activa: boolean): Promise<void> {
  const [fila] = await dbSuperadmin.select({ usuarioId: clavesIa.usuarioId, alias: clavesIa.alias }).from(clavesIa).where(eq(clavesIa.id, claveId));
  if (!fila) throw new ErrorClaveIa("Esa clave ya no existe.");
  if (fila.usuarioId && fila.usuarioId !== superadminUsuarioId) throw new ErrorClaveIa("Solo su dueño puede apagar o encender una clave personal.");
  await dbSuperadmin.transaction(async (tx) => {
    await tx.update(clavesIa).set({ activa }).where(eq(clavesIa.id, claveId));
    await tx.insert(auditoria).values({
      id: randomUUID(),
      usuarioId: superadminUsuarioId,
      actorTipo: "persona",
      accion: activa ? "encender_clave_ia" : "apagar_clave_ia",
      entidad: "clave_ia",
      entidadId: claveId,
      detalle: fila.alias,
    });
  });
}
