import { listarAccionesSuperadmin, requiereSesionSuperadmin } from "@/lib/superadmin";
import { listarActividadNocturna, listarAlertasSeguridad, listarBloqueadosClerk, registrarVistaSeguridad } from "@/lib/superadmin-seguridad";
import { BLOQUEO_MINUTOS, REGLAS_FRENO, type ReglaFreno } from "@/lib/seguridad/reglas-freno";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { RejillaKpi } from "@/components/marco/RejillaKpi";
import { TarjetaKpi } from "@/components/marco/TarjetaKpi";
import { Tabla, FilaTabla, CeldaTabla } from "@/components/marco/Tabla";
import { Chip } from "@/components/marco/Chip";

// Seguridad (28-nov) — pedido del usuario: que el sistema NO DEJE y avise
// cuando alguien que entró hace algo inusual, y que diga QUIÉN fue.
// EXCEPCIÓN A D8 aprobada por el usuario y Mateo el 28-nov solo para esta
// pantalla: nombre, correo y rol de la persona; nunca datos de negocio.
// Cada visita queda en la auditoría.
const hora = (d: Date) => d.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" });
const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;
const REGLAS = Object.entries(REGLAS_FRENO) as [ReglaFreno, (typeof REGLAS_FRENO)[ReglaFreno]][];

export default async function SuperadminSeguridadPage() {
  const { usuarioId } = await requiereSesionSuperadmin();
  await registrarVistaSeguridad(usuarioId);
  const [alertas, nocturna, bloqueados, accionesEquipo] = await Promise.all([
    listarAlertasSeguridad(100),
    listarActividadNocturna(7),
    listarBloqueadosClerk(),
    listarAccionesSuperadmin(200),
  ]);
  const ahora = Date.now();
  const frenosSemana = alertas.filter((a) => ahora - a.ts.getTime() < SIETE_DIAS_MS).length;
  const vistasEquipo = accionesEquipo.filter((a) => a.accion === "ver_detalle_superadmin");

  return (
    <>
      <EncabezadoPagina
        titulo="Seguridad"
        descripcion={`Comportamientos inusuales dentro de Zilonix. El sistema frena ${BLOQUEO_MINUTOS} minutos a quien pasa un límite y lo deja anotado aquí con su nombre. Se ve quién fue solo en esta pantalla (excepción de seguridad) y cada visita queda en la auditoría.`}
      />

      <RejillaKpi>
        <TarjetaKpi titulo="Frenos (7 días)" valor={frenosSemana} detalle={["Personas frenadas por pasar un límite"]} />
        <TarjetaKpi titulo="Actividad de madrugada" valor={nocturna.length} detalle={["Personas con cambios entre 00:00 y 05:00 (7 días)"]} />
        <TarjetaKpi
          titulo="Bloqueados en Clerk"
          valor={bloqueados === null ? undefined : bloqueados.length}
          textoVacio="Clerk no respondió"
          detalle={["Por muchos intentos fallidos de contraseña"]}
        />
        <TarjetaKpi titulo="Equipo superadmin" valor={vistasEquipo.length} detalle={["Veces que abrió el detalle de una empresa"]} />
      </RejillaKpi>

      <h2 style={{ fontSize: 15, margin: "24px 0 8px" }}>Personas frenadas</h2>
      {alertas.length === 0 ? (
        <EstadoVacio>Nadie ha sido frenado todavía.</EstadoVacio>
      ) : (
        <Tabla encabezados={["Cuándo", "Persona", "Correo", "Rol", "Empresa", "Qué hizo"]} scroll>
          {alertas.map((a, i) => (
            <FilaTabla key={`${a.ts.toISOString()}-${i}`}>
              <CeldaTabla>{hora(a.ts)}</CeldaTabla>
              <CeldaTabla>
                <strong>{a.persona}</strong>
              </CeldaTabla>
              <CeldaTabla>{a.email}</CeldaTabla>
              <CeldaTabla>{a.rol ?? "—"}</CeldaTabla>
              <CeldaTabla>{a.empresa ?? "—"}</CeldaTabla>
              <CeldaTabla>
                <Chip estado="peligro">{a.titulo}</Chip>
                {a.detalle && <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>{a.detalle}</div>}
              </CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}

      <h2 style={{ fontSize: 15, margin: "24px 0 8px" }}>Actividad de madrugada (últimos 7 días)</h2>
      <p style={{ fontSize: 12.5, opacity: 0.8, margin: "0 0 8px" }}>No se frena (hay quien trabaja de noche), pero conviene revisar si no es normal para esa persona.</p>
      {nocturna.length === 0 ? (
        <EstadoVacio>Nadie hizo cambios de madrugada esta semana.</EstadoVacio>
      ) : (
        <Tabla encabezados={["Persona", "Correo", "Rol", "Empresa", "Cambios", "Último"]}>
          {nocturna.map((n, i) => (
            <FilaTabla key={`${n.email}-${n.empresa}-${i}`}>
              <CeldaTabla>
                <strong>{n.persona}</strong>
              </CeldaTabla>
              <CeldaTabla>{n.email}</CeldaTabla>
              <CeldaTabla>{n.rol ?? "—"}</CeldaTabla>
              <CeldaTabla>{n.empresa}</CeldaTabla>
              <CeldaTabla numerica>{n.acciones}</CeldaTabla>
              <CeldaTabla>{hora(n.ultima)}</CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}

      <h2 style={{ fontSize: 15, margin: "24px 0 8px" }}>Bloqueados por intentos fallidos (Clerk)</h2>
      {bloqueados === null ? (
        <EstadoVacio>No se pudo consultar Clerk ahora. Recarga en un momento.</EstadoVacio>
      ) : bloqueados.length === 0 ? (
        <EstadoVacio>Ninguna cuenta está bloqueada.</EstadoVacio>
      ) : (
        <Tabla encabezados={["Persona", "Correo"]}>
          {bloqueados.map((b) => (
            <FilaTabla key={b.email}>
              <CeldaTabla>
                <strong>{b.persona}</strong>
              </CeldaTabla>
              <CeldaTabla>{b.email}</CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}

      <h2 style={{ fontSize: 15, margin: "24px 0 8px" }}>El equipo superadmin abrió el detalle de una empresa</h2>
      {vistasEquipo.length === 0 ? (
        <EstadoVacio>Nadie del equipo superadmin ha abierto el detalle de una empresa.</EstadoVacio>
      ) : (
        <Tabla encabezados={["Cuándo", "Empresa", "Motivo"]}>
          {vistasEquipo.map((v, i) => (
            <FilaTabla key={`${v.ts.toISOString()}-${i}`}>
              <CeldaTabla>{hora(v.ts)}</CeldaTabla>
              <CeldaTabla>{v.empresaNombre ?? "—"}</CeldaTabla>
              <CeldaTabla>{v.detalle ?? "—"}</CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}

      <h2 style={{ fontSize: 15, margin: "24px 0 8px" }}>Reglas del freno</h2>
      <Tabla encabezados={["Regla", "Límite", "Qué ve la persona frenada"]}>
        {REGLAS.map(([clave, r]) => (
          <FilaTabla key={clave}>
            <CeldaTabla>
              <strong>{r.titulo}</strong>
            </CeldaTabla>
            <CeldaTabla>
              {r.limite} en {r.ventanaMinutos >= 60 ? `${r.ventanaMinutos / 60} h` : `${r.ventanaMinutos} min`}
            </CeldaTabla>
            <CeldaTabla>{r.mensaje}</CeldaTabla>
          </FilaTabla>
        ))}
      </Tabla>
    </>
  );
}
