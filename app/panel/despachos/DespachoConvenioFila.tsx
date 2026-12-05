"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Boton } from "@/components/marco/Boton";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { Chip, type EstadoChip } from "@/components/marco/Chip";
import type { EstadoPlazo } from "@/lib/ml/despachos";
import { ETIQUETA_MOTIVO_DEVOLUCION, LARGO_MAXIMO_NOTA_DEVOLUCION, validarDevolucion, type MotivoDevolucionConvenio } from "@/lib/convenios/reglas";
import { devolverDespachoConvenioAction, marcarDespachadoConvenioAction } from "./actions";
import { FilaItemDespacho, formatoFechaColombia, type FilaItemDespachoProps } from "./PiezasTarjetaDespacho";
import styles from "./page.module.css";

export type EstadoDespachoConvenioVista = "pendiente" | "listo" | "despachado" | "devuelto" | "cancelado";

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
  // «No puedo despachar» (Refs #855): solo con estado «devuelto».
  motivoDevolucion?: MotivoDevolucionConvenio | null;
  notaDevolucion?: string | null;
  // Kits (Refs #855, 5-dic): piezas que bodega empaca por esa línea, con la
  // cantidad ya multiplicada por las unidades del pedido.
  lineas: (FilaItemDespachoProps & { clave: string; piezas?: { sku: string; nombre: string; cantidad: number }[] })[];
};

const ESTADO: Record<EstadoDespachoConvenioVista, { texto: string; chip: EstadoChip }> = {
  pendiente: { texto: "Pendiente", chip: "aviso" },
  listo: { texto: "Listo para despachar", chip: "exito" },
  despachado: { texto: "Despachado", chip: "neutro" },
  devuelto: { texto: "Devuelto a la tienda", chip: "peligro" },
  cancelado: { texto: "Cancelado", chip: "neutro" },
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
  // «No puedo despachar» (Refs #855): formulario corto, solo con pendiente.
  const [devolviendo, setDevolviendo] = useState(false);
  const [motivo, setMotivo] = useState<MotivoDevolucionConvenio | "">("");
  const [nota, setNota] = useState("");

  async function devolver() {
    const invalido = validarDevolucion(motivo, nota);
    if (invalido) return setError(invalido);
    setEnCurso(true);
    setError(null);
    const r = await devolverDespachoConvenioAction(d.id, motivo, nota);
    setEnCurso(false);
    if (!r.ok) return setError(r.error);
    setDevolviendo(false);
    router.refresh();
  }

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

  // Cancelado con motivo de devolución = la tienda eligió «Lo despacho yo» (Refs #855).
  const estado = d.estado === "cancelado" && d.motivoDevolucion ? { texto: "Cancelado por la tienda", chip: "neutro" as EstadoChip } : ESTADO[d.estado];
  // Devuelto o cancelado ya no sale de esta bodega: sin guía ni acciones.
  const cerrado = d.estado === "devuelto" || d.estado === "cancelado";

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
            {d.lineas.map(({ clave, piezas, ...item }) => (
              <div key={clave}>
                <FilaItemDespacho {...item} />
                {piezas && piezas.length > 0 && (
                  <ul className={styles.piezasKit} aria-label={`Piezas del kit ${item.skuCodigo ?? clave}`}>
                    {piezas.map((p) => (
                      <li key={p.sku}>
                        {p.cantidad} × {p.sku} · {p.nombre}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          <p className={styles.lineaDatos}>
            Cuenta {d.cuentaNickname ?? "—"} · Tienda: {d.vendedora} · Orden #{d.numeroPedido} · Comprador: {d.comprador ?? "—"} · {formatoFechaColombia(d.fecha)}
            {d.automatico ? " · Despachado automáticamente al convenio" : ""}
          </p>
        </div>

        <div className={styles.columnaAcciones}>
          {puedeImprimirGuia && !cerrado && (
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
          ) : d.estado === "cancelado" ? (
            <p className={styles.notaDespachado}>{d.motivoDevolucion ? "La tienda lo despacha ella misma." : "Cancelado: la venta se cayó."}</p>
          ) : d.estado === "devuelto" ? (
            <p className={styles.notaDespachado}>
              Devuelto a la tienda: {d.motivoDevolucion ? ETIQUETA_MOTIVO_DEVOLUCION[d.motivoDevolucion] : "—"}
              {d.notaDevolucion ? ` — ${d.notaDevolucion}` : ""}.
            </p>
          ) : (
            puedeModificar &&
            (devolviendo ? (
              <>
                <select value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoDevolucionConvenio)} className="zx-control" aria-label="Motivo">
                  <option value="">Motivo…</option>
                  {(Object.keys(ETIQUETA_MOTIVO_DEVOLUCION) as MotivoDevolucionConvenio[]).map((m) => (
                    <option key={m} value={m}>
                      {ETIQUETA_MOTIVO_DEVOLUCION[m]}
                    </option>
                  ))}
                </select>
                <textarea
                  value={nota}
                  onChange={(e) => setNota(e.target.value)}
                  maxLength={LARGO_MAXIMO_NOTA_DEVOLUCION}
                  rows={2}
                  placeholder={motivo === "otro" ? "Nota (obligatoria)" : "Nota (opcional)"}
                  className="zx-control"
                  aria-label="Nota para la tienda"
                />
                <Boton type="button" variante="peligro" onClick={devolver} disabled={enCurso || !motivo}>
                  {enCurso ? "Devolviendo…" : "Devolver a la tienda"}
                </Boton>
                <Boton type="button" variante="fantasma" onClick={() => (setDevolviendo(false), setError(null))} disabled={enCurso}>
                  Cancelar
                </Boton>
              </>
            ) : (
              <>
                <input value={guia} onChange={(e) => setGuia(e.target.value)} maxLength={120} placeholder="Guía o referencia (opcional)" className="zx-control" aria-label="Guía o referencia" />
                <Boton type="button" onClick={despachar} disabled={enCurso}>
                  {enCurso ? "Despachando…" : "Marcar despachado"}
                </Boton>
                <Boton type="button" variante="fantasma" onClick={() => setDevolviendo(true)} disabled={enCurso}>
                  No puedo despachar
                </Boton>
              </>
            ))
          )}
          {error && <p className={styles.errorTarjeta}>{error}</p>}
        </div>
      </div>
    </Tarjeta>
  );
}
