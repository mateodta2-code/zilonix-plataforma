"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Boton } from "@/components/marco/Boton";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { Chip, type EstadoChip } from "@/components/marco/Chip";
import type { EstadoPlazo } from "@/lib/ml/despachos";
import { marcarDespachadoConvenioAction } from "./actions";
import { FilaItemDespacho, formatoFechaColombia, type FilaItemDespachoProps } from "./PiezasTarjetaDespacho";
import styles from "./page.module.css";

export type EstadoDespachoConvenioVista = "pendiente" | "listo" | "despachado";

export type DespachoConvenioVista = {
  id: string;
  vendedora: string;
  // true si el sistema lo creó solo al confirmarse la venta (Refs #849).
  automatico?: boolean;
  // Refs #855: de qué marketplace es la venta (ML si falta).
  marketplace?: "ml" | "falabella";
  cuentaNickname: string | null;
  numeroPedido: string;
  comprador: string | null;
  fecha: Date;
  estado: EstadoDespachoConvenioVista;
  etiquetaTipo: string | null;
  esFlex: boolean;
  chipPlazo: string | null;
  estadoPlazo: EstadoPlazo | null;
  guia: string | null;
  // «Sin stock, escalar a la tienda» / «SKU no existe en la bodega»: se calcula
  // al mostrar (lib/convenios/alertas-stock.ts); null si no aplica.
  alertaStock?: string | null;
  lineas: (FilaItemDespachoProps & { clave: string })[];
};

const ESTADO: Record<EstadoDespachoConvenioVista, { texto: string; chip: EstadoChip }> = {
  pendiente: { texto: "Pendiente", chip: "aviso" },
  listo: { texto: "Listo para despachar", chip: "exito" },
  despachado: { texto: "Despachado", chip: "neutro" },
};

// Despachos → «Ventas de otros vendedores» (Refs #830): la venta de otra
// empresa que sale de una bodega mía, con la MISMA tarjeta que los pedidos
// propios (piezas de PiezasTarjetaDespacho + clases de page.module.css).
// Muestra el precio de venta en los dos modos (bodega y proveedor). Con el
// envío listo (y no Full) ofrece «Ver guía» (Refs #879, endpoint
// etiqueta-convenio); además anota guía o referencia a mano y marca despachado.
export function DespachoConvenioFila({ d, puedeModificar, puedeImprimirGuia = false }: { d: DespachoConvenioVista; puedeModificar: boolean; puedeImprimirGuia?: boolean }) {
  const router = useRouter();
  const [guia, setGuia] = useState("");
  const [enCurso, setEnCurso] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function despachar() {
    setEnCurso(true);
    setError(null);
    const r = await marcarDespachadoConvenioAction(d.id, guia);
    setEnCurso(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
  }

  // Mismo patrón que abrirGuia de TarjetaDespachoCliente: fetch primero y
  // solo con un PDF real se abre el blob: (nunca una pestaña con JSON).
  async function abrirGuia(formato: "normal" | "sticker") {
    setEnCurso(true);
    setError(null);
    try {
      const resp = await fetch(`/api/ml/despachos/etiqueta-convenio?despachoId=${d.id}&formato=${formato}`);
      if (!resp.ok) {
        const datos: unknown = await resp.json().catch(() => null);
        setError(datos && typeof datos === "object" && "error" in datos && typeof datos.error === "string" ? datos.error : "No se pudo obtener la guía de Mercado Libre.");
        return;
      }
      window.open(URL.createObjectURL(await resp.blob()), "_blank");
    } catch {
      setError("No se pudo obtener la guía de Mercado Libre.");
    } finally {
      setEnCurso(false);
    }
  }

  const estado = ESTADO[d.estado];

  return (
    <Tarjeta>
      {d.esFlex && <div className={styles.fondoFlex} aria-hidden="true" />}
      <div className={styles.tarjetaAncha}>
        <div className={styles.columnaInfo}>
          {d.alertaStock && (
            <p className={styles.alertaStockConvenio} role="alert">
              {d.alertaStock}
            </p>
          )}
          {d.esFlex && <p className={styles.etiquetaFlex}>⚡ FLEX — entregar a domiciliario</p>}

          <div className={styles.encabezadoTarjeta}>
            {d.marketplace === "falabella" && <Chip estado="neutro">Falabella</Chip>}
            {d.etiquetaTipo && <Chip estado="neutro">{d.etiquetaTipo}</Chip>}
            <Chip estado={estado.chip}>{estado.texto}</Chip>
            {d.chipPlazo && d.estado !== "despachado" && (
              <span className={styles.chipPlazo} data-estado={d.estadoPlazo ?? "normal"}>
                {d.chipPlazo}
              </span>
            )}
          </div>

          <div className={styles.filaItems}>
            {d.lineas.map(({ clave, ...item }) => (
              <FilaItemDespacho key={clave} {...item} />
            ))}
          </div>

          <p className={styles.lineaDatos}>
            Cuenta {d.cuentaNickname ?? "—"} · Tienda: {d.vendedora} · Orden #{d.numeroPedido} · Comprador: {d.comprador ?? "—"} · {formatoFechaColombia(d.fecha)}
            {d.automatico ? " · Despachado automáticamente al convenio" : ""}
          </p>
        </div>

        <div className={styles.columnaAcciones}>
          {puedeImprimirGuia && (
            <>
              <Boton variante="primario" type="button" onClick={() => abrirGuia("normal")} disabled={enCurso}>
                Ver guía (PDF)
              </Boton>
              <Boton variante="primario" type="button" onClick={() => abrirGuia("sticker")} disabled={enCurso}>
                Ver guía (sticker)
              </Boton>
            </>
          )}
          {d.estado === "despachado" ? (
            <p className={styles.notaDespachado}>
              {/* Falabella: la guía la genera Seller Center (este PR no escribe en Falabella). */}
              Despachado{d.guia ? ` — guía: ${d.guia}` : d.marketplace === "falabella" ? ". Guía de Falabella: descárgala en Seller Center." : "."}
            </p>
          ) : (
            puedeModificar && (
              <>
                <input value={guia} onChange={(e) => setGuia(e.target.value)} maxLength={120} placeholder="Guía o referencia (opcional)" className="zx-control" aria-label="Guía o referencia" />
                <Boton type="button" onClick={despachar} disabled={enCurso}>
                  {enCurso ? "Despachando…" : "Marcar despachado"}
                </Boton>
              </>
            )
          )}
          {error && <p className={styles.errorTarjeta}>{error}</p>}
        </div>
      </div>
    </Tarjeta>
  );
}
