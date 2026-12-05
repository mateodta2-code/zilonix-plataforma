import Link from "next/link";
import { notFound } from "next/navigation";
import { listarAgentes } from "@/lib/agentes/db";
import { obtenerSesionConMensajes } from "@/lib/consejo/consultas";
import { esFallo, ETIQUETA_RONDA, extraerTareas } from "@/lib/consejo/reglas";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { esUuid } from "@/lib/validacion";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { AutoRefrescar } from "@/components/superadmin/AutoRefrescar";
import { BotonCopiar } from "../BotonCopiar";
import { enviarMensajeAction } from "../actions";

// Color de cada burbuja según la IA que habla (los tres del Consejo se distinguen de un vistazo).
const COLOR_PROVEEDOR: Record<string, string> = { anthropic: "#d97757", xai: "#4b5563", openai: "#10a37f" };
const EN_CURSO = ["abierta", "ronda_1", "ronda_2", "cierre"];

export default async function SesionConsejoPage({ params, searchParams }: { params: { id: string }; searchParams: { error?: string } }) {
  await requiereSesionSuperadmin();
  if (!esUuid(params.id)) notFound();
  const datos = await obtenerSesionConMensajes(params.id);
  if (!datos) notFound();
  const { sesion, mensajes } = datos;
  const debatiendo = EN_CURSO.includes(sesion.estado);
  const tareas = sesion.resumenFinal ? extraerTareas(sesion.resumenFinal) : null;

  // Quién todavía no respondió en la ronda actual (para mostrar «pensando…»).
  const ultimoHumano = [...mensajes].reverse().find((m) => m.ronda === 0);
  const desdeAhora = mensajes.filter((m) => !ultimoHumano || m.creadoTs >= ultimoHumano.creadoTs);
  const rondaActual = sesion.estado === "ronda_2" ? 2 : sesion.estado === "cierre" ? 3 : 1;
  const participantes = (await listarAgentes()).filter((a) => a.activo && (a.area === "consejo" || desdeAhora.some((m) => m.agenteId === a.id)));
  const pensando =
    debatiendo && rondaActual < 3
      ? participantes.filter((a) => !desdeAhora.some((m) => m.agenteId === a.id && m.ronda === rondaActual) && !(rondaActual === 2 && esFalloEnRonda1(desdeAhora, a.id)))
      : [];

  let rondaPrevia = -1;
  return (
    <>
      <AutoRefrescar activo={debatiendo} />
      <EncabezadoPagina titulo="Sesión del Consejo" descripcion={<Link href="/superadmin/consejo">← Todas las sesiones</Link>} />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}

      {sesion.resumenFinal && (
        <Tarjeta>
          <h2 style={{ marginTop: 0 }}>Cierre del Consejo</h2>
          <div style={{ whiteSpace: "pre-wrap" }}>{sesion.resumenFinal}</div>
          {tareas && (
            <div style={{ marginTop: 12 }}>
              <BotonCopiar texto={tareas} etiqueta="Copiar tareas" />
            </div>
          )}
        </Tarjeta>
      )}
      {sesion.estado === "error" && !sesion.resumenFinal && <p role="alert">La sesión terminó con error: revisa los mensajes de abajo. Puedes enviar otro mensaje para reintentar.</p>}

      <div style={{ display: "grid", gap: 10 }}>
        {mensajes.map((m) => {
          const separador = m.ronda !== rondaPrevia && m.ronda !== 0 ? ETIQUETA_RONDA[m.ronda] : null;
          rondaPrevia = m.ronda === 0 ? -1 : m.ronda;
          const fallo = esFallo(m.contenido);
          const color = m.autorTipo === "humano" ? "#2563eb" : (COLOR_PROVEEDOR[m.agenteProveedor ?? ""] ?? "#6b7280");
          return (
            <div key={m.id}>
              {separador && <div style={{ textAlign: "center", opacity: 0.6, fontSize: 12, margin: "10px 0 2px", textTransform: "uppercase", letterSpacing: 1 }}>{separador}</div>}
              <div style={{ borderLeft: `4px solid ${color}`, background: "rgba(127,127,127,0.08)", borderRadius: 8, padding: "10px 14px" }}>
                <div style={{ fontWeight: 600, color }}>
                  {m.autorTipo === "humano" ? `${m.usuarioNombre ?? "Socio"} (socio)` : (m.agenteNombre ?? "Agente")}
                  {m.ronda === 3 && " · cierre"}
                </div>
                <div style={{ whiteSpace: "pre-wrap", opacity: fallo ? 0.8 : 1 }}>{m.contenido}</div>
              </div>
            </div>
          );
        })}
        {pensando.map((a) => (
          <div key={a.id} style={{ borderLeft: `4px solid ${COLOR_PROVEEDOR[a.proveedor] ?? "#6b7280"}`, borderRadius: 8, padding: "8px 14px", opacity: 0.6 }}>
            {a.nombre} está pensando…
          </div>
        ))}
        {debatiendo && rondaActual === 3 && <div style={{ opacity: 0.6, padding: "8px 14px" }}>Redactando el cierre…</div>}
      </div>

      <Tarjeta>
        {debatiendo ? (
          <p style={{ margin: 0 }}>El Consejo está debatiendo. Cuando cierre podrás escribir otro mensaje.</p>
        ) : (
          <form action={enviarMensajeAction} style={{ display: "grid", gap: 10 }}>
            <input type="hidden" name="sesionId" value={sesion.id} />
            <Campo etiqueta="Otro mensaje para el Consejo en esta sesión">
              <textarea name="mensaje" required maxLength={2000} rows={3} className="zx-control" />
            </Campo>
            <div>
              <Boton type="submit">Enviar al Consejo</Boton>
            </div>
          </form>
        )}
      </Tarjeta>
    </>
  );
}

function esFalloEnRonda1(mensajes: { agenteId: string | null; ronda: number; contenido: string }[], agenteId: string): boolean {
  return mensajes.some((m) => m.agenteId === agenteId && m.ronda === 1 && esFallo(m.contenido));
}
