import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { listarBodegas, TIPOS_BODEGA } from "@/lib/inventario/bodegas";
import { listarConvenios } from "@/lib/convenios/bodegas";
import { puedeSerPublica } from "@/lib/convenios/reglas";
import { tienePermiso } from "@/lib/roles";
import { cambiarVisibilidadAction, crearBodegaConfiguracionAction } from "../actions";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { AvisosUrl } from "@/components/inventario/Avisos";
import { SeccionConvenios } from "@/components/convenios/SeccionConvenios";
import { PestanasConfiguracion } from "@/components/convenios/PestanasConfiguracion";
import styles from "../../inventario/inventario.module.css";

// Administración → Configuración → Bodegas (28-nov). Cada empresa crea sus
// bodegas y decide si son privadas (solo ella) o públicas (otros vendedores
// pueden pedir convenio). Una bodega no se borra: se desactiva en Productos.
export default async function ConfiguracionBodegasPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { usuario, activa, permisos, rolNombre } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, activa.id, "configuracion", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no tiene acceso a esta pantalla.`} />;
  }
  const puedeCrear = tienePermiso(permisos, "inventario", "crear");
  const puedeEditar = tienePermiso(permisos, "inventario", "modificar");
  const [lista, convenios] = await Promise.all([listarBodegas(activa.id), listarConvenios(activa.id)]);
  const etiquetaTipo = new Map(TIPOS_BODEGA.map((t) => [t.valor, t.etiqueta]));
  const porBodega = new Map<string, { activos: number; pendientes: number }>();
  for (const c of convenios.comoDuena) {
    const x = porBodega.get(c.bodegaId) ?? { activos: 0, pendientes: 0 };
    if (c.estado === "activo") x.activos += 1;
    if (c.estado === "pendiente") x.pendientes += 1;
    porBodega.set(c.bodegaId, x);
  }

  return (
    <>
      <EncabezadoPagina titulo="Configuración" descripcion="Tus bodegas (privadas o públicas) y, más abajo, tus convenios con otras empresas." />
      <PestanasConfiguracion activa="bodegas" />
      <AvisosUrl searchParams={searchParams} />

      {puedeCrear && (
        <Tarjeta>
          <h2>Crear bodega</h2>
          <form action={crearBodegaConfiguracionAction} className={styles.filaForm}>
            <Campo etiqueta="Nombre">
              <input name="nombre" required maxLength={80} className="zx-control" />
            </Campo>
            <Campo etiqueta="Tipo">
              <select name="tipo" defaultValue="propia" className="zx-control">
                {TIPOS_BODEGA.map((t) => (
                  <option key={t.valor} value={t.valor}>
                    {t.etiqueta}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Ciudad">
              <input name="ciudad" maxLength={80} className="zx-control" />
            </Campo>
            <Campo etiqueta="Visibilidad">
              <select name="visibilidad" defaultValue="privada" className="zx-control">
                <option value="privada">Privada (solo mi empresa)</option>
                <option value="publica">Pública (otros pueden pedir convenio)</option>
              </select>
            </Campo>
            <Boton type="submit">Crear bodega</Boton>
          </form>
          <p className={styles.detalle}>Solo una bodega propia puede ser pública. Full y las de terceros solo indican de dónde sale el producto.</p>
        </Tarjeta>
      )}

      <div style={{ height: 16 }} />

      {lista.length === 0 ? (
        <EstadoVacio>Todavía no tienes bodegas. Crea la primera para empezar.</EstadoVacio>
      ) : (
        lista.map((b) => {
          const c = porBodega.get(b.id);
          return (
            <Tarjeta key={b.id}>
              <h2>
                {b.nombre} <Chip estado={b.visibilidad === "publica" ? "exito" : "neutro"}>{b.visibilidad === "publica" ? "Pública" : "Privada"}</Chip>{" "}
                <Chip>{etiquetaTipo.get(b.tipo) ?? b.tipo}</Chip> {!b.activa && <Chip estado="advertencia">Desactivada</Chip>}
              </h2>
              <p className={styles.detalle}>
                {b.ciudad ?? "Sin ciudad"}
                {b.visibilidad === "publica" ? ` · ${c?.activos ?? 0} convenio(s) activo(s) · ${c?.pendientes ?? 0} solicitud(es) pendiente(s)` : ""}
              </p>
              {puedeEditar && (
                <form action={cambiarVisibilidadAction} className={styles.filaForm}>
                  <input type="hidden" name="bodegaId" value={b.id} />
                  <Campo etiqueta="Ciudad">
                    <input name="ciudad" defaultValue={b.ciudad ?? ""} maxLength={80} className="zx-control" />
                  </Campo>
                  <Campo etiqueta="Visibilidad">
                    <select name="visibilidad" defaultValue={b.visibilidad} className="zx-control">
                      <option value="privada">Privada</option>
                      <option value="publica" disabled={!puedeSerPublica(b.tipo)}>
                        Pública
                      </option>
                    </select>
                  </Campo>
                  <Boton type="submit">Guardar</Boton>
                </form>
              )}
            </Tarjeta>
          );
        })
      )}

      <SeccionConvenios empresaId={activa.id} usuarioId={usuario.id} puedeDecidir={tienePermiso(permisos, "configuracion", "autorizar")} />
    </>
  );
}
