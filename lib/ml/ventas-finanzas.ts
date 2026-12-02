// Issue #130 (Z-FIN-08) — trae de Mercado Libre lo que necesita la
// foto financiera de una venta y la guarda (lib/finanzas/guardar-venta.ts).
//
// Toda llamada pasa por pedirLecturaMl (lib/ml/cliente.ts): nada de
// fetch suelto acá. Un 429 se reintenta con espera creciente (respeta
// Retry-After); si se agota, se corta la cuenta y la próxima corrida
// la retoma desde el mismo `desde` (el guardado es idempotente).
// Los logs nunca llevan tokens ni datos del comprador.
//
// Fuera de este PR (anotado en #130): la cola genérica de trabajos
// (#49) con su ruta/cron y el botón "sincronizar ahora" (#131). Acá
// queda la función por cuenta que esa cola va a llamar, con el rango
// como parámetro para el relleno histórico.

import { dbComoEmpresa } from "@/db/empresa-context";
import { registrarAuditoria } from "@/lib/auditoria";
import { guardarVentaFinanzas, type ResultadoGuardarVenta } from "@/lib/finanzas/guardar-venta";
import { rellenarImagenesPedidos } from "@/lib/trabajos/rellenarImagenesPedidos";
import { sincronizarInventarioPedido } from "@/lib/inventario/pedidos-ml";
import { despacharAutomaticoAConvenio, liberarConvenioDePedidoCancelado } from "@/lib/convenios/auto-despacho";
import {
  imagenDesdeItemMl,
  publicacionesDesdeItemsMl,
  ventaDesdeMl,
  type CostosEnvioMl,
  type EnvioMl,
  type OrdenMl,
  type PublicacionVentaMl,
} from "@/lib/finanzas/venta-ml";
import { LimiteMercadoLibreError, MlNoDisponibleError, MlSinPermisoAppError, PATRON_ID_PRODUCTO_O_ITEM, pedirLecturaMl, type RespuestaLecturaMl } from "@/lib/ml/cliente";
import { obtenerAccessTokenVigente } from "@/lib/ml/cuentas";
import { sincronizarDespacho } from "@/lib/ml/despachos";
import { sincronizarLiberacion, type ResultadoLiberacion } from "@/lib/ml/liberacion";
import { registrarEventoPedido } from "@/lib/ml/pedidos";
import { msDeReintento429 } from "@/lib/ml/reintento-429";

const TAMANO_PAGINA = 50;
const TAMANO_LOTE_ITEMS = 20;
const REINTENTOS_429 = 4;
const ESPERA_BASE_429_MS = 1_000;
const PATRON_ID_NUMERICO = /^\d+$/;

export type Esperar = (ms: number) => Promise<void>;
const esperarDeVerdad: Esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function leerConReintento<T>(
  ruta: string,
  token: string,
  query: string | undefined,
  esperar: Esperar
): Promise<RespuestaLecturaMl<T>> {
  for (let intento = 0; ; intento++) {
    try {
      return await pedirLecturaMl<T>(ruta, token, query ? { query } : undefined);
    } catch (error) {
      if (!(error instanceof LimiteMercadoLibreError) || intento >= REINTENTOS_429) throw error;
      await esperar(msDeReintento429(ESPERA_BASE_429_MS * 2 ** intento, error.retryAfterMs ?? null));
    }
  }
}

