import { ETIQUETA_ESTADO, COLOR_ESTADO, ETIQUETA_ZONA, esAreaOficina } from "@/lib/oficina/escena";
import type { AgenteOficina } from "@/lib/oficina/datos";
import { NOMBRE_PROVEEDOR, type Proveedor } from "@/lib/ia/adaptadores";

const hora = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

// Panel al tocar un agente: qué hace, lo último que entregó, sus llamadas a
// herramientas, qué IA usa y si va con clave de la empresa o personal.
export function PanelAgente({ agente, alCerrar }: { agente: AgenteOficina; alCerrar: () => void }) {
  return (
    <aside style={{ border: "1px solid var(--borde, #cbd5e1)", borderRadius: 10, padding: 14, background: "var(--fondo-tarjeta, rgba(255,255,255,0.9))", color: "inherit", display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 8 }}>
        <div>
          <strong style={{ fontSize: 18 }}>{agente.nombre}</strong>
          <div style={{ opacity: 0.7, fontSize: 13 }}>{agente.rol}</div>
        </div>
        <button type="button" onClick={alCerrar} aria-label="Cerrar" className="zx-control">
          ✕
        </button>
      </div>
      <div>
        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: COLOR_ESTADO[agente.estado], marginRight: 6 }} />
        {ETIQUETA_ESTADO[agente.estado]}
        {agente.desde && <span style={{ opacity: 0.6 }}> · desde {hora(agente.desde)}</span>}
      </div>
      <div>
        <b>Ahora:</b> {agente.descripcion ?? "Sin actividad registrada."}
      </div>
      {agente.error && (
        <div role="alert">
          <b>Error:</b> {agente.error}
        </div>
      )}
      <div>
        <b>Lo último que entregó:</b> {agente.ultimaEntrega ? <span style={{ whiteSpace: "pre-wrap" }}>{agente.ultimaEntrega.slice(0, 400)}</span> : "—"}
      </div>
      <div>
        <b>Área:</b> {esAreaOficina(agente.area) ? ETIQUETA_ZONA[agente.area] : agente.area}
      </div>
      <div>
        <b>IA:</b> {NOMBRE_PROVEEDOR[agente.proveedor as Proveedor] ?? agente.proveedor} · {agente.modelo}
      </div>
      <div>
        <b>Clave:</b> {agente.origenClave === "personal" ? "Personal" : "De la empresa"}
      </div>
      <div>
        <b>Últimas herramientas:</b>
        {agente.herramientas.length === 0 ? (
          " ninguna todavía"
        ) : (
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {agente.herramientas.map((h, i) => (
              <li key={`${h.ts}-${i}`}>
                {h.ok ? "✓" : "✗"} {h.herramienta} <span style={{ opacity: 0.6 }}>· {hora(h.ts)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
