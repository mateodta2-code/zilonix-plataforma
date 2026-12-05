import { and, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasFalabella, pedidosFalabella, pedidosFalabellaEventos } from "@/db/schema";
import { llamarFalabella } from "@/lib/falabella/cliente";
import { consultarImagenesProductos } from "@/lib/falabella/producto";
import { obtenerCredenciales } from "@/lib/falabella/cuentas";
import { parsearFechaFalabella } from "@/lib/falabella/fechas";
import { parsearMontoFalabella } from "@/lib/falabella/montos";
import { conConcurrenciaLimitada } from "@/lib/concurrencia";
import { procesarConvenioFalabella } from "@/lib/convenios/auto-despacho-falabella";

// GetOrders v2.0 / GetOrderItems v1.0 — confirmado contra
// developers.falabella.com/docs/orders/getordersv2 y
// .../docs/orders/getorderitems (15/11).
//
// Parámetros de GetOrders: `CreatedAfter`, `Limit` y `Offset` ya se
// confirmaron con una cuenta real en staging (15/11, issue #422) —
// GetOrders v2 y GetOrderItems respondieron bien con estos nombres.
// `CreatedBefore` sigue sin usarse ni confirmarse.
//
// Los montos llegan como texto con coma de miles ("78,000.00"): se
// normalizan con parsearMontoFalabella antes de guardar (issue #422).
type OrdenFalabella = {
  OrderId: string;
  // El número que ve el comprador y el que usa el Reporte de transacciones.
  OrderNumber?: string | number;
  CreatedAt: string;
  Price: string | number;
  GrandTotal?: string | number;
  Statuses?: { Status: string | string[] };
  // Dirección de envío (GetOrders v2). Se lee con cuidado: el único
  // ejemplo de la doc es de Chile. Solo se usan City y Region.
  AddressShipping?: unknown;
};

// Texto corto de un campo de AddressShipping (recortado a 80: va a la base
// y al mapa de Inicio).
function textoLugar(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const texto = valor.trim().slice(0, 80);
  return texto === "" ? null : texto;
}

// Inicio «En vivo», mapa: ciudad y departamento de destino, nada más.
export function destinoFalabella(direccion: unknown): { envioCiudad: string | null; envioDepartamento: string | null } {
  const d = direccion && typeof direccion === "object" ? (direccion as Record<string, unknown>) : {};
  return { envioCiudad: textoLugar(d.City), envioDepartamento: textoLugar(d.Region) };
}

type ItemOrdenFalabella = {
  OrderItemId: string;
  Sku: string;
  Name: string;
  ItemPrice: string | number;
  PaidPrice: string | number;
  Status: string;
  Currency: string;
  // MainImage de GetProducts (por SellerSku); se guarda dentro del item, sin migración.
  ImagenUrl?: string;
};

function estadoDeOrden(orden: OrdenFalabella): string {
  const statuses = orden.Statuses?.Status;
  if (!statuses) return "desconocido";
  return Array.isArray(statuses) ? statuses[0] : statuses;
}

// Constelación de En vivo (1-dic-2026): qué evento anotar al sincronizar una
// orden. previo = estado guardado (undefined si la orden es nueva). Una
// orden nueva solo deja evento si ya llegó más allá de pendiente; una
// existente, si su estado cambió. «desconocido» (sin Statuses) nunca.
export function eventoDeCambio(previo: string | null | undefined, actual: string): { estado: string; estadoAnterior: string | null } | null {
  if (actual === "desconocido") return null;
  if (previo === undefined) return actual === "pending" ? null : { estado: actual, estadoAnterior: null };
  if (previo === actual) return null;
  return { estado: actual, estadoAnterior: previo };
}

// Error al guardar un pedido puntual: lleva el OrderId para el log (nunca
// datos del comprador).
export class PedidoFalabellaError extends Error {
  constructor(
    public readonly orderId: string,
    causa: unknown
  ) {
    super(`No se pudo guardar el pedido de Falabella ${orderId}: ${causa instanceof Error ? causa.message : String(causa)}`, { cause: causa });
    this.name = "PedidoFalabellaError";
  }
}

type Credenciales = { userId: string; apiKey: string; sellerId: string };

// Revisión del PR #415: antes se traía UNA sola página de 1000. Ahora se
// pagina con Offset hasta que una página vuelve incompleta (o se llega a
// TotalCount si Falabella lo manda). Tope duro de páginas para que un
// error de paginación nunca se vuelva un bucle infinito contra la API.
const TAMANO_PAGINA = 100;
const MAX_PAGINAS = 100;

// Tope = MAX_PAGINAS × TAMANO_PAGINA = 10.000 órdenes por sincronización.
export const TOPE_ORDENES = MAX_PAGINAS * TAMANO_PAGINA;

