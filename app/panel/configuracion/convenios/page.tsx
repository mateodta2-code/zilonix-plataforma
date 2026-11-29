import Link from "next/link";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { listarBodegasPublicas, listarConvenios } from "@/lib/convenios/bodegas";
import { listarDespachosConvenioComoDuena } from "@/lib/convenios/despachos";
import { ETIQUETA_ESTADO_CONVENIO, transicionesPermitidas, type EstadoConvenio } from "@/lib/convenios/reglas";
import { tienePermiso } from "@/lib/roles";
import { decidirConvenioAction, solicitarConvenioAction } from "../actions";
import { Boton } from "@/components/marco/Boton";
import { Chip, type EstadoChip } from "@/components/marco/Chip";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { AvisosUrl } from "@/components/inventario/Avisos";
import { PestanasConfiguracion } from "@/components/convenios/PestanasConfiguracion";
import styles from "../../inventario/inventario.module.css";

const COLOR_ESTADO: Record<EstadoConvenio, EstadoChip> = { pendiente: "advertencia", activo: "exito", pausado: "neutro", rechazado: "peligro", revocado: "peligro" };
const ETIQUETA_ACCION: Record<string, string> = { activo: "Aprobar", rechazado: "Rechazar", pausado: "Pausar", revocado: "Revocar" };

// Administración → Configuración → Convenios (28-nov). Como dueña: solicitudes
// de otros vendedores y vendedores con convenio. Como vendedora: los convenios
// que pediste y las bodegas públicas disponibles (con sus productos).
export default async function ConfiguracionConveniosPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { usuario, activa, permisos, rolNombre } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, activa.id, "configuracion", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no tiene acceso a esta pantalla.`} />;
  }
  const puedeDecidir = tienePermiso(permisos, "configuracion", "autorizar");
  const [convenios, publicas, despachos] = await Promise.all([
    listarConvenios(activa.id),
    listarBodegasPublicas(activa.id),
    listarDespachosConvenioComoDuena(activa.id, {}, 500),
  ]);
  const conteoDespachos = new Map<string, number>();
  for (const d of despachos) conteoDespachos.set(d.convenioId, (conteoDespachos.get(d.convenioId) ?? 0) + 1);
  const yaTiene = new Map(convenios.comoVendedora.map((c) => [c.bodegaId, c]));
  const pendientes = convenios.comoDuena.filter((c) => c.estado === "pendiente");
  const resto = convenios.comoDuena.filter((c) => c.estado !== "pendiente");

  return (
    <>
      <EncabezadoPagina titulo="Configuración" descripcion="Convenios para vender desde la bodega de otra empresa, o para que otros vendan desde la tuya." />
      <PestanasConfiguracion activa="convenios" />
      <AvisosUrl searchParams={searchParams} />

      <Tarjeta>
        <h2>Solicitudes pendientes</h2>
        {pendientes.length === 0 ? (
          <EstadoVacio>No tienes solicitudes pendientes.</EstadoVacio>
        ) : (
          pendientes.map((c) => (
            <form key={c.id} action={decidirConvenioAction} className={styles.filaForm}>
              <input type="hidden" name="convenioId" value={c.id} />
              <p>
                <strong>{c.vendedoraNombre}</strong> pide vender desde <strong>{c.bodegaNombre}</strong> · {c.creadoTs.toLocaleDateString("es-CO", { timeZone: "America/Bogota" })}
              </p>
              {puedeDecidir &&
                transicionesPermitidas("pendiente").map((e) => (
                  <Boton key={e} type="submit" name="estado" value={e} variante={e === "activo" ? "primario" : "secundario"}>
                    {ETIQUETA_ACCION[e]}
                  </Boton>
                ))}
            </form>
          ))
        )}
      </Tarjeta>

      <div style={{ height: 16 }} />
      <Tarjeta>
        <h2>Vendedores con convenio en mis bodegas</h2>
        {resto.length === 0 ? (
          <EstadoVacio>Aún nadie vende desde tus bodegas. Haz pública una bodega en la pestaña Bodegas.</EstadoVacio>
        ) : (
          resto.map((c) => (
            <form key={c.id} action={decidirConvenioAction} className={styles.filaForm}>
              <input type="hidden" name="convenioId" value={c.id} />
              <p>
                <strong>{c.vendedoraNombre}</strong> · {c.bodegaNombre} <Chip estado={COLOR_ESTADO[c.estado as EstadoConvenio]}>{ETIQUETA_ESTADO_CONVENIO[c.estado as EstadoConvenio]}</Chip>
                <span className={styles.detalle}> · {conteoDespachos.get(c.id) ?? 0} despacho(s)</span>
              </p>
              {puedeDecidir &&
                transicionesPermitidas(c.estado as EstadoConvenio).map((e) => (
                  <Boton key={e} type="submit" name="estado" value={e} variante={e === "revocado" ? "peligro" : "secundario"}>
                    {e === "activo" ? "Reactivar" : ETIQUETA_ACCION[e]}
                  </Boton>
                ))}
            </form>
          ))
        )}
      </Tarjeta>

      <div style={{ height: 16 }} />
      <Tarjeta>
        <h2>Bodegas disponibles de otras empresas</h2>
        {publicas.length === 0 ? (
          <EstadoVacio>Ninguna empresa tiene bodegas públicas por ahora.</EstadoVacio>
        ) : (
          publicas.map((b) => {
            const c = yaTiene.get(b.bodegaId);
            const puedePedir = puedeDecidir && (!c || c.estado === "rechazado" || c.estado === "revocado");
            return (
              <form key={b.bodegaId} action={solicitarConvenioAction} className={styles.filaForm}>
                <input type="hidden" name="bodegaId" value={b.bodegaId} />
                <p>
                  <strong>{b.nombre}</strong> · de {b.duenaNombre} · {b.ciudad ?? "Sin ciudad"} · {b.productos} producto(s) con stock{" "}
                  {c && <Chip estado={COLOR_ESTADO[c.estado as EstadoConvenio]}>{ETIQUETA_ESTADO_CONVENIO[c.estado as EstadoConvenio]}</Chip>}
                </p>
                <Link href={`/panel/configuracion/convenios/${b.bodegaId}`}>Ver productos</Link>
                {puedePedir && <Boton type="submit">{c ? "Volver a pedir convenio" : "Pedir convenio"}</Boton>}
              </form>
            );
          })
        )}
      </Tarjeta>
    </>
  );
}
