import Link from "next/link";
import { listarRolesDeEmpresa } from "@/lib/roles";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { ListaFilas, FilaLista } from "@/components/marco/ListaFilas";
import { SinAcceso } from "@/components/marco/SinAcceso";
import styles from "./page.module.css";

// Sección «Ajustar roles» (tarea 1.8): "autorizar" en "configuracion".
// El detalle sigue en /panel/roles/[rolId].
export async function SeccionRoles({ usuarioId, empresa }: { usuarioId: string; empresa: { id: string; nombre: string } }) {
  try {
    await requierePermiso(usuarioId, empresa.id, "configuracion", "autorizar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol no puede ajustar los roles de ${empresa.nombre}.`} />;
  }

  const roles = await listarRolesDeEmpresa(empresa.id);

  return (
    <ListaFilas>
      {roles.map((rol) => (
        <FilaLista key={rol.id}>
          <div className={styles.filaRol}>
            <span>
              {rol.nombre}
              <span className={styles.conteoPermisos}>
                {rol.permisos.length} permiso{rol.permisos.length === 1 ? "" : "s"}
              </span>
            </span>
            {rol.nombre === "Dueño" ? (
              <span className={styles.siempreTodo}>Siempre todo</span>
            ) : (
              <Link href={`/panel/roles/${rol.id}`} className={styles.ajustar}>
                Ajustar →
              </Link>
            )}
          </div>
        </FilaLista>
      ))}
    </ListaFilas>
  );
}
