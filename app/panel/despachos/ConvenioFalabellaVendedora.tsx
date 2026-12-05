import { Tarjeta } from "@/components/marco/Tarjeta";
import { Chip } from "@/components/marco/Chip";
import { formatoFechaColombia } from "./PiezasTarjetaDespacho";
import styles from "./page.module.css";

// Despachos de la VENDEDORA (Refs #855): sus órdenes de Falabella vivas y si
// entraron al convenio de bodega (o por qué no). Solo lectura: el despacho lo
// crea la importación de Falabella; aquí no hay botón ni llamada a Falabella.
export type OrdenFalabellaConvenioVista = {
  pedidoId: string;
  numero: string;
  cuenta: string;
  fecha: Date;
  lineas: { sku: string; cantidad: number; titulo: string | null }[];
  convenio: { estado: "pendiente" | "despachado" | "cancelado" | "devuelto"; bodega: string; guia: string | null; alertaStock: string | null; skusSinMaestra: string[] } | null;
  motivoSinDespacho: string | null;
};

export function ConvenioFalabellaVendedora({ ordenes }: { ordenes: OrdenFalabellaConvenioVista[] }) {
  if (ordenes.length === 0) return null;
  return (
    <section className={styles.grupoDia}>
      <h2 className={styles.tituloGrupo}>Falabella · convenio de bodega</h2>
      <div className={styles.listaAncha}>
        {ordenes.map((o) => (
          <Tarjeta key={o.pedidoId}>
            {o.convenio?.alertaStock && (
              <p className={styles.alertaStockConvenio} role="alert">
                {o.convenio.alertaStock}
              </p>
            )}
            {o.convenio && o.convenio.skusSinMaestra.length > 0 && (
              <p className={styles.alertaStockConvenio} role="status">
                Agrega este SKU a tu tabla maestra: {o.convenio.skusSinMaestra.join(", ")}
              </p>
            )}
            <div className={styles.encabezadoTarjeta}>
              <Chip estado="neutro">Falabella</Chip>
              {o.convenio && <Chip estado={o.convenio.estado === "pendiente" ? "aviso" : "neutro"}>{o.convenio.estado === "pendiente" ? "En el convenio" : o.convenio.estado === "despachado" ? "Despachado" : o.convenio.estado === "devuelto" ? "Devuelto por la bodega" : "Cancelado"}</Chip>}
            </div>
            <p className={styles.lineaDatos}>
              Cuenta {o.cuenta} · Orden #{o.numero} · {formatoFechaColombia(o.fecha)}
            </p>
            <p className={styles.lineaDatos}>{o.lineas.map((l) => `${l.sku} × ${l.cantidad}${l.titulo ? ` (${l.titulo})` : ""}`).join(" · ") || "Sin productos con SKU"}</p>
            <p className={styles.notaDespachado}>
              {o.convenio
                ? o.convenio.estado === "despachado"
                  ? `Despachado por la bodega del convenio (${o.convenio.bodega})${o.convenio.guia ? ` · guía ${o.convenio.guia}` : ""}.`
                  : o.convenio.estado === "devuelto"
                    ? `La bodega no pudo despacharla (${o.convenio.bodega}): decide arriba, en el bloque rojo.`
                    : o.convenio.estado === "cancelado"
                    ? `La orden se canceló y se liberó el stock apartado (${o.convenio.bodega}).`
                    : `Despachado automáticamente al convenio · falta que la bodega lo despache (${o.convenio.bodega}).`
                : `${o.motivoSinDespacho ?? "No entró al convenio"}.`}
            </p>
          </Tarjeta>
        ))}
      </div>
    </section>
  );
}