async function leerPublicaciones(token: string, itemIds: string[], esperar: Esperar): Promise<Map<string, PublicacionVentaMl>> {
  const validos = [...new Set(itemIds.filter((id) => PATRON_ID_PRODUCTO_O_ITEM.test(id)))];
  const resultado = new Map<string, PublicacionVentaMl>();
  for (let i = 0; i < validos.length; i += TAMANO_LOTE_ITEMS) {
    const lote = validos.slice(i, i + TAMANO_LOTE_ITEMS);
    // `variations` viaja en el MISMO multiget (issue #128): el SKU de la
    // variación vendida sale de acá, sin una llamada más por ítem.
    //
    // Sin foto no es un error: la venta se guarda igual con imagen vacía
    // (y con el SKU de la orden; el de la publicación solo es respaldo).
    //
    // Bug real (staging, 28-nov, cuenta MTTIENDA): 69 de 331 ventas no se
    // guardaban. pedirLecturaMl no devuelve {ok:false} ante un 403 o un
    // 5xx: LANZA MlSinPermisoAppError / MlNoDisponibleError, y aquí solo
    // se miraba resp.ok, así que el 403 de /items tumbaba la venta entera
    // («Mercado Libre no le da permiso a esta aplicación para esta
    // consulta.», logs de Railway). Esos dos se toleran como «sin
    // publicación»; el 429 (corta la cuenta) y el 401 (conexión vencida,
    // falla todo lo demás) se siguen propagando.
    try {
      const base = `?ids=${lote.join(",")}&attributes=id,secure_thumbnail,thumbnail,attributes,variations`;
      // include_attributes=all: sin él, variations[] no trae el atributo
      // SELLER_SKU de cada variación. Si ML rechaza el lote con 400, se
      // repite sin ese parámetro (se pierde solo el SKU de la variación).
      let resp = await leerConReintento<unknown>("/items", token, `${base}&include_attributes=all`, esperar);
      if (!resp.ok && resp.status === 400) resp = await leerConReintento<unknown>("/items", token, base, esperar);
      if (resp.ok) for (const [id, datos] of publicacionesDesdeItemsMl(resp.data)) resultado.set(id, datos);
    } catch (error) {
      if (!(error instanceof MlSinPermisoAppError || error instanceof MlNoDisponibleError)) throw error;
      console.warn(`[ventas-finanzas] no se pudieron leer las publicaciones ${lote.join(",")}; la venta se guarda sin foto:`, error.message);
    }
  }
  // Reintento puntual (issue #805): solo las líneas que quedaron sin foto
  // (multiget con 403/5xx o fila con code !== 200) se piden una por una con
  // GET /items/{id}. Antes la venta quedaba con imagen vacía para siempre.
  // Un 429 se propaga igual que en el multiget.
  for (const id of validos) {
    if (resultado.get(id)?.imagenUrl) continue;
    try {
      const resp = await leerConReintento<unknown>(`/items/${id}`, token, "?attributes=id,secure_thumbnail,thumbnail", esperar);
      const imagen = resp.ok ? imagenDesdeItemMl(resp.data) : null;
      if (imagen) resultado.set(id, { ...resultado.get(id), imagenUrl: imagen, sellerSku: resultado.get(id)?.sellerSku ?? null });
    } catch (error) {
      if (!(error instanceof MlSinPermisoAppError || error instanceof MlNoDisponibleError)) throw error;
      console.warn(`[ventas-finanzas] la publicación ${id} sigue sin foto tras el reintento:`, error.message);
    }
  }
  return resultado;
}

// El listado /orders/search NO trae la orden completa: marketplace_fee
// llega vacío o en 0 (#123, #131). La comisión real está en el detalle
// GET /orders/{id}. Si el detalle falla se sigue con la orden del
// listado (venta-ml.ts usa sale_fee × cantidad o deja la comisión en
// null): una venta no se cae por esto. Un 429 persistente sí se
// propaga, para cortar la cuenta y retomarla.
async function leerDetalleOrden(token: string, orden: OrdenMl, esperar: Esperar): Promise<OrdenMl> {
  const id = String(orden.id ?? "");
  if (!PATRON_ID_NUMERICO.test(id)) return orden;
  try {
    const resp = await leerConReintento<OrdenMl>(`/orders/${id}`, token, undefined, esperar);
    if (resp.ok) return resp.data;
    console.error(`[ventas-finanzas] el detalle de la orden ${id} respondió ${resp.status}; se usa la del listado.`);
  } catch (error) {
    if (error instanceof LimiteMercadoLibreError) throw error;
    console.error(`[ventas-finanzas] el detalle de la orden ${id} no se pudo leer; se usa la del listado:`, error instanceof Error ? error.message : "error desconocido");
  }
  return orden;
}

// Issue "pendientes no muestra venta nueva" — bug real confirmado en
// staging (cuenta STOREKINGSAS, empresa sharel: 48 de 250 pedidos sin
// fila en despachos_ml, repetido igual en varias corridas de
// sincronización en varios días — nunca se autocorregía solo, así que
// no era una demora de Mercado Libre en generar el envío). guardarOrdenMl
// SÍ resuelve bien el shipmentId (shipmentIdExterno, abajo) — lo prueban
// las ventas de esta misma cuenta con forma_entrega/envío correctos — el
// bug estaba en quien LLAMA a esta función (sincronizarVentasCuenta, más
// abajo): revisaba `orden.shipping?.id` de la orden del LISTADO
// (/orders/search), que esta función reasigna LOCALMENTE a la del
// DETALLE (leerDetalleOrden, GET /orders/{id}) sin que ese cambio se
// vea afuera — dos objetos distintos, solo uno confiable. Se expone el
// shipmentId YA resuelto para que el llamador nunca tenga que adivinar
// cuál de los dos usar.
export type ResultadoGuardarOrdenMl = ResultadoGuardarVenta & { shipmentIdExterno: string | null; liberacion: ResultadoLiberacion | "error" };

