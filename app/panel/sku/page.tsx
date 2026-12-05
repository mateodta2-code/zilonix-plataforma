import { randomUUID } from "crypto";
import Link from "next/link";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { tienePermiso } from "@/lib/roles";
import { normalizarParametro, LARGO_MAXIMO_BUSQUEDA } from "@/lib/filtros-listado";
import { mostrarMonto } from "@/lib/finanzas/montos";
import { CANTIDAD_INICIAL_MAXIMA } from "@/lib/importar-csv-skus";
import { listarBodegas } from "@/lib/inventario/bodegas";
import {
  fechaCreacionBogota,
  LARGO_MAXIMO_CODIGO,
  LARGO_MAXIMO_NOMBRE,
  listarSkusCreados,
  obtenerSkuParaEditar,
  ORDENES_SKUS_CREADOS,
  ordenSkusCreadosValido,
} from "@/lib/inventario/crear-producto";
import { stockPorBodegaDeSkus } from "@/lib/inventario/stock";
import { contarEnMaestraSinInventario, listarPublicacionesSinSku, listarSkus, TIPOS_SKU_FILTRO } from "@/lib/ml/sku";
import { definirKitAction } from "./actions";
import { crearProductoAction, editarProductoAction } from "./crear/actions";
import { BotonSkuAleatorio } from "./crear/BotonSkuAleatorio";
import { CargaMasivaClient } from "./crear/CargaMasivaClient";
import { ActualizacionMasivaClient } from "./crear/ActualizacionMasivaClient";
import { ComponentesKit } from "./ComponentesKit";
import { AccionesSku } from "./AccionesSku";
import { CasillaSku, CasillaTodos, SeleccionSku, type FilaSeleccionable } from "./SeleccionSku";
import { FiltrosSku } from "./FiltrosSku";
import {
  contarSkusPorEstado,
  evaluarSkus,
  parsearFiltroArchivados,
  textoAvisoArchivar,
  textoMotivoArchivar,
  textoMotivoEliminar,
  type EvaluacionSku,
} from "@/lib/inventario/archivar-sku";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { Pestanas } from "@/components/marco/Pestanas";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { AvisosUrl } from "@/components/inventario/Avisos";
import { CampoFotoProducto } from "@/components/inventario/CampoFotoProducto";
import { MiniaturaProducto } from "@/components/inventario/MiniaturaProducto";
import { SelectCategoriaProducto } from "@/components/inventario/SelectCategoriaProducto";
import { etiquetaCategoria } from "@/lib/inventario/categorias-foto-producto";
import styles from "./crear/page.module.css";
import estilosSku from "./page.module.css";

const RUTA = "/panel/sku";
// Mismo número que MAXIMO_COMPONENTES_KIT de ./actions.ts.
const LINEAS_KIT = 6;

