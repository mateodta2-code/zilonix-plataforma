import Link from "next/link";
import { listarAgentes } from "@/lib/agentes/db";
import { listarSesiones } from "@/lib/consejo/consultas";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip, type EstadoChip } from "@/components/marco/Chip";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { abrirSesionAction } from "./actions";

const COLOR: Record<string, EstadoChip> = { abierta: "aviso", ronda_1: "aviso", ronda_2: "aviso", cierre: "aviso", cerrada: "exito", error: "peligro" };
const ETIQUETA: Record<string, string> = { abierta: "Abierta", ronda_1: "Ronda 1", ronda_2: "Ronda 2", cierre: "Cerrando", cerrada: "Cerrada", error: "Con error" };
const hora = (d: Date) => d.toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function SuperadminConsejoPage({ searchParams }: { searchParams: { error?: string } }) {
  await requiereSesionSuperadmin();
  const [sesiones, agentes] = await Promise.all([listarSesiones(), listarAgentes()]);
  const consejo = agentes.filter((a) => a.area === "consejo" && a.activo);
  const posiblesInvitados = agentes.filter((a) => a.area !== "consejo" && a.activo);

  return (
    <>
      <EncabezadoPagina
        titulo="Consejo"
        descripcion="Stivenson (Claude), David (Grok) y Vilma (ChatGPT) debaten un tema en dos rondas y cierran con acuerdo, desacuerdos y ruta recomendada. Los socios tienen la última palabra."
      />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}

      <Tarjeta>
        {consejo.length === 0 ? (
          <p>
            No hay agentes activos en el Consejo. Ve a <Link href="/superadmin/agentes">Agentes</Link> y pulsa «Crear agentes semilla».
          </p>
        ) : (
          <form action={abrirSesionAction} style={{ display: "grid", gap: 12 }}>
            <p style={{ margin: 0, opacity: 0.75 }}>Participan: {consejo.map((a) => a.nombre).join(", ")}.</p>
            <Campo etiqueta="Tema o pregunta para el Consejo">
              <textarea name="tema" required maxLength={2000} rows={4} className="zx-control" placeholder="Ej.: ¿Qué debe estar listo antes del lanzamiento del 21 de diciembre?" />
            </Campo>
            {posiblesInvitados.length > 0 && (
              <fieldset style={{ border: "1px solid var(--borde, #ccc)", borderRadius: 8, padding: 10 }}>
                <legend>Invitar a la sesión (opcional)</legend>
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {posiblesInvitados.map((a) => (
                    <label key={a.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input type="checkbox" name="invitados" value={a.id} /> {a.nombre}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div>
              <Boton type="submit">Abrir sesión</Boton>
            </div>
          </form>
        )}
      </Tarjeta>

      {sesiones.length === 0 ? (
        <EstadoVacio>Todavía no hay sesiones del Consejo.</EstadoVacio>
      ) : (
        <Tabla encabezados={["Tema", "Estado", "Fecha"]}>
          {sesiones.map((s) => (
            <FilaTabla key={s.id}>
              <CeldaTabla>
                <Link href={`/superadmin/consejo/${s.id}`}>{s.tema.length > 140 ? `${s.tema.slice(0, 140)}…` : s.tema}</Link>
              </CeldaTabla>
              <CeldaTabla>
                <Chip estado={COLOR[s.estado] ?? "neutro"}>{ETIQUETA[s.estado] ?? s.estado}</Chip>
              </CeldaTabla>
              <CeldaTabla>{hora(s.creadoTs)}</CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}
    </>
  );
}