// Una orden del listado: primero su detalle (comisión real), después
// su envío, los costos del envío y las publicaciones. La usan
// sincronizarVentasCuenta y la importación inicial (lib/ml/importacion.ts).
export async function guardarOrdenMl(
  empresaId: string,
  cuentaMlId: string,
  token: string,
  orden: OrdenMl,
  esperar: Esperar = esperarDeVerdad
): Promise<ResultadoGuardarOrdenMl> {
  orden = await leerDetalleOrden(token, orden, esperar);
  const shipmentId = orden.shipping?.id != null ? String(orden.shipping.id) : null;
  let envio: EnvioMl | null = null;
  let costos: CostosEnvioMl | null = null;
  if (shipmentId && PATRON_ID_NUMERICO.test(shipmentId)) {
    const respEnvio = await leerConReintento<EnvioMl>(`/shipments/${shipmentId}`, token, undefined, esperar);
    envio = respEnvio.ok ? respEnvio.data : null;
    const respCostos = await leerConReintento<CostosEnvioMl>(`/shipments/${shipmentId}/costs`, token, undefined, esperar);
    costos = respCostos.ok ? respCostos.data : null;
  }
  const itemIds = (orden.order_items ?? []).map((i) => String(i.item?.id ?? ""));
  const publicaciones = itemIds.length ? await leerPublicaciones(token, itemIds, esperar) : new Map();
  const venta = ventaDesdeMl(orden, envio, costos, publicaciones);
  const guardada = await guardarVentaFinanzas(empresaId, cuentaMlId, venta);
  // 28-nov: aviso de venta nueva en el celular (solo si no existía y es de
  // las últimas horas; notificarVentaNueva nunca lanza).
  if (guardada.nueva) {
    // Import diferido: solo carga el módulo de push si hay que avisar.
    const { notificarVentaNueva } = await import("@/lib/notificaciones/push");
    await notificarVentaNueva({ empresaId, marketplace: "ml", cuentaId: cuentaMlId, pedido: venta.pedidoIdExterno, total: venta.total, moneda: venta.moneda, fecha: venta.fecha });
  }
  // Issue #280 — reserva / confirma / libera stock con lo recién
  // guardado (idempotente). Un fallo del inventario no tumba la venta:
  // la próxima sincronización de esta orden lo vuelve a intentar.
  try {
    await sincronizarInventarioPedido(empresaId, guardada.pedidoId);
  } catch (error) {
    console.error(`[inventario] el stock de la orden ${orden.id} no se pudo actualizar:`, error instanceof Error ? error.message : "error desconocido");
  }
  // Issue #849 — despacho automático al convenio. Best-effort: un fallo se
  // registra (sin datos del comprador) y nunca tumba la venta ni el 200 del
  // webhook; el siguiente aviso lo reintenta. Idempotente en base.
  try {
    await despacharAutomaticoAConvenio(empresaId, guardada.pedidoId);
    // Refs #855: una venta que se cae libera el stock apartado en la dueña.
    await liberarConvenioDePedidoCancelado(empresaId, guardada.pedidoId);
  } catch (error) {
    console.error(`[convenios] el despacho automático de la orden ${orden.id} no se pudo crear:`, error instanceof Error ? error.message : "error desconocido");
  }
  // Issue "fechas equivocadas en Despachados" — bug real: la
  // importación inicial (lib/ml/importacion.ts) SÍ registraba estos dos
  // eventos (pedido_eventos, con la fecha real de status_history), pero
  // esta sincronización periódica nunca lo hacía — una venta sincronizada
  // después de la importación inicial se quedaba sin la fecha real de
  // despacho/entrega, y listarTarjetasDespacho (lib/ml/despachos.ts) no
  // tenía de dónde sacarla. Mismo dato ya leído arriba (envio), ninguna
  // llamada nueva a Mercado Libre. onConflictDoNothing (registrarEventoPedido)
  // hace esto idempotente igual que la importación inicial. Un fallo acá
  // no tumba la venta ya guardada: la próxima sincronización lo reintenta.
  if (envio?.status_history?.date_shipped) {
    await registrarEventoPedido(empresaId, guardada.pedidoId, "despacho", new Date(envio.status_history.date_shipped)).catch((error) => {
      console.error(`[ventas-finanzas] no se pudo registrar el evento de despacho de la orden ${orden.id}:`, error instanceof Error ? error.message : "error desconocido");
    });
  }
  if (envio?.status_history?.date_delivered) {
    await registrarEventoPedido(empresaId, guardada.pedidoId, "entrega", new Date(envio.status_history.date_delivered)).catch((error) => {
      console.error(`[ventas-finanzas] no se pudo registrar el evento de entrega de la orden ${orden.id}:`, error instanceof Error ? error.message : "error desconocido");
    });
  }
  // Issue #422 (cuentas por cobrar) — fecha de liberación de la plata,
  // solo de los pagos que siguen sin liberar (lib/ml/liberacion.ts). Un
  // 429 persistente corta la cuenta como las demás llamadas; cualquier
  // otro fallo no tumba la venta ya guardada: la próxima sync reintenta.
  let liberacion: ResultadoLiberacion | "error" = "error";
  try {
    liberacion = await sincronizarLiberacion(empresaId, cuentaMlId, guardada.pedidoId, orden, (ruta) => leerConReintento(ruta, token, undefined, esperar));
  } catch (error) {
    if (error instanceof LimiteMercadoLibreError) throw error;
    console.error(`[ventas-finanzas] la liberación de la orden ${orden.id} no se pudo leer:`, error instanceof Error ? error.message : "error desconocido");
  }
  return { ...guardada, shipmentIdExterno: shipmentId, liberacion };
}

