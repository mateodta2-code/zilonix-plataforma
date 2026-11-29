import { formatearMonedaIso } from "@/lib/ml/sitios";

// Notificación de venta nueva en el celular (28-nov) — piezas puras.

export type MarketplaceVenta = "ml" | "falabella";

export const NOMBRE_MARKETPLACE: Record<MarketplaceVenta, string> = { ml: "Mercado Libre", falabella: "Falabella" };

// Solo se avisan ventas de las últimas horas: «Traer ventas de este mes» y
// la primera importación insertan ventas viejas y no deben llenar el
// celular de avisos.
export const HORAS_VENTA_RECIENTE = 3;

export function esVentaReciente(fecha: Date, ahora: Date): boolean {
  const diferencia = ahora.getTime() - fecha.getTime();
  return diferencia >= -5 * 60 * 1000 && diferencia <= HORAS_VENTA_RECIENTE * 60 * 60 * 1000;
}

export type AvisoVenta = { titulo: string; cuerpo: string; url: string; tag: string };

// Lo que muestra el celular. Nada del comprador: marketplace, tienda y monto.
export function armarAvisoVenta(datos: { marketplace: MarketplaceVenta; tienda: string | null; pedido: string; total: string | null; moneda: string | null }): AvisoVenta {
  const monto = datos.total !== null && Number.isFinite(Number(datos.total)) ? formatearMonedaIso(Number(datos.total), datos.moneda) : null;
  return {
    titulo: `Nueva venta en ${NOMBRE_MARKETPLACE[datos.marketplace]}`,
    cuerpo: [datos.tienda, monto].filter(Boolean).join(" · ") || "Entró una venta nueva",
    url: "/panel/pedidos",
    // Mismo tag = el celular no duplica el aviso de la misma venta.
    tag: `venta-${datos.marketplace}-${datos.pedido}`.slice(0, 120),
  };
}
