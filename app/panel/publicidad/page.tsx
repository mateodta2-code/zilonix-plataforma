import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { Ayuda } from "@/components/marco/Ayuda";
import { BotonLink } from "@/components/marco/Boton";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tabla, type EncabezadoTabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { SelectorCuentaMl } from "@/components/SelectorCuentaMl";
import { fechaHoraBogota } from "@/components/finanzas/formato";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerMiMembresia } from "@/lib/membresias";
import { SUGERENCIA_RECONECTAR_PUBLICIDAD } from "@/lib/ml/publicidad";
import { leerCuentaMlDeQuery } from "@/lib/ml/selector-cuenta";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { consultarGananciaProductos, consultarTableroPublicidad } from "@/lib/publicidad/consultas";
import { leerFiltrosGanancia, type FiltrosGanancia } from "@/lib/publicidad/ganancia";
import { tienePermiso } from "@/lib/roles-plantillas";
import { metaComoPorcentaje, mitadDeMeta } from "@/lib/publicidad/meta-margen";
import { mostrarFraccion } from "@/lib/publicidad/formato";
import { textoComparacion } from "@/lib/publicidad/formato";
import type { ColumnaOrden, DireccionOrden } from "@/lib/publicidad/kpis";
import {
  hrefPublicidad,
  leerParametrosPublicidad,
  type ComparacionPublicidad,
  type EstadoFiltro,
  type FiltroCampanas,
  type TabPublicidad,
} from "@/lib/publicidad/params";
import {
  AYUDA_DIAGNOSTICO,
  AYUDA_PRESUPUESTO,
  AYUDA_TACOS_TIENDA,
  NOTA_ATRIBUCION,
  NOTA_HOY_INCOMPLETO,
  NOTA_TACOS_TIENDA,
  ROTULO_COLUMNA_CAMPANA,
} from "@/lib/publicidad/rotulos";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { FormActualizar } from "./FormActualizar";
import { GananciaProductos } from "./GananciaProductos";
import styles from "./page.module.css";
import { PanelMetricas } from "./GraficoPublicidad";
import { RentabilidadAds } from "./RentabilidadAds";
import { CambiosCampanas } from "./CambiosCampanas";
import { MetaMargen } from "./MetaMargen";
import { ResumenRecomendaciones, TablaAnuncios, TablaCampanas } from "./TablaCampanas";
import {
  esBajoObjetivo,
  kpisDelResumen,
  notaSemaforo,
  pintarCambios,
  pintarCampana,
  pintarRentabilidad,
  plataVisible,
  serieParaGrafico,
  textoAporte,
} from "./vista";

// Issue #255 — tablero de solo lectura. La fase 1 ya dejaba el estado
// del anunciante y el botón "Actualizar ahora"; esta pantalla suma los
// KPIs y las campañas. Sigue exigiendo publicidad/consultar antes de leer.

type ParametroUrl = string | string[] | undefined;

function primero(valor: ParametroUrl): string | undefined {
  if (typeof valor === "string") return valor;
  if (Array.isArray(valor)) return valor.find((v) => typeof v === "string");
  return undefined;
}

const COLUMNAS: { clave: string; lineas: string[]; titulo?: string; fija?: boolean; orden?: ColumnaOrden }[] = [
  { clave: "campana", lineas: ["Campaña"], titulo: "Nombre de campaña", fija: true, orden: "campana" },
  { clave: "estado", lineas: ["Estado"], titulo: "ROAS real frente al ROAS objetivo" },
  { clave: "diagnostico", lineas: ["Diagnóstico"], titulo: "Diagnóstico" },
  { clave: "anuncios", lineas: ["Anuncios"], titulo: "Cantidad de anuncios" },
  { clave: "roas", lineas: ["ROAS / obj."], titulo: "ROAS real / ROAS objetivo", orden: "roas" },
  { clave: "acos", lineas: ["ACOS"], titulo: "ACOS", orden: "acos" },
  { clave: "ventas", lineas: ["Ventas"], titulo: "Ventas atribuidas (cantidad)" },
  { clave: "inversion", lineas: ["Inversión"], titulo: "Inversión", orden: "inversion" },
  { clave: "ingresos", lineas: ["Ingresos"], titulo: "Ingresos atribuidos a la publicidad", orden: "ventas_publicidad" },
  { clave: "presupuesto", lineas: ["Presupuesto", "por día"], titulo: ROTULO_COLUMNA_CAMPANA.presupuesto, orden: "presupuesto" },
];

