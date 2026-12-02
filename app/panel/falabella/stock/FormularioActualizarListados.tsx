"use client";

import { useFormState, useFormStatus } from "react-dom";
import { BarraCarga } from "@/components/marco/BarraCarga";
import { clasesBoton } from "@/components/marco/Boton";
import { Chip } from "@/components/marco/Chip";
import type { EstadoActualizarListados } from "./actions";

// useFormStatus solo funciona en un componente HIJO del <form>.
function Contenido() {
  const { pending } = useFormStatus();
  return (
    <>
      <button type="submit" className={clasesBoton("primario")} disabled={pending}>
        Actualizar desde Falabella
      </button>
      {pending && (
        <BarraCarga estado="cargando" titulo="Leyendo los listados de Falabella…" avance={null} sticky={false} ariaLabel="Leyendo los listados de Falabella" />
      )}
    </>
  );
}

const CHIP = { ok: "exito", aviso: "advertencia", error: "peligro" } as const;

export function FormularioActualizarListados({
  accion,
}: {
  accion: (previo: EstadoActualizarListados, datos: FormData) => Promise<EstadoActualizarListados>;
}) {
  const inicial: EstadoActualizarListados = { tipo: "inicial", mensaje: "" };
  const [estado, enviar] = useFormState(accion, inicial);
  return (
    <form action={enviar}>
      <Contenido />
      {estado.tipo !== "inicial" && (
        <p role="status">
          <Chip estado={CHIP[estado.tipo]}>{estado.mensaje}</Chip>
        </p>
      )}
    </form>
  );
}
