import { conConcurrenciaLimitada } from "@/lib/concurrencia";
import { obtenerAccessTokenVigente } from "@/lib/ml/cuentas";
import { cargarDevolucionesEmpresa, CONCURRENCIA_LECTURAS, leerProductoVentaMl, rotuloEnvioDevolucion } from "@/lib/ml/devoluciones";
import { guardarDevolucionesMl } from "@/lib/inventario/devoluciones";
import { devolucionPorLlegar, diaBogotaDe } from "@/lib/inventario/devoluciones-reglas";

// Productos → Devoluciones (28-nov): «infórmanos que está por llegar».
// Trae de Mercado Libre las devoluciones con envío de vuelta en camino o
// entregado, con la MISMA lectura de Posventa → Devoluciones (solo GET
// documentados de post-purchase, con sus topes), y las guarda «por
// llegar». Ventana: 60 días.
const DIAS_VENTANA = 60;

export type ResultadoTraerDevoluciones = {
  nuevas: number;
  actualizadas: number;
  sinVenta: number;
  cuentasSinRevisar: string[];
  truncado: boolean;
};

export async function traerDevolucionesMl(empresaId: string, usuarioId: string, ahora = new Date()): Promise<ResultadoTraerDevoluciones> {
  const carga = await cargarDevolucionesEmpresa(empresaId, { cuentaId: null, desdeMs: ahora.getTime() - DIAS_VENTANA * 24 * 60 * 60 * 1000 });
  const filas = carga.filas.filter((f) => devolucionPorLlegar(f.estado));
  // 28-nov: foto, nombre y cantidad del producto con la MISMA lectura de
  // Posventa (leerProductoVentaMl: GET /orders/{id} y /items/{id}); un
  // token por cuenta y concurrencia acotada. Si una lectura falla, la
  // devolución igual se guarda, sin foto.
  const tokens = new Map<string, Promise<string | null>>();
  const tokenDe = (cuentaMlId: string) => {
    if (!tokens.has(cuentaMlId)) tokens.set(cuentaMlId, obtenerAccessTokenVigente(empresaId, cuentaMlId).catch(() => null));
    return tokens.get(cuentaMlId) as Promise<string | null>;
  };
  const porLlegar = await conConcurrenciaLimitada(filas, CONCURRENCIA_LECTURAS, async (f) => {
    const token = await tokenDe(f.cuentaMlId);
    const producto = token ? await leerProductoVentaMl(f.reclamo, token).catch(() => null) : null;
    return {
      reclamoId: f.reclamo.id,
      // El recurso del reclamo es la orden de ML.
      ordenId: f.reclamo.recurso === "order" ? f.reclamo.recursoId : null,
      fecha: diaBogotaDe(f.reclamo.fecha, ahora),
      estadoEnvio: rotuloEnvioDevolucion(f.devolucion?.envios[0]?.estado ?? null),
      cuentaMlId: f.cuentaMlId,
      itemIdMl: producto?.itemId ?? null,
      productoMl: producto ? { foto: producto.foto, titulo: producto.titulo, cantidad: producto.cantidad } : null,
    };
  });
  const guardado = await guardarDevolucionesMl(empresaId, usuarioId, porLlegar);
  return {
    ...guardado,
    cuentasSinRevisar: carga.cuentasSinRevisar.map((c) => c.nickname),
    truncado: carga.truncado || carga.sinLeerDetalle > 0,
  };
}