export default async function PublicidadPage({
  searchParams,
}: {
  searchParams?: {
    cuenta?: ParametroUrl;
    mes?: ParametroUrl;
    orden?: ParametroUrl;
    dir?: ParametroUrl;
    pausadas?: ParametroUrl;
    vista?: ParametroUrl;
    comparar?: ParametroUrl;
    tab?: ParametroUrl;
    estado?: ParametroUrl;
    q?: ParametroUrl;
    banda?: ParametroUrl;
    anunciado?: ParametroUrl;
  };
}) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) redirect("/crear-empresa");

  try {
    await requierePermiso(usuario.id, empresa.id, "publicidad", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    const miMembresia = await obtenerMiMembresia(usuario.id, empresa.id);
    return (
      <>
        <EncabezadoPagina titulo="Publicidad" />
        <SinAcceso mensaje={`Tu rol (${miMembresia?.rolNombre ?? "sin rol"}) no tiene acceso a este módulo.`} />
      </>
    );
  }

  const ahora = new Date();
  const cuentaParam = primero(searchParams?.cuenta);
  const params = leerParametrosPublicidad(
    {
      mes: primero(searchParams?.mes),
      orden: primero(searchParams?.orden),
      dir: primero(searchParams?.dir),
      pausadas: primero(searchParams?.pausadas),
      vista: primero(searchParams?.vista),
      comparar: primero(searchParams?.comparar),
      tab: primero(searchParams?.tab),
      estado: primero(searchParams?.estado),
    },
    ahora
  );
  const { cuentas, cuentaId } = await leerCuentaMlDeQuery(empresa.id, cuentaParam);
  const miMembresia = await obtenerMiMembresia(usuario.id, empresa.id);
  const puedeEditarMeta = miMembresia ? tienePermiso(miMembresia.permisos, "publicidad", "modificar") : false;
  const tablero = cuentaId
    ? await consultarTableroPublicidad(empresa.id, cuentaId, params.periodo, {
        incluirPausadas: params.incluirPausadas,
        filtro: params.filtro,
        orden: params.orden,
        dir: params.dir,
        ahora,
      })
    : null;
  const filtrosGanancia = leerFiltrosGanancia({
    q: primero(searchParams?.q),
    banda: primero(searchParams?.banda),
    anunciado: primero(searchParams?.anunciado),
  });
  const ganancia = cuentaId && params.tab === "ganancia" ? await consultarGananciaProductos(empresa.id, cuentaId) : null;

  const hrefBase = {
    cuenta: cuentaId,
    mes: params.periodo.mes,
    orden: params.orden,
    dir: params.dir,
    vista: params.filtro,
    comparar: params.comparar,
    tab: params.tab,
    estado: params.estado,
  };

  return (
    <>
      <EncabezadoPagina
        titulo="Publicidad"
        descripcion="Product Ads de la cuenta, leídos de lo que ya está guardado. Esta pantalla no modifica campañas en Mercado Libre."
        accion={
          cuentaId ? (
            <FormActualizar
              cuentaMlId={cuentaId}
              ultimaTs={(tablero?.ultimaActualizacion?.terminadaTs ?? tablero?.ultimaActualizacion?.iniciadaTs)?.toISOString() ?? null}
              enCurso={tablero?.enCurso ?? false}
            />
          ) : null
        }
      />
      <div className={styles.bloque}>
        <div className={styles.panelDatos}>
          <SelectorCuentaMl
            empresaId={empresa.id}
            cuenta={cuentaParam}
            parametros={{
              mes: params.periodo.mes,
              orden: params.orden,
              dir: params.dir,
              ...(params.filtro !== "activas" ? { vista: params.filtro } : {}),
              ...(params.comparar === "ninguno" ? { comparar: "ninguno" } : {}),
              ...(params.tab !== "campanas" ? { tab: params.tab } : {}),
            }}
          />
        </div>
        {cuentas.length === 0 ? (
          <EstadoVacio>
            No hay cuentas de Mercado Libre en esta empresa.{" "}
            <BotonLink href="/panel/conectar-ml">
              Conectar Mercado Libre
            </BotonLink>
          </EstadoVacio>
        ) : !cuentaId || !tablero ? (
          <EstadoVacio>Elegí una cuenta de Mercado Libre para ver su publicidad.</EstadoVacio>
        ) : (
          <Cuerpo
            tablero={tablero}
            periodo={params.periodo}
            orden={params.orden}
            dir={params.dir}
            filtro={params.filtro}
            comparar={params.comparar}
            tab={params.tab}
            hrefBase={hrefBase}
            puedeEditarMeta={puedeEditarMeta}
            ganancia={ganancia}
            filtrosGanancia={filtrosGanancia}
          />
        )}
      </div>
    </>
  );
}

