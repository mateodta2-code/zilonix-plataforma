"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { aplicarCostosMaestraAction, type EstadoAplicarCostos } from "@/app/panel/finanzas/ventas/actions";
import { Boton } from "@/components/marco/Boton";
import { BarraCarga } from "@/components/marco/BarraCarga";
import { textoResumenAplicarCostos, type CursorAplicarCostos } from "@/lib/finanzas/aplicar-costos-texto";
import estilos from "./ventasUtilidad.module.css";

// Issue #128 — «Aplicar costos de la maestra». Las ventas que se
// guardaron cuando su SKU todavía no tenía costo quedan sin congelar; acá
// se les aplica el costo de la maestra de hoy con la MISMA regla del
// congelado al sincronizar. Pide confirmación antes de escribir. No toca
// ventas ya congeladas: para esas está «Recalcular costo» (al lado). La
// page solo lo pinta con finanzas.modificar; la action lo vuelve a pedir.

type Aviso = { tipo: "exito" | "error"; lineas: string[] };

export function PanelAplicarCostosMaestra() {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [confirmando, setConfirmando] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  // Hay un tope por pasada: si quedan ventas, el próximo clic sigue desde acá.
  const [cursor, setCursor] = useState<CursorAplicarCostos | null>(null);
  const [quedan, setQuedan] = useState(0);

  function aplicar() {
    setConfirmando(false);
    setAviso(null);
    iniciar(async () => {
      let estado: EstadoAplicarCostos;
      try {
        estado = await aplicarCostosMaestraAction(cursor);
      } catch {
        estado = { ok: false, lineas: ["No se pudieron aplicar los costos. No se cambió nada; inténtalo de nuevo."] };
      }
      if (estado.ok) {
        setCursor(estado.resumen.cursor);
        setQuedan(estado.resumen.quedan);
        setAviso({ tipo: "exito", lineas: [textoResumenAplicarCostos(estado.resumen)] });
        router.refresh();
      } else {
        setAviso({ tipo: "error", lineas: estado.lineas });
      }
    });
  }

  return (
    <section className={estilos.recalculo} aria-labelledby="titulo-aplicar-costos">
      <h2 id="titulo-aplicar-costos" className={estilos.tituloSeccion}>
        Aplicar costos de la maestra
      </h2>
      <p className={estilos.suave}>
        Las ventas que llegaron cuando su SKU no tenía costo en la tabla maestra quedan sin costo. Esto les aplica el costo de la maestra de
        hoy (todas las fechas). Solo toca ventas sin costo congelado; las que ya tienen costo no cambian.
      </p>

      <div className={estilos.accionesFiltro}>
        {confirmando ? (
          <>
            <Boton type="button" onClick={aplicar} disabled={pendiente}>
              Sí, aplicar costos
            </Boton>
            <Boton type="button" variante="secundario" onClick={() => setConfirmando(false)} disabled={pendiente}>
              Cancelar
            </Boton>
          </>
        ) : (
          <Boton type="button" onClick={() => setConfirmando(true)} disabled={pendiente}>
            {pendiente ? "Aplicando…" : quedan > 0 ? `Seguir aplicando (quedan ${quedan})` : "Aplicar costos de la maestra"}
          </Boton>
        )}
      </div>

      <BarraCarga estado={pendiente ? "cargando" : "inactiva"} titulo="Aplicando costos…" avance={null} ariaLabel="Progreso de aplicar costos" sticky={false} />

      {aviso && (
        <div className={aviso.tipo === "exito" ? estilos.avisoExito : estilos.avisoError} role="status">
          <ul className={estilos.listaSimple}>
            {aviso.lineas.map((linea) => (
              <li key={linea}>{linea}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