export type ResultadoSyncVentas = {
  leidas: number;
  guardadas: number;
  congeladas: number;
  fallidas: number;
  // true si un 429 persistente cortó la cuenta: retomar con el mismo rango.
  cortadaPorLimite: boolean;
  // true si se venció `limiteMs` (presupuesto del llamador) a mitad del lote.
  cortadaPorTiempo: boolean;
};

export type OpcionesSyncVentas = {
  // "siempre" (por defecto): una fila de auditoría por corrida (botón manual,
  // importación). "si_hay_cambios": el respaldo automático solo deja fila si
  // hubo una orden nueva, una fallida o un corte — si no, ~96 filas al día
  // por cuenta llenarían /panel/actividad.
  auditoria?: "siempre" | "si_hay_cambios";
  // Tope de tiempo (epoch ms). Antes de cada orden, si ya venció, corta.
  limiteMs?: number;
};

// Por cuenta: órdenes con fecha de ÚLTIMA ACTUALIZACIÓN en el rango (una
// orden nueva también se actualiza al crearse, y una con pago aprobado
// tarde vuelve a entrar). Un error de una venta no corta el lote; cada
// corrida deja una fila en auditoria con actor "sistema".
export async function sincronizarVentasCuenta(
  empresaId: string,
  cuentaMlId: string,
  cuentaIdExterna: string,
  rango: { desde: Date; hasta?: Date },
  esperar: Esperar = esperarDeVerdad,
  opciones: OpcionesSyncVentas = {}
): Promise<ResultadoSyncVentas> {
  if (!PATRON_ID_NUMERICO.test(cuentaIdExterna)) throw new Error("cuentaIdExterna inválido — no se llamó a la API.");
  const token = await obtenerAccessTokenVigente(empresaId, cuentaMlId);
  const resultado: ResultadoSyncVentas = { leidas: 0, guardadas: 0, congeladas: 0, fallidas: 0, cortadaPorLimite: false, cortadaPorTiempo: false };
  let nuevas = 0;

  // Una línea por cuenta con lo que pasó con la liberación (bug de
  // staging del 19-nov: por-cobrar en 0 sin ningún rastro en los logs).
  const liberaciones = new Map<string, number>();

  const filtroHasta = rango.hasta ?`&order.date_last_updated.to=${encodeURIComponent(rango.hasta.toISOString())}` : "";
  try {
    for (let offset = 0; ; offset += TAMANO_PAGINA) {
      const query = `?seller=${cuentaIdExterna}&order.date_last_updated.from=${encodeURIComponent(rango.desde.toISOString())}${filtroHasta}&sort=date_asc&limit=${TAMANO_PAGINA}&offset=${offset}`;
      const resp = await leerConReintento<{ results?: OrdenMl[] }>("/orders/search", token, query, esperar);
      if (!resp.ok) throw new Error(`Mercado Libre respondió ${resp.status} al buscar ventas.`);
      const pagina = resp.data.results ?? [];
      for (const orden of pagina) {
        if (opciones.limiteMs !== undefined && Date.now() >= opciones.limiteMs) {
          resultado.cortadaPorTiempo = true;
          break;
        }
        resultado.leidas += 1;
        try {
          const guardada = await guardarOrdenMl(empresaId, cuentaMlId, token, orden, esperar);
          resultado.guardadas += 1;
          if (guardada.nueva) nuevas += 1;
          if (guardada.recienCongelada) resultado.congeladas += 1;
          liberaciones.set(guardada.liberacion, (liberaciones.get(guardada.liberacion) ?? 0) + 1);
          // Issue "Despachados (15 días)" — bug real: antes de esto,
          // despachos_ml SOLO se llenaba en la importación inicial
          // (lib/ml/importacion.ts, una sola vez al conectar la
          // cuenta) — cualquier venta que llegara después, por esta
          // sincronización periódica, nunca tenía fila en despachos_ml
          // y por eso jamás aparecía ni en Pendientes ni en
          // Despachados, sin importar su status real. Mismo patrón
          // que ya usa la importación inicial en su propio call site
          // (sincronizarDespacho, que SÍ guarda cualquier status,
          // incluido shipped/delivered — nunca filtra por estado al
          // guardar, solo al listar).
          //
          // Issue "pendientes no muestra venta nueva" — bug real
          // confirmado en staging: acá se usaba `orden.shipping?.id`
          // (la orden del LISTADO, /orders/search), no el shipmentId
          // que guardarOrdenMl de verdad resolvió con el DETALLE de
          // la orden (ver el comentario completo junto a
          // ResultadoGuardarOrdenMl) — 48 de 250 pedidos de una cuenta
          // real se quedaban sin fila en despachos_ml por esto, de
          // forma repetida en cada sincronización, nunca algo que se
          // autocorrigiera solo. guardada.shipmentIdExterno es el
          // mismo que ya se usó para traer envío/costos — nunca hay
          // que volver a adivinar cuál orden mirar.
          if (guardada.shipmentIdExterno) {
            await sincronizarDespacho(empresaId, cuentaMlId, guardada.pedidoId, guardada.shipmentIdExterno).catch((error) => {
              console.error(`[ventas-finanzas] no se pudo sincronizar el despacho de la orden ${orden.id}:`, error instanceof Error ? error.message : "error desconocido");
            });
          }
        } catch (error) {
          if (error instanceof LimiteMercadoLibreError) throw error;
          resultado.fallidas += 1;
          console.error(`[ventas-finanzas] la orden ${orden.id} no se pudo guardar:`, error instanceof Error ? error.message : "error desconocido");
        }
      }
      if (resultado.cortadaPorTiempo || pagina.length < TAMANO_PAGINA) break;
    }
  } catch (error) {
    if (!(error instanceof LimiteMercadoLibreError)) throw error;
    resultado.cortadaPorLimite = true;
  }
  // Issue #805: la sincronización periódica completa las fotos que quedaron
  // vacías (sin tocar workflows). Best-effort: un fallo aquí nunca tumba la
  // sincronización de ventas, y si ya se cortó por límite 429 se deja para
  // la próxima corrida.
  if (!resultado.cortadaPorLimite) {
    try {
      await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar });
    } catch (error) {
      console.error(`[ventas-finanzas] no se pudieron rellenar las fotos de la cuenta ${cuentaMlId}:`, error instanceof Error ? error.message : "error desconocido");
    }
  }
  if (liberaciones.size > 0) {
    const resumen = [...liberaciones].map(([estado, n]) => `${estado} ${n}`).join(", ");
    console.info(`[liberacion] cuenta ${cuentaMlId}: ${resumen}.`);
  }

  const sinCambios = nuevas === 0 && resultado.fallidas === 0 && !resultado.cortadaPorLimite && !resultado.cortadaPorTiempo;
  if (opciones.auditoria === "si_hay_cambios" && sinCambios) return resultado;
  await dbComoEmpresa(empresaId, (tx) =>
    registrarAuditoria(tx, {
      empresaId,
      usuarioId: null,
      actorTipo: "sistema",
      accion: "sincronizar_ventas",
      entidad: "pedidos_finanzas",
      entidadId: cuentaMlId,
      detalle:
        `Ventas leídas ${resultado.leidas}, guardadas ${resultado.guardadas}, congeladas ${resultado.congeladas}, con error ${resultado.fallidas}` +
        (resultado.cortadaPorLimite ? "; cortada por el límite de Mercado Libre, se retoma en la próxima corrida." : resultado.cortadaPorTiempo ? "; cortada por tiempo, se retoma en la próxima corrida." : "."),
    })
  );
  return resultado;
}
