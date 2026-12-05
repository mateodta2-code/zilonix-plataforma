import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentesEjecuciones, clavesIa, iaConsumo } from "@/db/schema";
import { ErrorClaveIa, resolverClave } from "./claves";
import { enmascararSecretos } from "./filtroSecretos";
import { calcularCosto } from "./precios";
import { revisarPresupuesto } from "./presupuesto";
import { ErrorProveedorIA, obtenerProveedor, type HerramientaIA, type MensajeIA, type Proveedor, type ResultadoChat } from "./adaptadores";

// Única puerta para hablar con un agente de IA. Hace, en orden: resolver la
// clave (empresa o personal), revisar el tope de gasto (solo claves de la
// empresa), llamar al proveedor, calcular el costo, registrar el consumo y
// enmascarar cualquier secreto de la respuesta.
export type AgenteLlamable = {
  id: string;
  nombre: string;
  proveedor: Proveedor;
  modelo: string;
  origenClave: string;
  claveIaId: string | null;
};

export type ResultadoLlamada = ResultadoChat & { costoUsd: number; sinPrecio: boolean };

async function marcarAgenteEnError(agenteId: string, motivo: string, sesionId?: string | null) {
  await dbSuperadmin.insert(agentesEjecuciones).values({
    id: randomUUID(),
    agenteId,
    estado: "error",
    descripcion: "No pudo usar su clave de IA",
    sesionId: sesionId ?? null,
    finTs: new Date(),
    error: motivo.slice(0, 500),
  });
}

export async function llamarAgente(args: {
  agente: AgenteLlamable;
  sistema: string;
  mensajes: MensajeIA[];
  herramientas?: HerramientaIA[];
  contexto: "consejo" | "prueba" | "herramienta";
  sesionId?: string | null;
  maxTokens?: number;
}): Promise<ResultadoLlamada> {
  const { agente } = args;
  let clave;
  try {
    clave = await resolverClave(agente);
  } catch (e) {
    // Una clave personal rota NO cae a la de la empresa: el agente queda en error.
    if (e instanceof ErrorClaveIa) await marcarAgenteEnError(agente.id, e.message, args.sesionId).catch(() => undefined);
    throw e;
  }
  if (clave.origen === "empresa") await revisarPresupuesto();

  let resultado: ResultadoChat;
  try {
    resultado = await obtenerProveedor(agente.proveedor).chat({
      apiKey: clave.apiKey,
      modelo: agente.modelo,
      sistema: args.sistema,
      mensajes: args.mensajes,
      herramientas: args.herramientas,
      maxTokens: args.maxTokens,
    });
  } catch (e) {
    const mensaje = enmascararSecretos((e instanceof Error ? e.message : String(e)).split(clave.apiKey).join("[clave oculta]"));
    if (clave.origen === "personal" && e instanceof ErrorProveedorIA && (e.estado === 401 || e.estado === 403)) {
      await marcarAgenteEnError(agente.id, `La clave personal fue rechazada: ${mensaje}`, args.sesionId).catch(() => undefined);
    }
    throw new ErrorProveedorIA(mensaje, e instanceof ErrorProveedorIA ? e.estado : undefined);
  }

  const { costoUsd, sinPrecio } = await calcularCosto(agente.proveedor, agente.modelo, resultado.uso);
  await dbSuperadmin.insert(iaConsumo).values({
    id: randomUUID(),
    agenteId: agente.id,
    claveIaId: clave.claveIaId,
    origen: clave.origen,
    proveedor: agente.proveedor,
    modelo: agente.modelo,
    contexto: args.contexto,
    sesionId: args.sesionId ?? null,
    tokensEntrada: resultado.uso.entrada,
    tokensSalida: resultado.uso.salida,
    costoUsd: costoUsd.toFixed(6),
  });
  if (clave.claveIaId) await dbSuperadmin.update(clavesIa).set({ ultimoUso: new Date() }).where(eq(clavesIa.id, clave.claveIaId));

  return { ...resultado, texto: enmascararSecretos(resultado.texto), costoUsd, sinPrecio };
}
