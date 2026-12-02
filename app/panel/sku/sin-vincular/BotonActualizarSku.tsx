"use client";

import { useFormStatus } from "react-dom";
import { clasesBoton } from "@/components/marco/Boton";

// Issue #828 — la lectura tarda ~70 s y, sin estado de espera, se pulsó
// ~10 veces con corridas solapadas. useFormStatus solo funciona en un
// componente HIJO del <form> (mismo patrón que FormularioActualizarListados).
export function BotonActualizarSku({ texto }: { texto: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={clasesBoton("secundario")} disabled={pending} aria-busy={pending}>
      {pending ? "Leyendo… (puede tardar un minuto)" : texto}
    </button>
  );
}
