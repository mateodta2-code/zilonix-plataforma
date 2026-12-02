import { listarPersonas, opcionesDeRol, ROL_DUENO } from "@/lib/personas";
import { tienePermiso } from "@/lib/roles";
import { fechaHoraBogota } from "@/components/finanzas/formato";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { Chip } from "@/components/marco/Chip";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { FormConfirmar } from "@/components/superadmin/FormConfirmar";
import { cambiarRolAction, quitarAccesoAction } from "./actions";
import styles from "./page.module.css";

// Sección «Personas» del panel único (issue #370): miembros, invitaciones
// y cambio de rol. La entrada (personas.consultar) la valida page.tsx.
export async function SeccionPersonas({
  usuarioId,
  empresa,
  rolNombre,
  permisos,
}: {
  usuarioId: string;
  empresa: { id: string; nombre: string };
  rolNombre: string;
  permisos: { modulo: string; accion: string; alcance: string }[];
}) {
  const { miembros, invitaciones } = await listarPersonas(empresa.id, usuarioId, new Date());
  const puedeModificar = tienePermiso(permisos, "personas", "modificar");
  const puedeInvitar = tienePermiso(permisos, "personas", "crear");
  const soyDueno = rolNombre === ROL_DUENO;
  const opciones = puedeModificar ? (await opcionesDeRol(empresa.id, permisos)).filter((o) => o.puedeDar) : [];

  return (
    <>

      <Tarjeta className={styles.seccion}>
        <h2 className={styles.titulo}>Miembros ({miembros.length})</h2>
        <Tabla encabezados={["Persona", "Rol", "Desde", ...(puedeModificar ? ["Cambiar rol"] : []), ...(soyDueno ? ["Acceso"] : [])]}>
          {miembros.map((m) => {
            const esYo = m.usuarioId === usuarioId;
            const esDueno = m.rolNombre === ROL_DUENO;
            return (
              <FilaTabla key={m.membresiaId}>
                <CeldaTabla>
                  <strong>{m.nombre}</strong>
                  {esYo && <span className={styles.suave}> (tú)</span>}
                  <div className={styles.suave}>{m.email}</div>
                </CeldaTabla>
                <CeldaTabla>
                  <Chip estado={esDueno ? "exito" : "neutro"}>{m.rolNombre}</Chip>
                </CeldaTabla>
                <CeldaTabla>
                  <span className={styles.suave}>{fechaHoraBogota(m.desde)}</span>
                </CeldaTabla>
                {puedeModificar && (
                  <CeldaTabla>
                    {esYo || esDueno ? (
                      <span className={styles.suave}>{esYo ? "Tu propio rol no se cambia acá." : "El Dueño no se cambia acá."}</span>
                    ) : (
                      <form action={cambiarRolAction} className={styles.formRol}>
                        <input type="hidden" name="membresiaId" value={m.membresiaId} />
                        <select
                          name="rol"
                          defaultValue={opciones.find((o) => o.clave === `rol:${m.rolId}`)?.clave ?? ""}
                          className="zx-control"
                          aria-label={`Rol de ${m.nombre}`}
                        >
                          {!opciones.some((o) => o.clave === `rol:${m.rolId}`) && (
                            <option value="" disabled>
                              {m.rolNombre} (no lo puedes asignar)
                            </option>
                          )}
                          {opciones.map((o) => (
                            <option key={o.clave} value={o.clave}>
                              {o.nombre}
                            </option>
                          ))}
                        </select>
                        <Boton type="submit" variante="primario">
                          Cambiar
                        </Boton>
                      </form>
                    )}
                  </CeldaTabla>
                )}
                {soyDueno && (
                  <CeldaTabla>
                    {esYo || esDueno ? (
                      <span className={styles.suave}>—</span>
                    ) : (
                      <FormConfirmar
                        action={quitarAccesoAction}
                        mensaje={`¿Quitarle el acceso a ${m.nombre} (${m.email})? Ya no podrá entrar a ${empresa.nombre}. Si vuelve, hay que invitarla de nuevo.`}
                      >
                        <input type="hidden" name="membresiaId" value={m.membresiaId} />
                        <Boton type="submit" variante="peligro">
                          Quitar acceso
                        </Boton>
                      </FormConfirmar>
                    )}
                  </CeldaTabla>
                )}
              </FilaTabla>
            );
          })}
        </Tabla>
        {puedeModificar && (
          <p className={styles.ayuda}>
            Solo salen los roles que tu rol puede dar. El cambio queda en Actividad y se nota en el menú de esa persona al recargar la página.
          </p>
        )}
      </Tarjeta>

      <Tarjeta className={styles.seccion}>
        <h2 className={styles.titulo}>Invitaciones sin aceptar ({invitaciones.length})</h2>
        {invitaciones.length === 0 ? (
          <EstadoVacio>No hay invitaciones pendientes.</EstadoVacio>
        ) : (
          <Tabla encabezados={["Correo", "Rol ofrecido", "Vence", "Estado"]}>
            {invitaciones.map((i) => (
              <FilaTabla key={i.id}>
                <CeldaTabla>{i.email}</CeldaTabla>
                <CeldaTabla>{i.rolNombre}</CeldaTabla>
                <CeldaTabla>
                  <span className={styles.suave}>{fechaHoraBogota(i.expiraTs)}</span>
                </CeldaTabla>
                <CeldaTabla>
                  <Chip estado={i.estado === "pendiente" ? "aviso" : "peligro"}>{i.estado === "pendiente" ? "pendiente" : "vencida"}</Chip>
                </CeldaTabla>
              </FilaTabla>
            ))}
          </Tabla>
        )}
        <p className={styles.ayuda}>
          Una invitación vencida no se puede aceptar: invita de nuevo desde la pestaña «Invitar persona». Para cambiarle el rol a alguien que ya está, usa
          «Cambiar» arriba en vez de invitarlo otra vez.
        </p>
      </Tarjeta>

      {puedeInvitar && (
        <BotonLink href="/panel/personas?seccion=invitar" variante="primario">
          Invitar persona
        </BotonLink>
      )}
    </>
  );
}
