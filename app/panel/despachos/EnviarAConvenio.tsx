"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Boton } from "@/components/marco/Boton";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { enviarAConvenioAction } from "./actions";
import styles from "./page.module.css";

// Convenios — «Enviar a la bodega de un convenio» y el estado que sigue.
// La dueña de la bodega ve el pedido con SKU, cantidades y precio.
export function EnviarAConvenio({
  pedidoIdExterno,
  puedeModificar,
  convenios,
  estado,
  motivoNoAutomatico,
}: {
  pedidoIdExterno: string;
  puedeModificar: boolean;
  convenios: { id: string; etiqueta: string }[];
  // alertaStock: «Sin stock, escalar a la tienda» / «SKU no existe en la bodega» (se calcula al mostrar).
  // devuelto / motivoDevolucion / duena (Refs #855): la bodega no pudo despacharlo.
  estado: {
    estado: "pendiente" | "despachado" | "cancelado" | "devuelto";
    bodega: string;
    guia: string | null;
    automatico: boolean;
    alertaStock?: string | null;
    skusSinMaestra?: string[];
    motivoDevolucion?: string | null;
    duena?: string;
  } | null;
  // Por qué no se despachó solo (se calcula al mostrar); null si no aplica.
  motivoNoAutomatico?: string | null;
}) {
  const router = useRouter();
  const [convenioId, setConvenioId] = useState(convenios[0]?.id ?? "");
  const [enCurso, setEnCurso] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar() {
    setEnCurso(true);
    setError(null);
    const r = await enviarAConvenioAction(pedidoIdExterno, convenioId);
    setEnCurso(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
  }

  if (!estado && !puedeModificar) return null;
  return (
    <Tarjeta>
      <div className={styles.accionesFiltro}>
        {estado && estado.motivoDevolucion ? (
          // Devuelto por la bodega, o cancelado por la tienda con «Lo despacho yo».
          <>
            <p className={styles.alertaStockConvenio} role="alert">
              {estado.duena ?? "La bodega"} no pudo despachar: {estado.motivoDevolucion}
            </p>
            <p className={styles.notaDespachado}>
              {estado.estado === "devuelto" ? "Decide arriba, en el bloque rojo, si lo vuelves a enviar o lo despachas tú." : "Lo despachas tú: este pedido ya no va al convenio."}
            </p>
          </>
        ) : estado ? (
          <>
          {estado.alertaStock && (
            <p className={styles.alertaStockConvenio} role="alert">
              {estado.alertaStock}
            </p>
          )}
          {/* La dueña tiene el SKU pero no está en la maestra de esta empresa (Refs #855). */}
          {estado.skusSinMaestra && estado.skusSinMaestra.length > 0 && (
            <p className={styles.alertaStockConvenio} role="status">
              Agrega este SKU a tu tabla maestra: {estado.skusSinMaestra.join(", ")}
            </p>
          )}
          <p className={styles.notaDespachado}>
            {estado.automatico && <strong>Despachado automáticamente al convenio · </strong>}
            {estado.estado === "despachado" ? <strong>Despachado por la bodega del convenio</strong> : estado.automatico ? "falta que la bodega lo despache" : "Enviado al convenio; falta que la bodega lo despache"} ({estado.bodega})
            {estado.guia ? ` · guía ${estado.guia}` : ""}.
          </p>
          </>
        ) : (
          <>
            {motivoNoAutomatico && <p className={styles.notaDespachado}>{motivoNoAutomatico}.</p>}
            <select value={convenioId} onChange={(e) => setConvenioId(e.target.value)} className="zx-control" aria-label="Convenio">
              {convenios.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.etiqueta}
                </option>
              ))}
            </select>
            <Boton type="button" onClick={enviar} disabled={enCurso || !convenioId}>
              {enCurso ? "Enviando…" : "Despachar desde un convenio"}
            </Boton>
          </>
        )}
      </div>
      {error && <p className={styles.errorTarjeta}>{error}</p>}
    </Tarjeta>
  );
}
