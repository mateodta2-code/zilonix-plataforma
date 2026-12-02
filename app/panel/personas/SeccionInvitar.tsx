import { permisosDeRolesPorNombre, plantillasQuePuedeDar } from "@/lib/roles";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { crearInvitacionAction } from "../invitar/actions";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tarjeta } from "@/components/marco/Tarjeta";
import styles from "./page.module.css";

// Sección «Invitar persona» (tarea 1.8): invitar es "crear" en "personas".
// Misma lógica que tenía /panel/invitar; la acción sigue en ../invitar/actions.
export async function SeccionInvitar({ usuarioId, empresa }: { usuarioId: string; empresa: { id: string; nombre: string } }) {
  let miMembresia;
  try {
    miMembresia = await requierePermiso(usuarioId, empresa.id, "personas", "crear");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol no puede invitar personas a ${empresa.nombre}.`} />;
  }

  // Issue #124 — solo se ofrecen los roles que esta persona puede dar
  // (crearInvitacionAction lo vuelve a comprobar en el servidor).
  const rolesQuePuedeDar = plantillasQuePuedeDar(miMembresia.permisos, await permisosDeRolesPorNombre(empresa.id));
  if (rolesQuePuedeDar.length === 0) {
    return <SinAcceso mensaje={`Tu rol (${miMembresia.rolNombre}) no tiene todos los permisos de ningún rol, así que no puede invitar a nadie.`} />;
  }

  return (
    <Tarjeta>
      <h2 className={styles.titulo}>Invitar a {empresa.nombre}</h2>
      <p className={styles.ayuda}>Se genera un link de un solo uso que vence en 7 días — nunca se comparte una contraseña.</p>
      <form action={crearInvitacionAction} className={styles.form}>
        <Campo etiqueta="Correo de la persona">
          <input type="email" name="email" required className="zx-control" />
        </Campo>
        <Campo etiqueta="Rol">
          <select name="rol" required className="zx-control">
            {rolesQuePuedeDar.map((nombre) => (
              <option key={nombre} value={nombre}>
                {nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Boton type="submit" className={styles.botonEnviar}>
          Generar invitación
        </Boton>
      </form>
    </Tarjeta>
  );
}
