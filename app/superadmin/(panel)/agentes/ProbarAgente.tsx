"use client";

import { useFormState, useFormStatus } from "react-dom";
import { probarAgenteAction, type ResultadoPrueba } from "./actions";

function BotonProbar() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="zx-control" style={{ cursor: pending ? "wait" : "pointer" }}>
      {pending ? "Pensando…" : "Probar agente"}
    </button>
  );
}

// Manda un mensaje de prueba al agente y muestra su respuesta, sin guardarla en el Consejo.
export function ProbarAgente({ agenteId }: { agenteId: string }) {
  const [resultado, accion] = useFormState<ResultadoPrueba, FormData>(probarAgenteAction, null);
  return (
    <form action={accion} style={{ display: "grid", gap: 10 }}>
      <input type="hidden" name="agenteId" value={agenteId} />
      <textarea name="mensaje" rows={3} className="zx-control" placeholder="Mensaje de prueba (vacío = que se presente)" />
      <div>
        <BotonProbar />
      </div>
      {resultado && (
        <div role={resultado.ok ? "status" : "alert"} style={{ whiteSpace: "pre-wrap", border: "1px solid var(--borde, #ccc)", borderRadius: 8, padding: 12 }}>
          {resultado.ok ? resultado.texto || "(respuesta vacía)" : `⚠ ${resultado.error}`}
          {resultado.ok && (
            <div style={{ opacity: 0.7, fontSize: 12, marginTop: 8 }}>
              Costo USD {resultado.costoUsd?.toFixed(4)}
              {resultado.sinPrecio ? " (sin precio cargado para este modelo)" : ""}
              {resultado.herramientas?.length ? ` · usó: ${resultado.herramientas.join(", ")}` : ""}
            </div>
          )}
        </div>
      )}
    </form>
  );
}
