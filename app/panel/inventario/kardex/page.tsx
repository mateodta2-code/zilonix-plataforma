import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { LARGO_MAXIMO_BUSQUEDA, normalizarParametro, parsearPagina } from "@/lib/filtros-listado";
import { listarBodegas } from "@/lib/inventario/bodegas";
import { listarSkusConStock } from "@/lib/inventario/stock";
import { TIPOS_MOVIMIENTO } from "@/lib/inventario/calculos";
import {
  fechaDesdeTexto,
  fechaHastaTexto,
  hayFiltros,
  hrefTrazabilidad,
  listarResponsablesKardex,
  listarTrazabilidad,
  ORIGENES_FILTRO,
  parsearFiltroTrazabilidad,
} from "@/lib/inventario/trazabilidad";
import { Boton, BotonLink, clasesBoton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { ETIQUETA_ORIGEN, ETIQUETA_TIPO } from "@/lib/inventario/exportar-kardex";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import styles from "../inventario.module.css";
import { SkuCopiable } from "@/components/marco/SkuCopiable";

function conSigno(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

// Issue #280 — kardex de solo lectura (append-only: nada acá se edita
// ni se borra). Pide inventario.consultar. Toda la validación de la URL
// vive en parsearFiltroTrazabilidad, la misma que usa el CSV: así la
// pantalla y el archivo filtran igual, y un valor que no pasa la lista
// blanca nunca llega a la base.
export default async function KardexPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { usuario, activa, rolNombre } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, activa.id, "inventario", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no tiene acceso a esta pantalla.`} />;
  }
  const filtro = parsearFiltroTrazabilidad(searchParams);
  const pagina = parsearPagina(normalizarParametro(searchParams.pagina));
  const conFiltros = hayFiltros(filtro);

  const [resultado, lista, skusSimples, responsables] = await Promise.all([
    listarTrazabilidad(activa.id, filtro, pagina),
    listarBodegas(activa.id),
    listarSkusConStock(activa.id),
    listarResponsablesKardex(activa.id),
  ]);
  const hrefExportar = hrefTrazabilidad(filtro, undefined, "/api/inventario/kardex/exportar");
  // Excel = el mismo href del CSV más formato=xlsx (nunca dentro de
  // parametrosTrazabilidad: la paginación y «Limpiar» no lo llevan).
  const hrefExportarExcel = `${hrefExportar}${hrefExportar.includes("?") ? "&" : "?"}formato=xlsx`;

  return (
    <>
      <EncabezadoPagina
        titulo="Trazabilidad de inventario"
        descripcion="Cada movimiento de stock por bodega: cuánto entró o salió, el saldo de esa bodega antes y después, y quién lo hizo. No se edita ni se borra."
      />

      <form method="get" className={styles.filtros}>
        <Campo etiqueta="Buscar">
          <input
            type="search"
            name="q"
            defaultValue={filtro.busqueda ?? ""}
            maxLength={LARGO_MAXIMO_BUSQUEDA}
            placeholder="Producto, SKU, guía o pedido ML"
            className="zx-control"
          />
        </Campo>
        <Campo etiqueta="SKU">
          <select name="sku" defaultValue={filtro.skuId ?? ""} className="zx-control">
            <option value="">Todos</option>
            {skusSimples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.codigo}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Bodega">
          <select name="bodega" defaultValue={filtro.bodegaId ?? ""} className="zx-control">
            <option value="">Todas</option>
            {lista.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Movimiento">
          <select name="movimiento" defaultValue={filtro.movimiento ?? ""} className="zx-control">
            <option value="">Todos</option>
            <option value="entradas">Entradas</option>
            <option value="salidas">Salidas</option>
          </select>
        </Campo>
        <Campo etiqueta="Tipo">
          <select name="tipo" defaultValue={filtro.tipo ?? ""} className="zx-control">
            <option value="">Todos</option>
            {TIPOS_MOVIMIENTO.map((t) => (
              <option key={t} value={t}>
                {ETIQUETA_TIPO[t]?.texto ?? t}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Origen">
          <select name="origen" defaultValue={filtro.origen ?? ""} className="zx-control">
            <option value="">Todos</option>
            {ORIGENES_FILTRO.map((o) => (
              <option key={o} value={o}>
                {ETIQUETA_ORIGEN[o] ?? o}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Desde">
          <input type="date" name="desde" defaultValue={fechaDesdeTexto(filtro) ?? ""} className="zx-control" />
        </Campo>
        <Campo etiqueta="Hasta">
          <input type="date" name="hasta" defaultValue={fechaHastaTexto(filtro) ?? ""} className="zx-control" />
        </Campo>
        <Campo etiqueta="Responsable">
          <select name="responsable" defaultValue={filtro.responsable ?? ""} className="zx-control">
            <option value="">Todos</option>
            <option value="sistema">Sistema</option>
            {responsables.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <div className={styles.accionesFiltro}>
          <Boton type="submit">Filtrar</Boton>
          {conFiltros && (
            <BotonLink href="/panel/inventario/kardex" variante="fantasma">
              Limpiar
            </BotonLink>
          )}
          {/* <a> normal (no Link): es una descarga, no una navegación. */}
          <a href={hrefExportar} download className={clasesBoton("secundario", true)}>
            Descargar CSV
          </a>
          <a href={hrefExportarExcel} download className={clasesBoton("secundario", true)}>
            Descargar Excel
          </a>
        </div>
      </form>

      {resultado.filas.length === 0 ? (
        <EstadoVacio>Todavía no hay movimientos{conFiltros ? " con esos filtros" : ""}.</EstadoVacio>
      ) : (
        <>
          <Tabla encabezados={["Fecha", "Tipo", "Producto", "SKU", "Bodega", "Cantidad", "Saldo antes", "Saldo después", "Responsable", "Pedido y guía ML", "Nota"]}>
            {resultado.filas.map((f) => (
              <FilaTabla key={f.id}>
                <CeldaTabla>{f.ts.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" })}</CeldaTabla>
                <CeldaTabla>
                  <Chip estado={ETIQUETA_TIPO[f.tipo]?.estado ?? "neutro"}>{ETIQUETA_TIPO[f.tipo]?.texto ?? f.tipo}</Chip>
                  <div className={styles.detalle}>{ETIQUETA_ORIGEN[f.origen] ?? f.origen}</div>
                </CeldaTabla>
                <CeldaTabla>{f.productoNombre}</CeldaTabla>
                <CeldaTabla>
                  <strong>
                    <SkuCopiable sku={f.skuCodigo} />
                  </strong>
                </CeldaTabla>
                <CeldaTabla>{f.bodegaNombre}</CeldaTabla>
                <CeldaTabla className={styles.numero}>
                  {conSigno(f.cantidad)}
                  {/* Reserva y liberación no mueven unidades físicas (la
                      unidad sigue en la bodega): se muestra el disponible
                      para que se entienda el 0. */}
                  {(f.tipo === "reserva" || f.tipo === "liberacion") && <div className={styles.detalle}>Disponible: {f.saldoDisponible}</div>}
                </CeldaTabla>
                <CeldaTabla className={styles.numero}>{f.saldoAntes}</CeldaTabla>
                <CeldaTabla className={styles.numero}>{f.saldoDespues}</CeldaTabla>
                <CeldaTabla>
                  {f.actorTipo === "sistema" ? (
                    <>
                      Sistema
                      <div className={styles.detalle}>{ETIQUETA_ORIGEN[f.origen] ?? f.origen}</div>
                    </>
                  ) : f.responsableNombre ? (
                    <>
                      {f.responsableNombre}
                      {f.responsableEmail && <div className={styles.detalle}>{f.responsableEmail}</div>}
                    </>
                  ) : (
                    "Persona"
                  )}
                </CeldaTabla>
                <CeldaTabla>
                  {/* Pedido de Johnny (5-dic): la guía sale del despacho del
                      pedido (lib/inventario/trazabilidad.ts), nunca se digita. */}
                  {f.pedidoNumero ? (
                    <>
                      Pedido {f.pedidoNumero}
                      <div className={styles.detalle}>{f.guiaMl ? `Guía ${f.guiaMl}` : "Sin guía todavía"}</div>
                      {f.despachadoTs && (
                        <div className={styles.detalle}>
                          Despachó {f.despachadoPorNombre?.trim() || "una persona"} ·{" "}
                          {f.despachadoTs.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" })}
                        </div>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </CeldaTabla>
                <CeldaTabla>{f.nota ?? ""}</CeldaTabla>
              </FilaTabla>
            ))}
          </Tabla>
          <div className={styles.paginacion}>
            <p className={styles.resumenPaginacion}>Página {resultado.pagina}</p>
            <div className={styles.botonesPaginacion}>
              {resultado.pagina > 1 && (
                <BotonLink href={hrefTrazabilidad(filtro, resultado.pagina - 1)} variante="secundario" chico>
                  Anterior
                </BotonLink>
              )}
              {resultado.hayMas && (
                <BotonLink href={hrefTrazabilidad(filtro, resultado.pagina + 1)} variante="secundario" chico>
                  Siguiente
                </BotonLink>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
