"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Boton } from "@/components/marco/Boton";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { Chip } from "@/components/marco/Chip";
import { marcarDespachadoConvenioAction } from "./actions";
import styles from "./page.module.css";

export type DespachoConvenioVista = {
  id: string;
  vendedora: string;
  numeroPedido: string;
  estado: "pendiente" | "despachado";
  guia: string | null;
  creado: string;
  lineas: { sku: string; titulo: string | null; cantidad: number; precio: string | null }[];
};

// Despachos → «Ventas de otros vendedores»: la venta de otra empresa que sale
// de una bodega mía. Muestra todo (SKU, cantidad y a cómo se vendió).
export function DespachoConvenioFila({ d, puedeModificar }: { d: DespachoConvenioVista; puedeModificar: boolean }) {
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

  return (
    <Tarjeta>
      <p>
        <strong>Pedido {d.numeroPedido}</strong> · venta de <strong>{d.vendedora}</strong> · {d.creado}{" "}
        <Chip estado={d.estado === "despachado" ? "exito" : "advertencia"}>{d.estado === "despachado" ? "Despachado" : "Pendiente"}</Chip>
      </p>
      <ul>
        {d.lineas.map((l) => (
          <li key={l.sku}>
            {l.cantidad} × <strong>{l.sku}</strong>
            {l.titulo ? ` · ${l.titulo}` : ""}
            {l.precio ? ` · vendido a $${Number(l.precio).toLocaleString("es-CO")} c/u` : ""}
          </li>
        ))}
      </ul>
      {d.estado === "despachado" ? (
        d.guia && <p className={styles.notaDespachado}>Guía: {d.guia}</p>
      ) : (
        puedeModificar && (
          <div className={styles.accionesFiltro}>
            <input value={guia} onChange={(e) => setGuia(e.target.value)} maxLength={120} placeholder="Guía o referencia (opcional)" className="zx-control" aria-label="Guía" />
            <Boton type="button" onClick={despachar} disabled={enCurso}>
              {enCurso ? "Despachando…" : "Marcar despachado"}
            </Boton>
          </div>
        )
      )}
      {error && <p className={styles.errorTarjeta}>{error}</p>}
    </Tarjeta>
  );
}