type HrefBase = {
  cuenta: string | null;
  mes: string;
  orden: ColumnaOrden;
  dir: DireccionOrden;
  vista: FiltroCampanas;
  comparar: ComparacionPublicidad;
  tab: TabPublicidad;
  estado: EstadoFiltro;
};

function Cuerpo({
  tablero,
  periodo,
  orden,
  dir,
  filtro,
  comparar,
  tab,
  hrefBase,
  puedeEditarMeta,
  ganancia,
  filtrosGanancia,
}: {
  tablero: NonNullable<Awaited<ReturnType<typeof consultarTableroPublicidad>>>;
  periodo: ReturnType<typeof leerParametrosPublicidad>["periodo"];
  orden: ColumnaOrden;
  dir: DireccionOrden;
  filtro: FiltroCampanas;
  comparar: ComparacionPublicidad;
  tab: TabPublicidad;
  hrefBase: HrefBase;
  puedeEditarMeta: boolean;
  ganancia: Awaited<ReturnType<typeof consultarGananciaProductos>> | null;
  filtrosGanancia: FiltrosGanancia;
}) {
  const sinPermiso = tablero.anunciante?.estadoAcceso === "sin_permiso_app";
  const sinProductAds = tablero.anunciante?.estadoAcceso === "sin_product_ads";
  const sinAnunciante = !tablero.anunciante;
  const primeraSync =
    tablero.enCurso && !tablero.ultimaActualizacion && tablero.cantidadActivas + tablero.cantidadPausadas === 0;

  if (sinPermiso) {
    return <EstadoVacio>{SUGERENCIA_RECONECTAR_PUBLICIDAD}</EstadoVacio>;
  }
  if (sinProductAds) {
    return (
      <EstadoVacio>
        Esta cuenta no tiene Product Ads. Activalo en Mercado Libre &gt; Mi perfil &gt; Publicidad.
      </EstadoVacio>
    );
  }
  if (primeraSync || (sinAnunciante && tablero.enCurso)) {
    return <EstadoVacio>La primera sincronización está en curso. Los datos aparecen cuando termine.</EstadoVacio>;
  }
  if (sinAnunciante) {
    return <EstadoVacio>Todavía no hay una sincronización de esta cuenta. Se pide sola en unos segundos; los datos aparecen cuando termine.</EstadoVacio>;
  }

  const siteId = tablero.anunciante?.siteId ?? "MCO";
  const kpis = kpisDelResumen(tablero, siteId);
  const campanas = tablero.campanas.map((campana) =>
    pintarCampana(campana, tablero.diasRango, tablero.nombresCampanas, tablero.metaMargen)
  );
  const mitadMeta = mitadDeMeta(tablero.metaMargen);
  const visibles = hrefBase.estado === "bajo" ? campanas.filter(esBajoObjetivo) : campanas;
  const sinMetricas = tablero.resumen.actual.gasto === null && tablero.resumen.actual.clicks === null;
  const momento = tablero.ultimaActualizacion?.terminadaTs ?? tablero.ultimaActualizacion?.iniciadaTs ?? null;
  const actualizado = momento ? fechaHoraBogota(momento) : "—";
  const conComparacion = comparar === "anterior";

  const encabezados: EncabezadoTabla[] = COLUMNAS.map((columna): EncabezadoTabla => {
    // Todo menos el nombre, el estado y el diagnóstico es número: título a la derecha.
    const numerica = columna.clave !== "campana" && columna.clave !== "estado" && columna.clave !== "diagnostico";
    if (columna.clave === "diagnostico") {
      return {
        clave: "diagnostico",
        contenido: (
          <span className={styles.thConAyuda}>
            <RotuloLineas lineas={columna.lineas} titulo={columna.titulo} />
            <Ayuda id="ayuda-diagnostico">{AYUDA_DIAGNOSTICO}</Ayuda>
          </span>
        ),
      };
    }
    if (columna.orden === "presupuesto") {
      return {
        clave: "presupuesto",
        numerica,
        ariaSort: orden === "presupuesto" ? (dir === "asc" ? "ascending" : "descending") : "none",
        contenido: (
          <span className={styles.thConAyuda}>
            <LinkOrden hrefBase={hrefBase} columna="presupuesto" orden={orden} dir={dir} lineas={columna.lineas} titulo={columna.titulo} derecha />
            <Ayuda id="ayuda-presupuesto">{AYUDA_PRESUPUESTO}</Ayuda>
          </span>
        ),
      };
    }
    if (!columna.orden) {
      return { clave: columna.clave, numerica, contenido: <RotuloLineas lineas={columna.lineas} titulo={columna.titulo} derecha={numerica} /> };
    }
    const activa = orden === columna.orden;
    return {
      clave: columna.clave,
      fija: columna.fija,
      numerica,
      ariaSort: activa ? (dir === "asc" ? "ascending" : "descending") : "none",
      contenido: (
        <LinkOrden
          hrefBase={hrefBase}
          columna={columna.orden}
          orden={orden}
          dir={dir}
          lineas={columna.lineas}
          titulo={columna.titulo}
          derecha={numerica}
        />
      ),
    };
  });

  // Las pestañas y la nota de actualización son las mismas en las tres vistas.
  const cabecera = (
    <>
      {/* En tema claro, panelDatos es una tarjeta con fondo propio: las
          pestañas y la nota caían sueltas sobre la franja gris del
          degradado y no se leían (16-nov). En oscuro no cambia nada. */}
      <div className={styles.panelDatos}>
        <nav className={styles.pestanas} aria-label="Vistas de publicidad">
          <Link scroll={false} href={hrefPublicidad({ ...hrefBase, tab: "campanas" })} className={styles.pestana} aria-current={tab === "campanas" ? "page" : undefined}>
            Campañas
          </Link>
          <Link scroll={false} href={hrefPublicidad({ ...hrefBase, tab: "anuncios" })} className={styles.pestana} aria-current={tab === "anuncios" ? "page" : undefined}>
            Anuncios
          </Link>
          <Link scroll={false} href={hrefPublicidad({ ...hrefBase, tab: "ganancia" })} className={styles.pestana} aria-current={tab === "ganancia" ? "page" : undefined}>
            Ganancia real por producto
          </Link>
        </nav>

        <p className={styles.nota}>
          Datos de Mercado Libre actualizados: {actualizado}. {textoComparacion(periodo)}
          {tablero.enCurso ? " Hay una actualización en curso." : ""}
        </p>
      </div>
    </>
  );

  // Issue #256 — "Ganancia real por producto": solo lectura, sin las
  // métricas ni el presupuesto de las campañas.
  if (tab === "ganancia") {
    return (
      <>
        {cabecera}
        <MetaMargen
          meta={mostrarFraccion(tablero.metaMargen)}
          mitad={mostrarFraccion(mitadMeta)}
          valor={metaComoPorcentaje(tablero.metaMargen)}
          puedeEditar={puedeEditarMeta}
        />
        {ganancia ? <GananciaProductos datos={ganancia} filtros={filtrosGanancia} siteId={siteId} hrefBase={hrefBase} /> : null}
      </>
    );
  }

  return (
    <>
      {cabecera}

      <Tarjeta className={styles.miPresupuesto}>
        <p className={styles.seccion}>Mi presupuesto</p>
        <p className={styles.presupuestoEtiqueta}>Presupuesto promedio diario total</p>
        <p className={styles.presupuestoValor}>{plataVisible(tablero.presupuestoDiarioTotal, siteId)}</p>
        <p className={styles.nota}>Suma del presupuesto diario de las campañas activas. El presupuesto no se comparte entre campañas.</p>
      </Tarjeta>

      <section className={styles.panelDatos} aria-label="Métricas">
        <p className={styles.seccion}>Métricas</p>
        <form method="get" className={styles.barra}>
          {hrefBase.cuenta ? <input type="hidden" name="cuenta" value={hrefBase.cuenta} /> : null}
          <input type="hidden" name="orden" value={orden} />
          <input type="hidden" name="dir" value={dir} />
          <div className={styles.campo}>
            <span className="zx-etiqueta">Periodo</span>
            <span className={styles.nota}>Lo corrido del mes</span>
          </div>
          <div className={styles.campo}>
            <span className="zx-etiqueta">Comparado con</span>
            <span className={styles.filtro}>
              <Link scroll={false} href={hrefPublicidad({ ...hrefBase, comparar: "ninguno" })} aria-current={comparar === "ninguno" ? "page" : undefined}>
                Ninguno
              </Link>
              <Link scroll={false} href={hrefPublicidad({ ...hrefBase, comparar: "anterior" })} aria-current={comparar === "anterior" ? "page" : undefined}>
                Periodo anterior
              </Link>
            </span>
          </div>
        </form>
        <PanelMetricas kpis={kpis} serie={serieParaGrafico(tablero.serieDiaria)} aporte={textoAporte(tablero)} comparar={conComparacion} />
        <p className={styles.nota}>{NOTA_ATRIBUCION}</p>
        {periodo.incluyeHoy ? <p className={styles.nota}>{NOTA_HOY_INCOMPLETO}</p> : null}
        <p className={styles.nota}>
          {NOTA_TACOS_TIENDA} <Ayuda id="ayuda-tacos-tienda">{AYUDA_TACOS_TIENDA}</Ayuda>
        </p>
      </section>

      {tab === "campanas" ? <RentabilidadAds datos={pintarRentabilidad(tablero)} /> : null}
      {tab === "campanas" ? <CambiosCampanas cambios={pintarCambios(tablero.cambios)} /> : null}
      <MetaMargen
        meta={mostrarFraccion(tablero.metaMargen)}
        mitad={mostrarFraccion(mitadMeta)}
        valor={metaComoPorcentaje(tablero.metaMargen)}
        puedeEditar={puedeEditarMeta}
      />

      <Tarjeta className={tab === "campanas" ? styles.tarjetaTabla : styles.tarjetaAnuncios}>
        <div className={styles.toolbar}>
          {tab === "campanas" ? (
            <>
              <p className={styles.seccion}>Campañas activas</p>
              <span className={styles.filtro}>
                <Link scroll={false} href={hrefPublicidad({ ...hrefBase, estado: "todas" })} aria-current={hrefBase.estado === "todas" ? "page" : undefined}>
                  Todas
                </Link>
                <Link scroll={false} href={hrefPublicidad({ ...hrefBase, estado: "bajo" })} aria-current={hrefBase.estado === "bajo" ? "page" : undefined}>
                  Bajo objetivo
                </Link>
              </span>
            </>
          ) : (
            <span className={styles.nota}>{`${campanas.reduce((n, campana) => n + campana.cantidadAnuncios, 0)} anuncios`}</span>
          )}
        </div>
        {sinMetricas ? <p className={styles.nota}>No hay métricas de Product Ads en este rango.</p> : null}
        {tab === "campanas" && visibles.length > 0 ? <ResumenRecomendaciones campanas={visibles} /> : null}
        {tab === "anuncios" ? (
          <TablaAnuncios campanas={campanas} />
        ) : visibles.length === 0 ? (
          <EstadoVacio>{hrefBase.estado === "bajo" ? "No hay campañas bajo el objetivo." : "No hay campañas activas."}</EstadoVacio>
        ) : (
          <>
            <Tabla encabezados={encabezados} scroll>
              <TablaCampanas campanas={visibles} />
            </Tabla>
            <p className={styles.nota}>{notaSemaforo(visibles)}</p>
          </>
        )}
      </Tarjeta>
    </>
  );
}

