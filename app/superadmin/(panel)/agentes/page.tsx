import Link from "next/link";
import { listarAgentes } from "@/lib/agentes/db";
import { ultimasEjecuciones } from "@/lib/agentes/ejecuciones";
import { ETIQUETA_AREA, ETIQUETA_PERMISOS, type Area, type Permisos } from "@/lib/agentes/reglas";
import { NOMBRE_PROVEEDOR, type Proveedor } from "@/lib/ia/adaptadores";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { Chip } from "@/components/marco/Chip";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { sembrarAgentesAction } from "./actions";

export default async function SuperadminAgentesPage({ searchParams }: { searchParams: { error?: string; ok?: string } }) {
  await requiereSesionSuperadmin();
  const [agentes, ejecuciones] = await Promise.all([listarAgentes(), ultimasEjecuciones()]);

  return (
    <>
      <EncabezadoPagina
        titulo="Agentes"
        descripcion="Los agentes de IA de Zilonix: qué IA usan, su prompt, sus herramientas y sus permisos. Se crean, editan y apagan aquí, sin tocar código."
        accion={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <BotonLink href="/superadmin/agentes/claves" variante="secundario">
              Mis claves de IA
            </BotonLink>
            <BotonLink href="/superadmin/agentes/nuevo">Nuevo agente</BotonLink>
          </div>
        }
      />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}
      {searchParams.ok && <p role="status">{searchParams.ok}</p>}

      <Tarjeta>
        <form action={sembrarAgentesAction} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span>
            Agentes semilla: Stivenson, David y Vilma (Consejo), Guardián del código, Guardián de accesos y datos, Vigilante y Pablo. Si ya existen, no se tocan.
          </span>
          <Boton type="submit" variante="secundario">
            Crear agentes semilla
          </Boton>
        </form>
      </Tarjeta>

      {agentes.length === 0 ? (
        <EstadoVacio>Todavía no hay agentes. Pulsa «Crear agentes semilla» para empezar.</EstadoVacio>
      ) : (
        <Tabla encabezados={["Nombre", "Área", "IA", "Modelo", "Permisos", "Estado", "Activo", "Costo del mes"]}>
          {agentes.map((a) => {
            const ejec = ejecuciones.get(a.id);
            return (
              <FilaTabla key={a.id}>
                <CeldaTabla>
                  <Link href={`/superadmin/agentes/${a.id}`}>{a.nombre}</Link>
                  <div style={{ opacity: 0.7, fontSize: 12 }}>{a.rol}</div>
                </CeldaTabla>
                <CeldaTabla>{ETIQUETA_AREA[a.area as Area] ?? a.area}</CeldaTabla>
                <CeldaTabla>
                  {NOMBRE_PROVEEDOR[a.proveedor as Proveedor] ?? a.proveedor}
                  {a.origenClave === "personal" && <Chip estado="aviso">clave personal</Chip>}
                </CeldaTabla>
                <CeldaTabla>{a.modelo}</CeldaTabla>
                <CeldaTabla>{ETIQUETA_PERMISOS[a.permisos as Permisos] ?? a.permisos}</CeldaTabla>
                <CeldaTabla>
                  {ejec ? <Chip estado={ejec.estado === "error" ? "peligro" : ejec.estado === "terminado" ? "neutro" : "exito"}>{ejec.estado.replace(/_/g, " ")}</Chip> : "—"}
                </CeldaTabla>
                <CeldaTabla>
                  <Chip estado={a.activo ? "exito" : "neutro"}>{a.activo ? "Activo" : "Apagado"}</Chip>
                </CeldaTabla>
                <CeldaTabla>USD {a.costoMesUsd.toFixed(2)}</CeldaTabla>
              </FilaTabla>
            );
          })}
        </Tabla>
      )}
    </>
  );
}
