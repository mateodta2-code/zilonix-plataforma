import { redirect } from "next/navigation";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { normalizarParametro } from "@/lib/filtros-listado";
import { tienePermiso } from "@/lib/roles";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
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
  // Si pide una pestaña que su rol no puede abrir, pasa a la primera
  // permitida (esa sí está en `visibles`, así que no hay bucle).
  if (pedida && ["personas", "invitar", "roles"].includes(pedida) && !visibles.some((s) => s.id === pedida)) {
    redirect(`/panel/personas?seccion=${visibles[0].id}`);
  }
  const actual = visibles.find((s) => s.id === pedida)?.id ?? visibles[0].id;

  // Candado en la propia página para la pestaña activa; los Seccion* lo
  // vuelven a revalidar (defensa en profundidad).
  const [modulo, accion] = actual === "personas" ? (["personas", "consultar"] as const) : actual === "invitar" ? (["personas", "crear"] as const) : (["configuracion", "autorizar"] as const);
  try {
    await requierePermiso(usuario.id, empresa.id, modulo, accion);
  } catch (e) {
    if (!(e instanceof SinPermisoError)) throw e;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no puede ver esta sección de ${empresa.nombre}.`} />;
  }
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