function RotuloLineas({ lineas, titulo, derecha }: { lineas: string[]; titulo?: string; derecha?: boolean }) {
  return (
    <span className={derecha ? `${styles.rotuloColumna} ${styles.alDerecha}` : styles.rotuloColumna} title={titulo} aria-label={titulo}>
      {lineas.map((linea) => (
        <span key={linea}>{linea}</span>
      ))}
    </span>
  );
}

function LinkOrden({
  hrefBase,
  columna,
  orden,
  dir,
  lineas,
  titulo,
  derecha,
}: {
  hrefBase: HrefBase;
  columna: ColumnaOrden;
  orden: ColumnaOrden;
  dir: DireccionOrden;
  lineas: string[];
  titulo?: string;
  derecha?: boolean;
}) {
  const activa = orden === columna;
  const siguiente: DireccionOrden = activa ? (dir === "desc" ? "asc" : "desc") : columna === "campana" ? "asc" : "desc";
  return (
    // scroll={false}: ordenar no sube la página; la tabla se queda donde estaba.
    <Link
      scroll={false}
      href={hrefPublicidad({ ...hrefBase, orden: columna, dir: siguiente })}
      className={[styles.orden, activa ? styles.ordenActivo : "", derecha ? styles.alDerecha : ""].filter(Boolean).join(" ")}
      title={titulo}
      aria-label={titulo}
    >
      <RotuloLineas lineas={lineas} derecha={derecha} />
      {activa ? <span className={styles.flechaOrden}>{dir === "desc" ? "↓" : "↑"}</span> : null}
    </Link>
  );
}
