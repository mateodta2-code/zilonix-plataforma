import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import Link from "next/link";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerMiMembresia } from "@/lib/membresias";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { normalizarParametro, normalizarTextoBusqueda } from "@/lib/filtros-listado";
import { contarEnMaestraSinInventario, listarPublicacionesSinSkuFiltradas, listarSkus } from "@/lib/ml/sku";
import { actualizarSkuDesdeMlAction, vincularAction } from "./actions";
import { AvisosUrl } from "@/components/inventario/Avisos";
import { contarSkuSinLeer, motivoErrorSkuMl, resumirErroresSkuMl } from "@/lib/ml/sku-publicacion";
import { BotonActualizarSku } from "./BotonActualizarSku";
import { Boton, BotonLink, clasesBoton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { previsualizarCombos } from "@/lib/ml/sku-combo-aplicar";
import { VistaPreviaCombos } from "./VistaPreviaCombos";
import styles from "./page.module.css";

type FiltrosNormalizados = { q?: string; orden?: string };

const TAMANO_PAGINA_SIN_VINCULAR = 25;

// "Anterior"/"Siguiente" preservan el resto de los filtros de la URL y
// solo cambian ?pagina= — mismo criterio que /panel/pedidos.
function hrefConPagina(filtros: FiltrosNormalizados, pagina: number): string {
  const params = new URLSearchParams();
  if (filtros.q) params.set("q", filtros.q);
  if (filtros.orden) params.set("orden", filtros.orden);
  if (pagina > 1) params.set("pagina", String(pagina));
  const qs = params.toString();
  return qs ? `/panel/sku/sin-vincular?${qs}` : "/panel/sku/sin-vincular";
}

// Tarea 2.6 / issue "tabla completa de SKU" — pantalla que pide el
// criterio de "listo": "ninguna publicación de Mateo queda sin SKU".
// Búsqueda por título o por el id de publicación de Mercado Libre,
// orden y paginación de 25 — sin filtro de estado: publicaciones no
// tiene ningún campo categórico real aparte de skuId (que acá siempre
// es null, por definición de esta pantalla). El <select> de "Elegir
// SKU…" sigue usando listarSkus() completo (sin paginar): necesita
// TODO el catálogo para elegir, no una página de 25.
//
// Issue #128 — «sin vincular» ya no es solo sku_id null: una publicación
// cuyo SKU de ML está en la maestra cuenta como vinculada (dropshipping,
// JCR). Cada fila dice por qué sigue sin vincular y enlaza a la maestra.
// El selector «Enlazar» al inventario solo aparece si hay SKU vigentes.
export default async function PublicacionesSinSkuPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) redirect("/crear-empresa");

  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return (
      <SinAcceso mensaje={`Tu rol (${(await obtenerMiMembresia(usuario.id, empresa.id))?.rolNombre ?? "sin rol"}) no puede enlazar SKUs.`} volverHref="/panel/sku" volverTexto="Volver" />
    );
  }

  const filtros: FiltrosNormalizados = {
    q: normalizarParametro(searchParams.q),
    orden: normalizarParametro(searchParams.orden),
  };
  const [resultado, skus, enMaestraSinInventario, skuSinLeer, erroresSku] = await Promise.all([
    listarPublicacionesSinSkuFiltradas(empresa.id, { busqueda: filtros.q, orden: filtros.orden, pagina: normalizarParametro(searchParams.pagina) }),
    listarSkus(empresa.id),
    contarEnMaestraSinInventario(empresa.id),
    contarSkuSinLeer(empresa.id),
    resumirErroresSkuMl(empresa.id),
  ]);
  // Issue #128 — «Vincular combos» abre la vista previa con ?combos=1 (solo lee).
  // Solo si la empresa lleva inventario (algún SKU vigente; mismo criterio
  // que contarEnMaestraSinInventario): sin inventario el combo ya cuenta
  // como vinculado por la maestra y no hay nada que enlazar.
  const llevaInventario = skus.length > 0;
  const verCombos = llevaInventario && normalizarParametro(searchParams.combos) === "1";
  const vistaCombos = verCombos ? await previsualizarCombos(empresa.id) : null;

  const hayFiltrosActivos = Boolean(normalizarTextoBusqueda(filtros.q) || filtros.orden);
  const desdeFila = (resultado.pagina - 1) * TAMANO_PAGINA_SIN_VINCULAR + 1;
  const hastaFila = Math.min(resultado.pagina * TAMANO_PAGINA_SIN_VINCULAR, resultado.total);

  return (
    <>
      <EncabezadoPagina
        titulo="Publicaciones sin vincular"
        descripcion="Una publicación queda vinculada si está enlazada a tu inventario o si su SKU de Mercado Libre está en la tabla maestra."
        accion={
          <div className={styles.accionesEncabezado}>
            {llevaInventario && (
              <BotonLink href="/panel/sku/sin-vincular?combos=1" variante="secundario">
                Vincular combos
              </BotonLink>
            )}
            <form action={actualizarSkuDesdeMlAction}>
              <BotonActualizarSku texto={skuSinLeer > 0 ? `Seguir leyendo (quedan ${skuSinLeer})` : "Actualizar SKU desde ML"} />
            </form>
          </div>
        }
      />
      <AvisosUrl searchParams={searchParams} />

      {vistaCombos && <VistaPreviaCombos vista={vistaCombos} />}

      {erroresSku.length > 0 && (
        <div className={styles.resumenErroresSku} role="status">
          <p className={styles.tituloResumenErrores}>Errores al leer el SKU desde Mercado Libre</p>
          <ul>
            {erroresSku.map((e) => (
              <li key={e.codigo}>
                {e.total} {e.total === 1 ? "publicación" : "publicaciones"}: {motivoErrorSkuMl(e.codigo)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {enMaestraSinInventario > 0 && (
        <p className={styles.avisoInventario}>
          {enMaestraSinInventario === 1
            ? "1 publicación está en la maestra pero no enlazada al inventario."
            : `${enMaestraSinInventario} publicaciones están en la maestra pero no enlazadas al inventario.`}
        </p>
      )}

      <form method="get" className={styles.filtros}>
        <Campo etiqueta="Buscar">
          <input
            type="search"
            name="q"
            defaultValue={filtros.q ?? ""}
            placeholder="Título o id de publicación"
            className={`zx-control ${styles.campoBusqueda}`}
          />
        </Campo>
        <Campo etiqueta="Ordenar por">
          <select name="orden" defaultValue={filtros.orden ?? "importado_desc"} className="zx-control">
            <option value="importado_desc">Más recientes primero</option>
            <option value="importado_asc">Más antiguas primero</option>
            <option value="titulo_asc">Título (A-Z)</option>
            <option value="titulo_desc">Título (Z-A)</option>
          </select>
        </Campo>
        <div className={styles.accionesFiltro}>
          <Boton type="submit">
            Filtrar
          </Boton>
          {hayFiltrosActivos && (
            <BotonLink href="/panel/sku/sin-vincular" variante="fantasma">
              Limpiar filtros
            </BotonLink>
          )}
        </div>
      </form>

      {resultado.total === 0 ? (
        <EstadoVacio>
          {hayFiltrosActivos ? (
            <span className={styles.vacioConAccion}>
              Ninguna publicación coincide con esos filtros.
              <BotonLink href="/panel/sku/sin-vincular" variante="fantasma">
                Limpiar filtros
              </BotonLink>
            </span>
          ) : (
            "Todas las publicaciones están vinculadas."
          )}
        </EstadoVacio>
      ) : (
        <>
          <Tabla encabezados={["Publicación", "Motivo", "Precio", "Stock", ""]}>
            {resultado.publicaciones.map((publicacion) => (
              <FilaTabla key={publicacion.id}>
                <CeldaTabla>
                  {publicacion.titulo}
                  <span className={styles.idExterno}> · #{publicacion.publicacionIdExterno}</span>
                </CeldaTabla>
                <CeldaTabla>
                  <span className={styles.motivo}>{publicacion.motivo}</span>
                </CeldaTabla>
                <CeldaTabla>${publicacion.precio}</CeldaTabla>
                <CeldaTabla>{publicacion.stock}</CeldaTabla>
                <CeldaTabla>
                  <Link href="/panel/finanzas/maestra-sku" className={styles.enlaceMaestra}>
                    Agregar SKU a la maestra
                  </Link>
                  {skus.length > 0 && (
                  <form action={vincularAction} className={styles.form}>
                    <input type="hidden" name="publicacionId" value={publicacion.id} />
                    <select name="skuId" required className={`zx-control ${styles.select}`}>
                      <option value="">Elegir SKU…</option>
                      {skus.map((sku) => (
                        <option key={sku.id} value={sku.id}>
                          {sku.codigo} — {sku.nombre}
                        </option>
                      ))}
                    </select>
                    <Boton type="submit">
                      Enlazar
                    </Boton>
                  </form>
                  )}
                </CeldaTabla>
              </FilaTabla>
            ))}
          </Tabla>

          <div className={styles.paginacion}>
            <p className={styles.resumenPaginacion}>
              Mostrando {desdeFila}–{hastaFila} de {resultado.total}
            </p>
            <div className={styles.botonesPaginacion}>
              {resultado.pagina > 1 ? (
                <BotonLink href={hrefConPagina(filtros, resultado.pagina - 1)} variante="secundario" chico>
                  Anterior
                </BotonLink>
              ) : (
                <span className={clasesBoton("secundario", true)} aria-disabled="true">
                  Anterior
                </span>
              )}
              {resultado.pagina < resultado.totalPaginas ? (
                <BotonLink href={hrefConPagina(filtros, resultado.pagina + 1)} variante="secundario" chico>
                  Siguiente
                </BotonLink>
              ) : (
                <span className={clasesBoton("secundario", true)} aria-disabled="true">
                  Siguiente
                </span>
              )}
            </div>
          </div>
        </>
      )}

      <BotonLink href="/panel/sku" variante="fantasma" className={styles.volver}>
        Volver a Crear producto (SKU)
      </BotonLink>
    </>
  );
}
