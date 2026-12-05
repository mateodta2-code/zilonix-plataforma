import { COLOR_ESTADO, ETIQUETA_ESTADO, ETIQUETA_ZONA, esAreaOficina } from "@/lib/oficina/escena";
import type { AgenteOficina } from "@/lib/oficina/datos";

// Misma información que la oficina 3D, como tarjetas: para celular o equipos
// sin 3D.
export function TarjetasAgentes({ agentes, seleccionadoId, alSeleccionar }: { agentes: AgenteOficina[]; seleccionadoId: string | null; alSeleccionar: (id: string) => void }) {
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
      {agentes.map((a) => (
        <button
          key={a.id}
          type="button"
          onClick={() => alSeleccionar(a.id)}
          style={{ textAlign: "left", cursor: "pointer", border: `2px solid ${a.id === seleccionadoId ? "#2563eb" : "var(--borde, #cbd5e1)"}`, borderRadius: 10, padding: 12, background: "var(--fondo-tarjeta, rgba(255,255,255,0.9))", color: "inherit" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: "50%", background: COLOR_ESTADO[a.estado], flex: "none" }} />
            <strong>{a.nombre}</strong>
          </div>
          <div style={{ opacity: 0.7, fontSize: 12 }}>{esAreaOficina(a.area) ? ETIQUETA_ZONA[a.area] : a.area}</div>
          <div style={{ marginTop: 6, fontSize: 13 }}>{ETIQUETA_ESTADO[a.estado]}</div>
          <div style={{ opacity: 0.75, fontSize: 12 }}>{a.descripcion ?? "Sin actividad registrada."}</div>
        </button>
      ))}
    </div>
  );
}