// Pedido de Franky (28-nov, Refs #280) — «Crear producto (SKU)», el
// ÚNICO módulo de SKU (primero en el menú de Productos). Junta lo de
// #767 (alta con SKU aleatorio/manual, costo, precio, stock inicial,
// edición y carga masiva) con lo útil del SKU viejo: producto base,
// filtros Tipo/Orden, desglose Propia/Full/De terceros, aviso de
// publicaciones sin SKU y «Definir kit» (definirKit de lib/ml/sku.ts).
// Ver pide inventario.consultar; crear, inventario.crear; editar,
// kits y Archivar/Desarchivar, inventario.modificar; Eliminar,
// inventario.anular (también en cada acción).
export default async function SkuPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { usuario, activa, permisos, rolNombre } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, activa.id, "inventario", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no tiene acceso a esta pantalla.`} />;
  }
  const puedeCrear = tienePermiso(permisos, "inventario", "crear");
  const puedeModificar = tienePermiso(permisos, "inventario", "modificar");
  const puedeAnular = tienePermiso(permisos, "inventario", "anular");

  const q = (normalizarParametro(searchParams.q) ?? "").slice(0, LARGO_MAXIMO_BUSQUEDA);
  const tipoPedido = normalizarParametro(searchParams.tipo) ?? "";
  const tipo = TIPOS_SKU_FILTRO.some((t) => t.valor === tipoPedido) ? tipoPedido : "";
  const orden = ordenSkusCreadosValido(normalizarParametro(searchParams.orden));
  const editarId = normalizarParametro(searchParams.editar) ?? "";
  // ?archivados=1 = vista de archivados; cualquier otro valor = vigentes.
  const archivados = parsearFiltroArchivados(normalizarParametro(searchParams.archivados));
  const [bodegas, lista, enEdicion, publicacionesSinSku, catalogo, enMaestraSinInventario, conteos] = await Promise.all([
    puedeCrear ? listarBodegas(activa.id, { soloActivas: true }) : Promise.resolve([]),
    listarSkusCreados(activa.id, { q, tipo, orden, archivados, pagina: normalizarParametro(searchParams.pagina) }),
    puedeModificar && editarId ? obtenerSkuParaEditar(activa.id, editarId, { archivados }) : Promise.resolve(null),
    listarPublicacionesSinSku(activa.id),
    puedeModificar ? listarSkus(activa.id) : Promise.resolve([]),
    // Issue #128 — aviso secundario, no entra al KPI «SKU sin vincular».
    contarEnMaestraSinInventario(activa.id),
    // Conteos de las pestañas Vigentes / Archivados (toda la empresa).
    contarSkusPorEstado(activa.id),
  ]);
  // Stock solo de los 25 SKU de esta página (nunca de toda la empresa).
  const stock = await stockPorBodegaDeSkus(
    activa.id,
    lista.filas.map((f) => f.id)
  );
  // Qué bloquea Archivar/Eliminar en los SKU de esta página (y el que se
  // edita): una consulta por tabla para todo el lote.
  const evaluaciones: Map<string, EvaluacionSku> =
    puedeModificar || puedeAnular
      ? await evaluarSkus(activa.id, [...lista.filas.map((f) => f.id), ...(enEdicion ? [enEdicion.id] : [])])
      : new Map();
  // Motivos como textos con la primera letra en mayúscula, un renglón cada uno.
  const conMayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
  // Al volver de Archivar/Desarchivar/Eliminar se conservan filtros y página.
  const filtrosLista: Record<string, string> = {
    ...(q ? { q } : {}),
    ...(tipo ? { tipo } : {}),
    ...(orden !== "fecha_desc" ? { orden } : {}),
    pagina: String(lista.pagina),
  };
  const acciones = (skuId: string, codigo: string, nombre: string, archivado: boolean) => {
    const e = evaluaciones.get(skuId);
    if (!e) return null;
    return (
      // key={skuId}: sin ella, al archivar un SKU (sale de Vigentes) React
      // reusaba el estado de esta fila en el producto que ocupaba su lugar
      // y la ventana Archivar seguía abierta con los datos del SIGUIENTE.
      <AccionesSku
        key={skuId}
        skuId={skuId}
        codigo={codigo}
        nombre={nombre}
        archivado={archivado}
        vista={archivados ? "archivados" : "vigentes"}
        puedeModificar={puedeModificar}
        puedeAnular={puedeAnular}
        stockTotal={e.stockTotal}
        avisoStock={textoAvisoArchivar(e.stockTotal)}
        motivosArchivar={e.motivosArchivar.map((m) => conMayuscula(textoMotivoArchivar(m)))}
        motivosEliminar={e.motivosEliminar.map((m) => conMayuscula(textoMotivoEliminar(m)))}
        filtros={filtrosLista}
      />
    );
  };
  const principal = bodegas.find((b) => b.esPrincipal)?.id ?? bodegas[0]?.id ?? "";
  const hayFiltros = Boolean(q || tipo || orden !== "fecha_desc");
  const rutaPestana = archivados ? `${RUTA}?archivados=1` : RUTA;
  // Las pestañas conservan búsqueda, tipo y orden, y vuelven a la página 1.
  const enlacePestana = (deArchivados: boolean) => {
    const parametros = new URLSearchParams({ ...(q ? { q } : {}), ...(tipo ? { tipo } : {}), ...(orden !== "fecha_desc" ? { orden } : {}), ...(deArchivados ? { archivados: "1" } : {}) }).toString();
    return parametros ? `${RUTA}?${parametros}` : RUTA;
  };
  const enlacePagina = (pagina: number) =>
    `${RUTA}?${new URLSearchParams({ ...(q ? { q } : {}), ...(tipo ? { tipo } : {}), ...(orden !== "fecha_desc" ? { orden } : {}), ...(archivados ? { archivados: "1" } : {}), pagina: String(pagina) }).toString()}`;
  const simples = catalogo.filter((s) => !s.esKit);
  // Con inventario.modificar la tabla va dentro de la selección (casillas
  // + «Archivar N seleccionados»). key con los ids de la página: al
  // cambiar de página, de filtro o tras archivar, la selección empieza de cero.
  const conSeleccion = (tabla: React.ReactNode) =>
    puedeModificar ? (
      <SeleccionSku
        key={`${archivados}|${lista.filas.map((f) => f.id).join(",")}`}
        filas={filasSeleccionables}
        vista={archivados ? "archivados" : "vigentes"}
        filtros={filtrosLista}
      >
        {tabla}
      </SeleccionSku>
    ) : (
      tabla
    );
  // Casillas de selección (solo con inventario.modificar): las filas
  // VISIBLES de esta página, con lo que la ventana del lote necesita.
  const filasSeleccionables: FilaSeleccionable[] = lista.filas.map((f) => {
    const e = evaluaciones.get(f.id);
    return {
      id: f.id,
      codigo: f.codigo,
      nombre: f.nombre,
      stockTotal: e?.stockTotal ?? 0,
      avisoStock: textoAvisoArchivar(e?.stockTotal ?? 0),
      motivoArchivar: e && e.motivosArchivar.length > 0 ? conMayuscula(textoMotivoArchivar(e.motivosArchivar[0])) : null,
    };
  });

  return (
    <>
      <EncabezadoPagina
        titulo="Crear producto (SKU)"
        descripcion="Crea y edita tus productos (SKU, costo, precio y stock inicial), cárgalos en masa o por CSV, actualízalos en masa con un Excel (Actualización masiva), arma kits y enlaza tus publicaciones de Mercado Libre. El stock inicial entra al kardex como «Inventario inicial»."
        accion={
          <BotonLink href="/panel/publicar" variante="primario">
            Publicar en Mercado Libre
          </BotonLink>
        }
      />
      <AvisosUrl searchParams={searchParams} />

      {publicacionesSinSku.length > 0 && (
        <div className={estilosSku.avisoSinVincular}>
          {publicacionesSinSku.length} publicación(es) sin vincular (ni en el inventario ni en la maestra).{" "}
          {puedeModificar && (
            <Link href="/panel/sku/sin-vincular" className={estilosSku.enlaceAviso}>
              Enlazarlas
            </Link>
          )}
        </div>
      )}
      {enMaestraSinInventario > 0 && (
        <div className={estilosSku.avisoSinVincular}>
          {enMaestraSinInventario === 1
            ? "1 publicación está en la maestra pero no enlazada al inventario."
            : `${enMaestraSinInventario} publicaciones están en la maestra pero no enlazadas al inventario.`}
        </div>
      )}

      {puedeModificar && (
        <div className={estilosSku.accesos}>
          <BotonLink href="/panel/sku/importar" variante="secundario" chico>
            Importar CSV
          </BotonLink>
          <BotonLink href="/panel/sku/sin-vincular" variante="secundario" chico>
            Publicaciones sin vincular
          </BotonLink>
        </div>
      )}

      {enEdicion && (
        <Tarjeta className={styles.tarjeta}>
          <h2 className={styles.tituloSeccion}>
            Editar {enEdicion.codigo}
            {enEdicion.esKit ? " (kit)" : ""}
          </h2>
          <form action={editarProductoAction} className={styles.pila}>
            <input type="hidden" name="skuId" value={enEdicion.id} />
            <div className={styles.filaForm}>
              <Campo etiqueta="Nombre">
                <input name="nombre" required maxLength={LARGO_MAXIMO_NOMBRE} defaultValue={enEdicion.nombre} className="zx-control" />
              </Campo>
              <Campo etiqueta="Código (SKU)">
                {enEdicion.tieneMovimientos ? (
                  <input value={enEdicion.codigo} disabled className="zx-control" aria-describedby="codigo-bloqueado" readOnly />
                ) : (
                  <input name="codigo" required maxLength={LARGO_MAXIMO_CODIGO} defaultValue={enEdicion.codigo} className="zx-control" />
                )}
              </Campo>
              <Campo etiqueta="Producto base (opcional)">
                <input name="nombreBase" maxLength={LARGO_MAXIMO_NOMBRE} defaultValue={enEdicion.nombreBase ?? ""} className="zx-control" />
              </Campo>
            </div>
            <SelectCategoriaProducto valorInicial={enEdicion.categoria} />
            <CampoFotoProducto valorInicial={enEdicion.fotoUrl} />
            {enEdicion.tieneMovimientos && (
              <p id="codigo-bloqueado" className={styles.detalle}>
                El código ya no se puede cambiar porque este SKU tiene movimientos de inventario. El nombre sí.
              </p>
            )}
            {enEdicion.esKit && <p className={styles.detalle}>Los componentes del kit se cambian en la tarjeta «Definir kit».</p>}
            {enEdicion.archivadoEn && <p className={styles.detalle}>Este SKU está archivado: no sale en las listas ni en los selectores.</p>}
            <div className={styles.acciones}>
              <Boton type="submit">Guardar cambios</Boton>
              <BotonLink href={archivados ? `${RUTA}?archivados=1` : RUTA} variante="fantasma">
                Cancelar
              </BotonLink>
            </div>
          </form>
          {acciones(enEdicion.id, enEdicion.codigo, enEdicion.nombre, enEdicion.archivadoEn !== null)}
        </Tarjeta>
      )}

      {!puedeCrear && <p className={styles.detalle}>Tu rol puede ver los SKU, pero no crearlos.</p>}
      {(puedeCrear || puedeModificar) && (
        // Crear producto, Carga masiva y Definir kit en la misma grilla:
        // tarjetas del mismo ancho (en celular, una columna).
        <div className={styles.columnas}>
          {puedeCrear && (
            <>
              <Tarjeta className={styles.tarjeta}>
                <h2 className={styles.tituloSeccion}>Crear producto</h2>
                <form action={crearProductoAction} className={styles.pila}>
                  <input type="hidden" name="operacionId" value={randomUUID()} />
                  <Campo etiqueta="Nombre">
                    <input name="nombre" required maxLength={LARGO_MAXIMO_NOMBRE} placeholder="Linterna recargable" className="zx-control" />
                  </Campo>
                  <Campo etiqueta="SKU (vacío = se genera)">
                    <div className={styles.campoSku}>
                      <input name="sku" maxLength={LARGO_MAXIMO_CODIGO} placeholder="FULLIN0001 o tu propio código" className="zx-control" />
                      <BotonSkuAleatorio />
                    </div>
                  </Campo>
                  <Campo etiqueta='Producto base (opcional — agrupa variantes, ej. "Camiseta")'>
                    <input name="nombreBase" maxLength={LARGO_MAXIMO_NOMBRE} className="zx-control" />
                  </Campo>
                  <div className={styles.filaForm}>
                    <Campo etiqueta="Costo inicial">
                      <input name="costo" inputMode="decimal" placeholder="5.000" className="zx-control" />
                    </Campo>
                    <Campo etiqueta="Precio de venta">
                      <input name="precioVenta" inputMode="decimal" placeholder="12.900" className="zx-control" />
                    </Campo>
                  </div>
                  <div className={styles.filaForm}>
                    <Campo etiqueta="Stock inicial">
                      <input name="stockInicial" type="number" min={0} max={CANTIDAD_INICIAL_MAXIMA} step={1} defaultValue={0} className="zx-control" />
                    </Campo>
                    <Campo etiqueta="Bodega">
                      {bodegas.length === 0 ? (
                        <span className={styles.detalle}>
                          Crea una bodega primero en <Link href="/panel/bodegas" className={styles.enlace}>/panel/bodegas</Link>
                        </span>
                      ) : (
                        <select name="bodegaId" className="zx-control" defaultValue={principal}>
                          {bodegas.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.nombre}
                              {b.esPrincipal ? " (principal)" : ""}
                            </option>
                          ))}
                        </select>
                      )}
                    </Campo>
                  </div>
                  <SelectCategoriaProducto />
                  <CampoFotoProducto />
                  <p className={styles.detalle}>La bodega solo se usa si el stock inicial es mayor que 0. Costo y precio vacíos = sin dato; 0 = cero real.</p>
                  <div className={styles.acciones}>
                    <Boton type="submit">Crear producto</Boton>
                  </div>
                </form>
              </Tarjeta>

              <Tarjeta className={styles.tarjeta}>
                <h2 className={styles.tituloSeccion}>Carga masiva</h2>
                <CargaMasivaClient bodegas={bodegas.map((b) => ({ id: b.id, nombre: b.nombre, esPrincipal: b.esPrincipal }))} />
              </Tarjeta>
            </>
          )}

          {puedeModificar && (
            // Fuera de puedeCrear: quien puede modificar pero no crear
            // también actualiza en masa.
            <Tarjeta className={styles.tarjeta}>
              <h2 className={styles.tituloSeccion}>Actualización masiva</h2>
              <ActualizacionMasivaClient
                puedeCambiarCostos={tienePermiso(permisos, "finanzas", "modificar")}
                totalVigentes={conteos.vigentes}
                totalArchivados={conteos.archivados}
              />
            </Tarjeta>
          )}

          {puedeModificar && (
            <Tarjeta className={styles.tarjeta}>
              <h2 className={styles.tituloSeccion}>Definir kit</h2>
              {catalogo.length < 2 || simples.length === 0 ? (
                <p className={styles.detalle}>Para armar un kit necesitas al menos dos SKU: el del kit y uno simple como componente.</p>
              ) : (
                <form action={definirKitAction} className={styles.pila}>
                  <p className={styles.detalle}>
                    Elige el SKU que se vende como kit y los SKU simples que lo forman. Si ya era kit, sus componentes se reemplazan. Un kit no tiene stock
                    propio: su disponible es cuántos se pueden armar.
                  </p>
                  <Campo etiqueta="SKU del kit">
                    <select name="skuKitId" required className="zx-control" defaultValue="">
                      <option value="" disabled>
                        Elige un SKU
                      </option>
                      {catalogo.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.codigo} — {s.nombre}
                          {s.esKit ? " (ya es kit)" : ""}
                        </option>
                      ))}
                    </select>
                  </Campo>
                  <ComponentesKit simples={simples.map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre }))} maximo={LINEAS_KIT} />
                  <div className={styles.acciones}>
                    <Boton type="submit">Guardar kit</Boton>
                  </div>
                </form>
              )}
            </Tarjeta>
          )}
        </div>
      )}

      <h2 className={styles.tituloSeccion}>SKUs creados</h2>
      <Pestanas
        pestanas={[
          { etiqueta: `Vigentes (${conteos.vigentes.toLocaleString("es-CO")})`, href: enlacePestana(false), activa: !archivados },
          { etiqueta: `Archivados (${conteos.archivados.toLocaleString("es-CO")})`, href: enlacePestana(true), activa: archivados },
        ]}
      />
      {archivados && <p className={styles.detalle}>Los archivados conservan su stock y su historial. No salen en Inventario ni en los selectores.</p>}
      <FiltrosSku
        // key: al limpiar o cambiar de pestaña, los campos vuelven a leer sus valores.
        key={`${q}|${tipo}|${orden}|${archivados}`}
        ruta={RUTA}
        q={q}
        tipo={tipo}
        orden={orden}
        ordenPorDefecto="fecha_desc"
        archivados={archivados}
        tipos={TIPOS_SKU_FILTRO.map((t) => ({ valor: t.valor, etiqueta: t.etiqueta }))}
        ordenes={ORDENES_SKUS_CREADOS.map((o) => ({ valor: o.valor, etiqueta: o.etiqueta }))}
        largoMaximo={LARGO_MAXIMO_BUSQUEDA}
        rutaLimpiar={rutaPestana}
        hayFiltros={hayFiltros}
      />

      {lista.filas.length === 0 ? (
        <EstadoVacio>
          {q || tipo ? "Ningún SKU coincide con esos filtros." : archivados ? "No tienes SKU archivados." : "Todavía no has creado ningún SKU."}
        </EstadoVacio>
      ) : (
        <>
          {conSeleccion(
          <Tabla
            scroll
            encabezados={[
              ...(puedeModificar ? [{ clave: "seleccion", contenido: <CasillaTodos /> }] : []),
              "Fecha de creación",
              "Foto",
              "Código",
              "Nombre",
              "Tipo",
              { clave: "costo", contenido: "Costo", numerica: true },
              { clave: "precio", contenido: "Precio de venta", numerica: true },
              { clave: "disponible", contenido: "Disponible", numerica: true },
              { clave: "propia", contenido: "Propia", numerica: true },
              { clave: "full", contenido: "Full", numerica: true },
              { clave: "terceros", contenido: "De terceros", numerica: true },
              "",
            ]}
          >
            {lista.filas.map((f) => {
              const s = stock.get(f.id);
              // Un kit no tiene saldo propio por bodega: igual que en
              // /panel/inventario, sus columnas por tipo dicen "—".
              const porTipo = (n: number | undefined) => (f.esKit ? "—" : (n ?? 0).toLocaleString("es-CO"));
              const conSaldo = s?.porBodega.filter((b) => b.disponible !== 0) ?? [];
              return (
                <FilaTabla key={f.id}>
                  {puedeModificar && (
                    <CeldaTabla>
                      <CasillaSku id={f.id} etiqueta={`${f.codigo} (${f.nombre})`} />
                    </CeldaTabla>
                  )}
                  <CeldaTabla>{fechaCreacionBogota(f.creadoTs)}</CeldaTabla>
                  <CeldaTabla>
                    <MiniaturaProducto src={f.fotoUrl} alt={f.nombre} />
                  </CeldaTabla>
                  <CeldaTabla>
                    <SkuCopiable sku={f.codigo} />
                  </CeldaTabla>
                  <CeldaTabla>
                    {f.nombre}
                    {f.nombreBase && <span className={estilosSku.detalleSku}> ({f.nombreBase})</span>}
                    {f.categoria && (
                      <>
                        {" "}
                        <Chip>{etiquetaCategoria(f.categoria)}</Chip>
                      </>
                    )}
                  </CeldaTabla>
                  <CeldaTabla>
                    {f.esKit ? <Chip>Kit</Chip> : <Chip estado="neutro">Simple</Chip>}
                    {f.archivadoEn && (
                      <>
                        {" "}
                        <Chip estado="aviso">Archivado</Chip>
                      </>
                    )}
                  </CeldaTabla>
                  <CeldaTabla numerica>{mostrarMonto(f.costo)}</CeldaTabla>
                  <CeldaTabla numerica>{mostrarMonto(f.precioVenta)}</CeldaTabla>
                  <CeldaTabla numerica>
                    <strong className={estilosSku.numero}>{(s?.totalDisponible ?? 0).toLocaleString("es-CO")}</strong>
                    {f.esKit ? (
                      <div className={estilosSku.detalleBodegas}>para armar</div>
                    ) : (
                      conSaldo.length > 0 && (
                        <div className={estilosSku.detalleBodegas}>{conSaldo.map((b) => `${b.nombre} ${b.disponible}`).join(" · ")}</div>
                      )
                    )}
                  </CeldaTabla>
                  <CeldaTabla numerica className={estilosSku.numero}>{porTipo(s?.porTipo.propia)}</CeldaTabla>
                  <CeldaTabla numerica className={estilosSku.numero}>{porTipo(s?.porTipo.fulfillment_ml)}</CeldaTabla>
                  <CeldaTabla numerica className={estilosSku.numero}>{porTipo(s?.porTipo.tercero)}</CeldaTabla>
                  <CeldaTabla>
                    <div className={estilosSku.accionesFila}>
                      {puedeModificar && (
                        <BotonLink href={`${RUTA}?editar=${f.id}${archivados ? "&archivados=1" : ""}`} variante="secundario" chico>
                          Editar
                        </BotonLink>
                      )}
                      {acciones(f.id, f.codigo, f.nombre, f.archivadoEn !== null)}
                    </div>
                  </CeldaTabla>
                </FilaTabla>
              );
            })}
          </Tabla>
          )}
          <div className={styles.paginacion}>
            <p className={styles.detalle}>
              {lista.total} SKU · página {lista.pagina} de {Math.max(1, lista.totalPaginas)}
            </p>
            <div className={styles.acciones}>
              {lista.pagina > 1 && (
                <BotonLink href={enlacePagina(lista.pagina - 1)} variante="fantasma" chico scroll={false}>
                  Anterior
                </BotonLink>
              )}
              {lista.pagina < lista.totalPaginas && (
                <BotonLink href={enlacePagina(lista.pagina + 1)} variante="fantasma" chico scroll={false}>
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
