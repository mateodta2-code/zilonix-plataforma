import { conectarClaveAction, cambiarEstadoClaveAction } from "../actions";
import { listarClaves } from "@/lib/ia/claves";
import { NOMBRE_PROVEEDOR, PROVEEDORES } from "@/lib/ia/adaptadores";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";

const fecha = (d: Date | null) => (d ? d.toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");

// Claves de IA. Después de guardarla, la clave NUNCA se vuelve a mostrar:
// solo el nombre y los últimos 4 caracteres. Cada persona apaga solo las
// suyas; de las demás ve únicamente quién la conectó.
export default async function ClavesIaPage({ searchParams }: { searchParams: { error?: string; ok?: string } }) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const claves = await listarClaves();

  return (
    <>
      <EncabezadoPagina
        titulo="Claves de IA"
        descripcion="Conecta tu propia clave de Claude, Grok o ChatGPT y úsala con tus agentes. Se guarda cifrada y no se vuelve a mostrar. Al guardarla se prueba con una llamada mínima: si falla, no se guarda."
      />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}
      {searchParams.ok && <p role="status">{searchParams.ok}</p>}

      <Tarjeta>
        <form action={conectarClaveAction} autoComplete="off" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Campo etiqueta="Proveedor">
              <select name="proveedor" defaultValue="anthropic" className="zx-control">
                {PROVEEDORES.map((p) => (
                  <option key={p} value={p}>
                    {NOMBRE_PROVEEDOR[p]}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Nombre de la clave (por ejemplo: «Claude de Mateo»)">
              <input name="alias" required maxLength={60} className="zx-control" />
            </Campo>
            <Campo etiqueta="Modelo para probarla">
              <input name="modelo" required maxLength={120} className="zx-control" />
            </Campo>
            <Campo etiqueta="¿De quién es?">
              <select name="duenio" defaultValue="mia" className="zx-control">
                <option value="mia">Mía (personal)</option>
                <option value="empresa">De la empresa</option>
              </select>
            </Campo>
          </div>
          <Campo etiqueta="Clave (API key)">
            <input name="apiKey" type="password" required autoComplete="new-password" spellCheck={false} className="zx-control" style={{ maxWidth: 520 }} />
          </Campo>
          <div>
            <Boton type="submit">Probar y guardar</Boton>
          </div>
        </form>
      </Tarjeta>

      {claves.length === 0 ? (
        <EstadoVacio>Todavía no hay claves conectadas. Mientras tanto los agentes usan las claves de la empresa (variables de Railway).</EstadoVacio>
      ) : (
        <Tabla encabezados={["Proveedor", "Nombre", "Termina en", "De", "Estado", "Último uso", ""]}>
          {claves.map((c) => {
            const mia = c.usuarioId === usuarioId;
            const puedeCambiar = mia || c.usuarioId === null;
            return (
              <FilaTabla key={c.id}>
                <CeldaTabla>{NOMBRE_PROVEEDOR[c.proveedor]}</CeldaTabla>
                <CeldaTabla>{c.alias}</CeldaTabla>
                <CeldaTabla>…{c.ultimos4}</CeldaTabla>
                <CeldaTabla>{c.usuarioId === null ? "Empresa" : mia ? "Tú" : (c.duenoNombre ?? "—")}</CeldaTabla>
                <CeldaTabla>
                  <Chip estado={c.activa ? "exito" : "neutro"}>{c.activa ? "Activa" : "Apagada"}</Chip>
                </CeldaTabla>
                <CeldaTabla>{fecha(c.ultimoUso)}</CeldaTabla>
                <CeldaTabla>
                  {puedeCambiar && (
                    <form action={cambiarEstadoClaveAction}>
                      <input type="hidden" name="claveId" value={c.id} />
                      <input type="hidden" name="activa" value={c.activa ? "0" : "1"} />
                      <Boton type="submit" variante={c.activa ? "peligro" : "secundario"} chico>
                        {c.activa ? "Apagar" : "Encender"}
                      </Boton>
                    </form>
                  )}
                </CeldaTabla>
              </FilaTabla>
            );
          })}
        </Tabla>
      )}
    </>
  );
}
