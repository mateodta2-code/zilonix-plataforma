import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { normalizarParametro } from "@/lib/filtros-listado";
import { tienePermiso } from "@/lib/roles";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { Pestanas } from "@/components/marco/Pestanas";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { SeccionInvitar } from "./SeccionInvitar";
import { SeccionPersonas } from "./SeccionPersonas";
import { SeccionRoles } from "./SeccionRoles";
import styles from "./page.module.css";

type Seccion = "personas" | "invitar" | "roles";

// Panel único de Administración → Personas: miembros, invitar y roles en
// /panel/personas?seccion=personas|invitar|roles. /panel/invitar y
// /panel/roles redirigen aquí. Cada sección pide el mismo permiso que
// su pantalla de antes; solo se pintan las pestañas que la persona puede
// abrir y, si entra a una que no puede, pasa a la primera que sí.
export default async function PersonasPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { usuario, activa: empresa, rolNombre, permisos } = await obtenerContextoPanel();

  const visibles: { id: Seccion; etiqueta: string }[] = [
    ...(tienePermiso(permisos, "personas", "consultar") ? [{ id: "personas" as const, etiqueta: "Personas" }] : []),
    ...(tienePermiso(permisos, "personas", "crear") ? [{ id: "invitar" as const, etiqueta: "Invitar persona" }] : []),
    ...(tienePermiso(permisos, "configuracion", "autorizar") ? [{ id: "roles" as const, etiqueta: "Ajustar roles" }] : []),
  ];
  if (visibles.length === 0) {
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no puede ver las personas de ${empresa.nombre}.`} />;
  }

  const pedida = normalizarParametro(searchParams.seccion);
  const actual = visibles.find((s) => s.id === pedida)?.id ?? visibles[0].id;
  const error = normalizarParametro(searchParams.error);
  const ok = normalizarParametro(searchParams.ok);

  return (
    <>
      <EncabezadoPagina
        titulo={`Personas de ${empresa.nombre}`}
        descripcion="Quién está en la empresa, invitar a más personas y qué puede hacer cada rol."
      />
      <Pestanas pestanas={visibles.map((s) => ({ etiqueta: s.etiqueta, href: `/panel/personas?seccion=${s.id}`, activa: s.id === actual }))} />
      {error && <p className={styles.avisoError}>{error}</p>}
      {ok && <p className={styles.avisoExito}>{ok}</p>}

      {actual === "personas" && <SeccionPersonas usuarioId={usuario.id} empresa={empresa} rolNombre={rolNombre} permisos={permisos} />}
      {actual === "invitar" && <SeccionInvitar usuarioId={usuario.id} empresa={empresa} />}
      {actual === "roles" && <SeccionRoles usuarioId={usuario.id} empresa={empresa} />}
    </>
  );
}
