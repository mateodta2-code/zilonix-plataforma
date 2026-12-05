import { notFound } from "next/navigation";
import { actualizarAgenteAction, restaurarPromptAction } from "../actions";
import { FormularioAgente } from "../FormularioAgente";
import { ProbarAgente } from "../ProbarAgente";
import { historialPrompt, obtenerAgente } from "@/lib/agentes/db";
import { listarClaves } from "@/lib/ia/claves";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { esUuid } from "@/lib/validacion";
import { Boton } from "@/components/marco/Boton";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { FormConfirmar } from "@/components/superadmin/FormConfirmar";

const hora = (d: Date) => d.toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function EditarAgentePage({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
  const { usuarioId } = await requiereSesionSuperadmin();
  if (!esUuid(params.id)) notFound();
  const agente = await obtenerAgente(params.id);
  if (!agente) notFound();
  const [versiones, claves] = await Promise.all([historialPrompt(agente.id), listarClaves()]);
  const misClaves = claves.filter((c) => c.usuarioId === usuarioId);

  return (
    <>
      <EncabezadoPagina titulo={agente.nombre} descripcion={`${agente.rol}. Los agentes no se borran: se apagan con «Activo».`} />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}
      {searchParams.ok && <p role="status">{searchParams.ok}</p>}

      <Tarjeta>
        <h2>Probar agente</h2>
        <p style={{ opacity: 0.75 }}>Manda un mensaje de prueba y muestra la respuesta. No se guarda en el Consejo.</p>
        <ProbarAgente agenteId={agente.id} />
      </Tarjeta>

      <Tarjeta>
        <FormularioAgente action={actualizarAgenteAction} agente={agente} misClaves={misClaves} textoBoton="Guardar cambios" />
      </Tarjeta>

      <h2>Versiones del prompt</h2>
      <Tabla encabezados={["Fecha", "Inicio del prompt", ""]}>
        {versiones.map((v, i) => (
          <FilaTabla key={v.id}>
            <CeldaTabla>{hora(v.creadoTs)}</CeldaTabla>
            <CeldaTabla>
              {v.promptSistema.slice(0, 160)}
              {v.promptSistema.length > 160 ? "…" : ""}
            </CeldaTabla>
            <CeldaTabla>
              {i === 0 ? (
                "Actual"
              ) : (
                <FormConfirmar action={restaurarPromptAction} mensaje="¿Restaurar esta versión del prompt? La actual queda en el historial.">
                  <input type="hidden" name="agenteId" value={agente.id} />
                  <input type="hidden" name="versionId" value={v.id} />
                  <Boton type="submit" variante="secundario" chico>
                    Restaurar
                  </Boton>
                </FormConfirmar>
              )}
            </CeldaTabla>
          </FilaTabla>
        ))}
      </Tabla>
    </>
  );
}
