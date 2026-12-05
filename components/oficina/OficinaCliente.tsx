"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { AgenteOficina } from "@/lib/oficina/datos";
import { AREAS_OFICINA, COLOR_ESTADO, ETIQUETA_ESTADO, ETIQUETA_ZONA, type AreaOficina, type EstadoVisible } from "@/lib/oficina/escena";
import { PanelAgente } from "./PanelAgente";
import { TarjetasAgentes } from "./TarjetasAgentes";

// La escena 3D se baja solo acá, y sin servidor: no pesa en el resto de la plataforma.
const EscenaOficina = dynamic(() => import("./EscenaOficina"), { ssr: false, loading: () => <div style={{ padding: 40, textAlign: "center", opacity: 0.6 }}>Cargando la oficina…</div> });

const LEYENDA: EstadoVisible[] = ["trabajando", "esperando_respuesta", "en_reunion", "caminando", "terminado", "error"];

function soporta3D(): boolean {
  try {
    const lienzo = document.createElement("canvas");
    return !!(lienzo.getContext("webgl2") || lienzo.getContext("webgl"));
  } catch {
    return false;
  }
}

export function OficinaCliente({ agentes }: { agentes: AgenteOficina[] }) {
  const [modo, setModo] = useState<"cargando" | "3d" | "tarjetas">("cargando");
  const [seleccionadoId, setSeleccionadoId] = useState<string | null>(null);
  const [foco, setFoco] = useState<AreaOficina | null>(null);

  useEffect(() => {
    const celular = window.matchMedia("(max-width: 768px)").matches;
    setModo(celular || !soporta3D() ? "tarjetas" : "3d");
  }, []);

  const seleccionado = agentes.find((a) => a.id === seleccionadoId) ?? null;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }} aria-label="Leyenda de estados">
        {LEYENDA.map((e) => (
          <span key={e} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: COLOR_ESTADO[e] }} />
            {ETIQUETA_ESTADO[e]}
          </span>
        ))}
      </div>

      {modo === "3d" && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="zx-control" onClick={() => setFoco(null)}>
            Vista general
          </button>
          {AREAS_OFICINA.map((a) => (
            <button key={a} type="button" className="zx-control" onClick={() => setFoco(a)} aria-pressed={foco === a}>
              {ETIQUETA_ZONA[a]}
            </button>
          ))}
          <button type="button" className="zx-control" onClick={() => setModo("tarjetas")}>
            Ver como tarjetas
          </button>
        </div>
      )}
      {modo === "tarjetas" && (
        <div>
          <button type="button" className="zx-control" onClick={() => soporta3D() && setModo("3d")}>
            Ver en 3D
          </button>
        </div>
      )}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: seleccionado && modo === "3d" ? "minmax(0, 1fr) 320px" : "minmax(0, 1fr)", alignItems: "start" }}>
        {modo === "3d" && (
          <div style={{ height: "min(68vh, 640px)", borderRadius: 12, overflow: "hidden", border: "1px solid var(--borde, #cbd5e1)" }}>
            <EscenaOficina agentes={agentes} seleccionadoId={seleccionadoId} foco={foco} alSeleccionar={setSeleccionadoId} />
          </div>
        )}
        {modo === "tarjetas" && <TarjetasAgentes agentes={agentes} seleccionadoId={seleccionadoId} alSeleccionar={setSeleccionadoId} />}
        {modo === "cargando" && <div style={{ padding: 40, textAlign: "center", opacity: 0.6 }}>Cargando…</div>}
        {seleccionado && <PanelAgente agente={seleccionado} alCerrar={() => setSeleccionadoId(null)} />}
      </div>
    </div>
  );
}