async function obtenerOrdenes(credenciales: Credenciales, desde: Date): Promise<{ ordenes: OrdenFalabella[]; truncado: boolean }> {
  const todas: OrdenFalabella[] = [];
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const cuerpo = await llamarFalabella<{ TotalCount?: string | number; Orders?: { Order: OrdenFalabella | OrdenFalabella[] } }>({
      ...credenciales,
      action: "GetOrders",
      version: "2.0",
      parametros: {
        CreatedAfter: desde.toISOString(),
        Limit: String(TAMANO_PAGINA),
        Offset: String(pagina * TAMANO_PAGINA),
      },
    });
    const orden = cuerpo?.Orders?.Order;
    const lote = !orden ? [] : Array.isArray(orden) ? orden : [orden];
    todas.push(...lote);
    const total = Number(cuerpo?.TotalCount);
    if (lote.length < TAMANO_PAGINA) return { ordenes: todas, truncado: false };
    if (Number.isFinite(total) && total > 0 && todas.length >= total) return { ordenes: todas, truncado: false };
  }
  // Revisión del PR #415: si se llegó al tope y la última página vino
  // llena, puede haber más órdenes — se avisa en pantalla, nunca se corta
  // en silencio.
  return { ordenes: todas, truncado: true };
}

async function obtenerItemsOrden(credenciales: Credenciales, orderId: string): Promise<ItemOrdenFalabella[]> {
  const cuerpo = await llamarFalabella<{ OrderItems?: { OrderItem: ItemOrdenFalabella | ItemOrdenFalabella[] } }>({
    ...credenciales,
    action: "GetOrderItems",
    version: "1.0",
    parametros: { OrderId: orderId },
  });
  const item = cuerpo?.OrderItems?.OrderItem;
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

// GetOrderItems es una llamada por orden: se hacen de a pocas en
// paralelo (no 1000 en fila, ni 1000 a la vez contra Falabella).
const CONCURRENCIA_ITEMS = 5;

async function itemsDeTodas(credenciales: Credenciales, ordenes: OrdenFalabella[]): Promise<Map<string, ItemOrdenFalabella[]>> {
  const items = await conConcurrenciaLimitada(ordenes, CONCURRENCIA_ITEMS, (orden) => obtenerItemsOrden(credenciales, orden.OrderId));
  return new Map(ordenes.map((orden, i) => [orden.OrderId, items[i]]));
}

// Importa los pedidos de una cuenta desde una fecha dada — mismo criterio
// idempotente que la importación de Mercado Libre: se puede volver a
// correr para el mismo rango sin duplicar nada (ON CONFLICT por
// (empresa_id, pedido_id_externo)).
//
// Revisión del PR #415 (bloqueante 2): antes las llamadas a Falabella
// (un GetOrderItems por orden) se hacían DENTRO de dbComoEmpresa, así que
// un Falabella lento dejaba la transacción y la conexión del pool
// abiertas. Ahora todo lo de red va primero, por fuera; la transacción
// solo hace los upsert.
export async function importarPedidos(
  empresaId: string,
  cuentaFalabellaId: string,
  desde: Date
): Promise<{ importados: number; truncado: boolean }> {
  const credenciales = await obtenerCredenciales(empresaId, cuentaFalabellaId);
  const { ordenes, truncado } = await obtenerOrdenes(credenciales, desde);
  const itemsPorOrden = await itemsDeTodas(credenciales, ordenes);

  // Issue #805: GetOrderItems no trae foto. Una sola consulta GetProducts por
  // lote de SKU. Es un extra: si falla, los pedidos se importan igual (sin
  // foto, y la próxima sincronización lo reintenta). El log no lleva datos.
  let imagenes = new Map<string, string>();
  try {
    const skusLote = [...itemsPorOrden.values()].flat().map((i) => i.Sku).filter((s): s is string => typeof s === "string" && s !== "");
    imagenes = await consultarImagenesProductos(credenciales, skusLote);
  } catch (error) {
    console.warn("[falabella] no se pudieron leer las fotos de los productos:", error instanceof Error ? error.name : "error");
  }

  // Issue #422: los montos se normalizan ANTES de abrir la transacción —
  // un formato no reconocido corta acá, con campo y OrderId, sin haber
  // tocado la base.
  const filas = ordenes.map((orden) => {
    const orderId = orden.OrderId;
    const items = (itemsPorOrden.get(orderId) ?? []).map((item) => ({
      ...item,
      ...(typeof item.Sku === "string" && imagenes.has(item.Sku.trim()) ? { ImagenUrl: imagenes.get(item.Sku.trim()) } : {}),
      ItemPrice: parsearMontoFalabella(item.ItemPrice, { campo: "ItemPrice", orderId }),
      PaidPrice: parsearMontoFalabella(item.PaidPrice, { campo: "PaidPrice", orderId }),
    }));
    const campoTotal = orden.GrandTotal != null ? "GrandTotal" : "Price";
    const numeroOrden = orden.OrderNumber != null && String(orden.OrderNumber).trim() !== "" ? String(orden.OrderNumber).trim() : null;
    return {
      orderId,
      numeroOrden,
      fecha: parsearFechaFalabella(orden.CreatedAt),
      total: parsearMontoFalabella(orden.GrandTotal ?? orden.Price, { campo: campoTotal, orderId }),
      moneda: items[0]?.Currency ?? "COP",
      estado: estadoDeOrden(orden),
      items,
      ...destinoFalabella(orden.AddressShipping),
    };
  });

  // Las órdenes que no existían (para la notificación de venta nueva).
  const nuevas: { orderId: string; numeroOrden: string | null; fecha: Date; total: string; moneda: string }[] = [];
  // Refs #855: las órdenes guardadas (id interno, estado, fecha) para el convenio de bodega.
  const guardadas: { id: string; estado: string; fecha: Date }[] = [];
  await dbComoEmpresa(empresaId, async (tx) => {
    // Revisión de Pablo (#805): el upsert reemplaza `items` completo; si
    // GetProducts falló o no trajo el SKU, la ImagenUrl ya guardada se
    // perdía. Se lee lo existente (misma transacción RLS) y se conserva.
    const previas = filas.length === 0
      ? []
      : await tx
          .select({ id: pedidosFalabella.pedidoIdExterno, items: pedidosFalabella.items, estado: pedidosFalabella.estado })
          .from(pedidosFalabella)
          .where(and(eq(pedidosFalabella.empresaId, empresaId), inArray(pedidosFalabella.pedidoIdExterno, filas.map((f) => f.orderId))));
    const imagenPrevia = new Map<string, Map<string, string>>();
    // Constelación (1-dic-2026): estado guardado antes de esta sincronización.
    const estadoPrevio = new Map(previas.map((p) => [p.id, p.estado]));
    const eventos: (typeof pedidosFalabellaEventos.$inferInsert)[] = [];
    for (const previa of previas) {
      const porSku = new Map<string, string>();
      if (Array.isArray(previa.items)) {
        for (const it of previa.items as { Sku?: unknown; ImagenUrl?: unknown }[]) {
          if (typeof it?.Sku === "string" && typeof it.ImagenUrl === "string" && it.ImagenUrl !== "") porSku.set(it.Sku.trim(), it.ImagenUrl);
        }
      }
      imagenPrevia.set(previa.id, porSku);
    }
    for (const fila of filas) {
      const previas = imagenPrevia.get(fila.orderId);
      if (!previas || previas.size === 0) continue;
      fila.items = fila.items.map((item) => {
        const sku = typeof item.Sku === "string" ? item.Sku.trim() : "";
        return !item.ImagenUrl && previas.has(sku) ? { ...item, ImagenUrl: previas.get(sku) } : item;
      });
    }
    for (const { orderId, numeroOrden, fecha, total, moneda, estado, items, envioCiudad, envioDepartamento } of filas) {
      try {
        const [fila] = await tx
          .insert(pedidosFalabella)
          .values({
            empresaId,
            cuentaFalabellaId,
            pedidoIdExterno: orderId,
            numeroOrden,
            fecha,
            total,
            moneda,
            estado,
            items,
            envioCiudad,
            envioDepartamento,
          })
          .onConflictDoUpdate({
            target: [pedidosFalabella.empresaId, pedidosFalabella.pedidoIdExterno],
            // Issue #422: incluye numeroOrden para que re-sincronizar llene
            // las órdenes importadas antes de existir la columna. Con
            // coalesce (revisión de Pablo en #482): si una sync posterior
            // no trae OrderNumber, se conserva el que ya estaba.
            // costo_manual y flete_manual NUNCA van acá: los escribe solo
            // la persona desde Finanzas y resincronizar no puede borrarlos.
            set: {
              estado,
              total,
              items,
              numeroOrden: sql`coalesce(excluded.numero_orden, ${pedidosFalabella.numeroOrden})`,
              // Mapa de Inicio: nunca se borra un destino que ya estaba.
              envioCiudad: sql`coalesce(excluded.envio_ciudad, ${pedidosFalabella.envioCiudad})`,
              envioDepartamento: sql`coalesce(excluded.envio_departamento, ${pedidosFalabella.envioDepartamento})`,
            },
          })
          // xmax = 0 solo en la fila recién insertada.
          .returning({ nueva: sql<boolean>`(xmax = 0)`, id: pedidosFalabella.id });
        if (fila?.nueva === true) nuevas.push({ orderId, numeroOrden, fecha, total, moneda });
        if (fila) guardadas.push({ id: fila.id, estado, fecha });
        const evento = eventoDeCambio(estadoPrevio.has(orderId) ? (estadoPrevio.get(orderId) ?? null) : undefined, estado);
        if (fila && evento) eventos.push({ empresaId, pedidoFalabellaId: fila.id, ...evento });
      } catch (error) {
        // Issue #422: sin el OrderId, el log solo decía "invalid input
        // syntax" y no había cómo saber qué pedido revisar.
        throw new PedidoFalabellaError(orderId, error);
      }
    }
    if (eventos.length > 0) await tx.insert(pedidosFalabellaEventos).values(eventos);
  });
  // Refs #855 — convenio de bodega: la orden entra (y aparta stock en la dueña)
  // o, si se canceló, libera lo apartado. Fuera de la transacción y sin llamar
  // a Falabella (solo lee lo ya guardado); un fallo nunca tumba la importación.
  try {
    await procesarConvenioFalabella(empresaId, guardadas);
  } catch (error) {
    console.error("[convenios] no se pudo procesar el convenio de las órdenes de Falabella:", error instanceof Error ? error.message : "error desconocido");
  }
  // Fuera de la transacción: notificar nunca puede tumbar la importación.
  // Import diferido: solo carga el módulo de push (y su conexión) si hay
  // una venta nueva que avisar.
  const { notificarVentaNueva } = nuevas.length > 0 ? await import("@/lib/notificaciones/push") : { notificarVentaNueva: null };
  for (const n of nuevas) {
    if (!notificarVentaNueva) break;
    await notificarVentaNueva({ empresaId, marketplace: "falabella", cuentaId: cuentaFalabellaId, pedido: n.numeroOrden ?? n.orderId, total: n.total, moneda: n.moneda, fecha: n.fecha });
  }
  return { importados: ordenes.length, truncado };
}

export async function listarPedidos(empresaId: string, cuentaFalabellaId?: string) {
  return dbComoEmpresa(empresaId, (tx) =>
    tx
      .select()
      .from(pedidosFalabella)
      .where(cuentaFalabellaId ? eq(pedidosFalabella.cuentaFalabellaId, cuentaFalabellaId) : undefined)
      .orderBy(pedidosFalabella.fecha)
  );
}

// Issue #422 — lo que pinta /panel/pedidos: los pedidos de un rango
// [desde, hastaExclusivo) (el mismo filtro de mes del detalle de Mercado
// Libre), el más nuevo primero, con el nickname de su cuenta. Lee con
// dbComoEmpresa: RLS deja ver solo los pedidos y cuentas de ESTA empresa.
// Tope de filas para que un rango enorme no cargue miles de JSONB de una
// vez; si se llega, la pantalla lo avisa (nunca corta en silencio).
export const TOPE_PEDIDOS_PANTALLA = 500;

export async function listarPedidosParaPantalla(
  empresaId: string,
  rango: { desde: Date; hastaExclusivo: Date }
): Promise<{
  pedidos: {
    id: string;
    pedidoIdExterno: string;
    fecha: Date;
    total: string;
    moneda: string;
    estado: string;
    items: unknown;
    cuenta: string;
  }[];
  truncado: boolean;
}> {
  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({
        id: pedidosFalabella.id,
        pedidoIdExterno: pedidosFalabella.pedidoIdExterno,
        fecha: pedidosFalabella.fecha,
        total: pedidosFalabella.total,
        moneda: pedidosFalabella.moneda,
        estado: pedidosFalabella.estado,
        items: pedidosFalabella.items,
        cuenta: cuentasFalabella.nickname,
      })
      .from(pedidosFalabella)
      .innerJoin(cuentasFalabella, eq(cuentasFalabella.id, pedidosFalabella.cuentaFalabellaId))
      .where(and(gte(pedidosFalabella.fecha, rango.desde), lt(pedidosFalabella.fecha, rango.hastaExclusivo)))
      .orderBy(desc(pedidosFalabella.fecha), desc(pedidosFalabella.pedidoIdExterno))
      .limit(TOPE_PEDIDOS_PANTALLA + 1)
  );
  return { pedidos: filas.slice(0, TOPE_PEDIDOS_PANTALLA), truncado: filas.length > TOPE_PEDIDOS_PANTALLA };
}

// Revisión del PR #415: la pantalla solo necesita cuántos pedidos tiene
// cada cuenta — antes cargaba todas las filas con su JSONB `items`.
export async function contarPedidosPorCuenta(empresaId: string): Promise<Map<string, number>> {
  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ cuentaId: pedidosFalabella.cuentaFalabellaId, cantidad: count() })
      .from(pedidosFalabella)
      .groupBy(pedidosFalabella.cuentaFalabellaId)
  );
  return new Map(filas.map((f) => [f.cuentaId, Number(f.cantidad)]));
}
