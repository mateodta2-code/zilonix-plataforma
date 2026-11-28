// Productos → Devoluciones (28-nov) — piezas puras, sin base ni Next.

// La bodega donde entran las devoluciones averiadas (se crea sola, sin
// sumar a lo publicado en ML). Finanzas → Inventario valorizado la
// muestra aparte, fuera del total de mercancía.
export const NOMBRE_BODEGA_AVERIADOS = "Averiados";

// Una devolución de ML que vale la pena avisar: su envío de vuelta va en
// camino o ya fue entregado (todavía no se ha registrado en la bodega).
export function devolucionPorLlegar(estado: string): boolean {
  return estado === "en_camino" || estado === "llego";
}

// Día de Bogotá (AAAA-MM-DD) de una fecha ISO de ML; hoy si no viene.
export function diaBogotaDe(iso: string | null, ahora: Date): string {
  const ms = iso ? Date.parse(iso) : NaN;
  const base = Number.isNaN(ms) ? ahora.getTime() : ms;
  return new Date(base - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export type LineaVentaGuardada = { linea: number; skuId: string | null; titulo: string; cantidad: number; imagenUrl?: string | null };

// Lo que se leyó del producto en ML al traer (28-nov, misma lectura que
// Posventa): foto, y nombre y cantidad para cuando la venta no está en
// Zilonix. skuId = el de la publicación de ML enlazada a un SKU, si hay.
export type ProductoDevolucionMl = { foto: string | null; titulo: string | null; cantidad: number | null; skuId: string | null };

// Solo fotos https: se pintan como <img> y la base exige lo mismo.
export function fotoSegura(url: string | null | undefined): string | null {
  return url && /^https:\/\//.test(url) && url.length <= 500 ? url : null;
}

// Las filas a crear por una devolución de ML: una por línea de la venta
// guardada. Si la venta no está en Zilonix, una sola fila con el nombre y
// la cantidad que dijo ML (o «por revisar» si ML tampoco los dio).
export function filasDeDevolucionMl(
  devolucion: { reclamoId: string; ordenId: string | null; fecha: string; estadoEnvio: string | null; cuentaMlId: string; productoMl?: ProductoDevolucionMl | null },
  lineasVenta: LineaVentaGuardada[]
): {
  reclamoIdMl: string;
  lineaPedido: number;
  pedidoIdExterno: string | null;
  fecha: string;
  estadoEnvioMl: string | null;
  cuentaMlId: string;
  skuId: string | null;
  producto: string;
  cantidad: number;
  imagenUrl: string | null;
}[] {
  const ml = devolucion.productoMl ?? null;
  const base = {
    reclamoIdMl: devolucion.reclamoId,
    pedidoIdExterno: devolucion.ordenId,
    fecha: devolucion.fecha,
    estadoEnvioMl: devolucion.estadoEnvio,
    cuentaMlId: devolucion.cuentaMlId,
  };
  if (lineasVenta.length === 0) {
    const titulo = ml?.titulo?.trim();
    return [
      {
        ...base,
        lineaPedido: 0,
        skuId: ml?.skuId ?? null,
        producto: titulo ? titulo.slice(0, 300) : devolucion.ordenId ? `Orden ${devolucion.ordenId} (la venta no está en Zilonix)` : `Reclamo ${devolucion.reclamoId}`,
        cantidad: ml?.cantidad && ml.cantidad > 0 ? Math.floor(ml.cantidad) : 1,
        imagenUrl: fotoSegura(ml?.foto),
      },
    ];
  }
  return lineasVenta.map((l) => ({
    ...base,
    lineaPedido: l.linea,
    skuId: l.skuId,
    producto: l.titulo.slice(0, 300),
    cantidad: Math.max(1, l.cantidad),
    // La de ML (la misma de Posventa) y, si no vino, la de la venta.
    imagenUrl: fotoSegura(ml?.foto) ?? fotoSegura(l.imagenUrl),
  }));
}

// 28-nov (pedido del usuario): si Mercado Libre ya dice que el envío de
// vuelta se ENTREGÓ, la devolución está en la bodega esperando que alguien
// la revise y la reciba: se muestra «Por revisar» en vez de «Por llegar».
// Es solo cómo se muestra: en la base sigue «por_llegar» hasta recibirla.
// El texto es el rótulo que guarda estado_envio_ml (rotuloEnvioDevolucion
// de «delivered» en lib/ml/devoluciones.ts).
export const ENVIO_ML_ENTREGADO = "Entregado";

export type EstadoVisibleDevolucion = "por_revisar" | "por_llegar" | "recibida" | "anulada";

export function estadoVisibleDevolucion(estado: "por_llegar" | "recibida" | "anulada", estadoEnvioMl: string | null): EstadoVisibleDevolucion {
  if (estado !== "por_llegar") return estado;
  return estadoEnvioMl === ENVIO_ML_ENTREGADO ? "por_revisar" : "por_llegar";
}

