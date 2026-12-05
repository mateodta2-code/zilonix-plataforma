"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Boton } from "@/components/marco/Boton";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import type { EstadoPlazo } from "@/lib/ml/despachos";
import { ETIQUETA_MOTIVO_DEVOLUCION, type MotivoDevolucionConvenio } from "@/lib/convenios/reglas";
import { resolverDevolucionConvenioAction } from "./actions";
import styles from "./page.module.css";

export type DevueltoConvenioVista = {
  id: string;
  duena: string;
  numeroPedido: string;
  motivo: MotivoDevolucionConvenio | null;
  nota: string | null;
  chipPlazo: string | null;
  estadoPlazo: EstadoPlazo | null;
  lineas: { sku: string; cantidad: number; titulo: string | null }[];
};

// Despachos de la TIENDA (Refs #855): arriba de todo, en el rojo de «Sin
// stock, escalar a la tienda», los pedidos que la bodega del convenio no pudo
// despachar. Cada uno espera una decisión: volver a enviarlo o despacharlo
// ella misma. El plazo de ML va bien visible porque es lo que apura.
export function DevueltosConvenio({ devueltos, puedeModificar }: { devueltos: DevueltoConvenioVista[]; puedeModificar: boolean }) {
  if (devueltos.length === 0) return null;
  const duenas = [...new Set(devueltos.map((d) => d.duena))];
  const quien = duenas.length === 1 ? duenas[0] : "La bodega del convenio";
  return (
    <section className={styles.bloqueDevueltos} aria-labelledby="titulo-devueltos">
      <h2 id="titulo-devueltos" className={styles.tituloDevueltos}>
        {quien} no pudo despachar ({devueltos.length.toLocaleString("es-CO")})
      </h2>
      <ul className={styles.listaDevueltos}>
        {devueltos.map((d) => (
          <FilaDevuelto key={d.id} d={d} puedeModificar={puedeModificar} />
        ))}
      </ul>
    </section>
  );
}

function FilaDevuelto({ d, puedeModificar }: { d: DevueltoConvenioVista; puedeModificar: boolean }) {
  const router = useRouter();
  const [enCurso, setEnCurso] = useState<"reenviar" | "despachar_yo" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resolver(decision: "reenviar" | "despachar_yo") {
    setEnCurso(decision);
    setError(null);
    const r = await resolverDevolucionConvenioAction(d.id, decision);
    setEnCurso(null);
    if (!r.ok) return setError(r.error);
    router.refresh();
  }

  return (
    <li className={styles.filaDevuelto}>
      <div className={styles.encabezadoTarjeta}>
        <strong>Orden #{d.numeroPedido}</strong>
        {d.chipPlazo && (
          <span className={styles.chipPlazo} data-estado={d.estadoPlazo ?? "normal"}>
            {d.chipPlazo}
          </span>
        )}
      </div>
      <p className={styles.lineaDatos}>
        Motivo: <strong>{d.motivo ? ETIQUETA_MOTIVO_DEVOLUCION[d.motivo] : "—"}</strong>
        {d.nota ? ` · Nota: ${d.nota}` : ""}
      </p>
      {d.lineas.map((l) => (
        <p key={l.sku} className={styles.lineaDatos}>
          SKU: <SkuCopiable sku={l.sku} /> · Cantidad: {l.cantidad}
          {l.titulo ? ` · ${l.titulo}` : ""}
        </p>
      ))}
      {puedeModificar && (
        <div className={styles.accionesFiltro}>
          <Boton type="button" chico onClick={() => resolver("reenviar")} disabled={enCurso !== null}>
            {enCurso === "reenviar" ? "Enviando…" : `Volver a enviar a ${d.duena}`}
          </Boton>
          <Boton type="button" chico variante="secundario" onClick={() => resolver("despachar_yo")} disabled={enCurso !== null}>
            {enCurso === "despachar_yo" ? "Guardando…" : "Lo despacho yo"}
          </Boton>
        </div>
      )}
      {error && <p className={styles.errorTarjeta}>{error}</p>}
    </li>
  );
}
