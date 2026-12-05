import { CATALOGO } from "@/lib/agentes/catalogo";
import type { Agente } from "@/lib/agentes/db";
import { AREAS, ETIQUETA_AREA, ETIQUETA_PERMISOS, PERMISOS } from "@/lib/agentes/reglas";
import { NOMBRE_PROVEEDOR, PROVEEDORES } from "@/lib/ia/adaptadores";
import type { ClaveVisible } from "@/lib/ia/claves";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";

// Formulario compartido de crear y editar un agente. Solo presentación: el
// servidor valida todo otra vez (lib/agentes/reglas.ts y lib/agentes/db.ts).
export function FormularioAgente({
  action,
  agente,
  misClaves,
  textoBoton,
}: {
  action: (formData: FormData) => void | Promise<void>;
  agente?: Agente;
  misClaves: ClaveVisible[];
  textoBoton: string;
}) {
  return (
    <form action={action} style={{ display: "grid", gap: 14 }}>
      {agente && <input type="hidden" name="agenteId" value={agente.id} />}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Campo etiqueta="Nombre">
          <input name="nombre" required maxLength={80} defaultValue={agente?.nombre} className="zx-control" />
        </Campo>
        <Campo etiqueta="Rol (texto corto)">
          <input name="rol" required maxLength={200} defaultValue={agente?.rol} className="zx-control" style={{ minWidth: 280 }} />
        </Campo>
        <Campo etiqueta="Área">
          <select name="area" defaultValue={agente?.area ?? "consejo"} className="zx-control">
            {AREAS.map((a) => (
              <option key={a} value={a}>
                {ETIQUETA_AREA[a]}
              </option>
            ))}
          </select>
        </Campo>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Campo etiqueta="IA que usa">
          <select name="proveedor" defaultValue={agente?.proveedor ?? "anthropic"} className="zx-control">
            {PROVEEDORES.map((p) => (
              <option key={p} value={p}>
                {NOMBRE_PROVEEDOR[p]}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Modelo (texto del proveedor, editable)">
          <input name="modelo" required maxLength={120} defaultValue={agente?.modelo} className="zx-control" style={{ minWidth: 260 }} />
        </Campo>
        <Campo etiqueta="Permisos">
          <select name="permisos" defaultValue={agente?.permisos ?? "lectura"} className="zx-control">
            {PERMISOS.map((p) => (
              <option key={p} value={p}>
                {ETIQUETA_PERMISOS[p]}
              </option>
            ))}
          </select>
        </Campo>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Campo etiqueta="Clave que usa">
          <select name="origenClave" defaultValue={agente?.origenClave ?? "empresa"} className="zx-control">
            <option value="empresa">Clave de la empresa</option>
            <option value="personal">Una clave personal mía</option>
          </select>
        </Campo>
        <Campo etiqueta="Mi clave (si es personal)">
          <select name="claveIaId" defaultValue={agente?.claveIaId ?? ""} className="zx-control">
            <option value="">—</option>
            {misClaves
              .filter((c) => c.activa)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {NOMBRE_PROVEEDOR[c.proveedor]} · {c.alias} (…{c.ultimos4})
                </option>
              ))}
          </select>
        </Campo>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" name="activo" defaultChecked={agente?.activo ?? true} /> Activo
        </label>
      </div>

      <Campo etiqueta="Prompt del agente">
        <textarea name="promptSistema" required rows={22} defaultValue={agente?.promptSistema} className="zx-control" style={{ fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
      </Campo>

      <fieldset style={{ border: "1px solid var(--borde, #ccc)", borderRadius: 8, padding: 12 }}>
        <legend>Herramientas (solo lectura)</legend>
        <div style={{ display: "grid", gap: 6 }}>
          {CATALOGO.map((h) => (
            <label key={h.nombre} style={{ display: "flex", gap: 8, alignItems: "baseline", opacity: h.disponible ? 1 : 0.55 }}>
              <input type="checkbox" name="herramientas" value={h.nombre} disabled={!h.disponible} defaultChecked={agente?.herramientas.includes(h.nombre)} />
              <span>
                <strong>{h.etiqueta}</strong> — {h.descripcion}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <Boton type="submit">{textoBoton}</Boton>
      </div>
    </form>
  );
}
