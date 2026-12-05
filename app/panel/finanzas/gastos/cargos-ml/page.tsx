import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { normalizarParametro } from "@/lib/filtros-listado";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { diaBogota } from "@/lib/finanzas/utilidad-venta";
import { consultarCargosMl, listarCuentasCargosMl, type ConsultaCargosMl } from "@/lib/finanzas/cargos-ml-consulta";
import type { CargoMlClasificado, GrupoCargoMl, TotalMoneda } from "@/lib/finanzas/cargos-ml-no-contados";
import { resolverCuentaMl } from "@/lib/ml/selector-cuenta";
import { formatearMonedaIso } from "@/lib/ml/sitios";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { TarjetaKpi } from "@/components/marco/TarjetaKpi";
import styles from "../../finanzas.module.css";

// Cargos de Mercado Libre que Seller no cuenta (Full, publicaciones,
// cargos fijos) — fase 1, vista previa: lee la API de Reportes de
// Facturación y muestra cómo se clasificaría cada cargo. No guarda nada:
// ni en gastos ni en ninguna otra tabla. Ver pide finanzas.consultar.
// Solo se llama a Mercado Libre al tocar "Consultar Mercado Libre"
// (consultar=1), nunca al abrir la página.

const RUTA = "/panel/finanzas/gastos/cargos-ml";
const PATRON_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

const GRUPOS: { clave: GrupoCargoMl; titulo: string; ayuda: string }[] = [
  { clave: "registrar", titulo: "Se registraría", ayuda: "Full, publicaciones y cargos fijos: hoy no cuentan en ningún lado." },
  { clave: "yaContado", titulo: "Ya contado", ayuda: "Cargo por venta, Mercado Envíos, Product Ads o atado a una orden: ya resta en la utilidad." },
  { clave: "porRevisar", titulo: "Por revisar", ayuda: "Conceptos que no se reconocen: revísalos a mano." },
];

function totales(lista: TotalMoneda[]): string {
  if (lista.length === 0) return "—";
  return lista.map((t) => formatearMonedaIso(t.total, t.moneda)).join(" · ");
}

export default async function CargosMlPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { usuario, activa: empresa, rolNombre } = await obtenerContextoPanel();
  const mesActual = diaBogota(new Date()).slice(0, 7);
  const mesPedido = normalizarParametro(searchParams.mes);
  const mes = mesPedido && PATRON_MES.test(mesPedido) ? mesPedido : mesActual;
  const consultar = normalizarParametro(searchParams.consultar) === "1";

  let cuentas;
  try {
    await requierePermiso(usuario.id, empresa.id, "finanzas", "consultar");
    cuentas = await listarCuentasCargosMl(empresa.id);
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no tiene acceso a Finanzas.`} />;
  }

  // Un id que no es de esta empresa vuelve a "Todas", sin error.
  const cuentaId = resolverCuentaMl(searchParams.cuenta, cuentas);
  const elegidas = cuentaId ? cuentas.filter((c) => c.id === cuentaId) : cuentas;
  const apodo = new Map(cuentas.map((c) => [c.id, c.apodo]));

  let consulta: ConsultaCargosMl | null = null;
  if (consultar && elegidas.length > 0) {
    consulta = await consultarCargosMl(usuario.id, empresa.id, elegidas, `${mes}-01`);
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Cargos de Mercado Libre (vista previa)"
        descripcion="Almacenamiento Full, recolección, retiro de stock, publicaciones y cargos fijos que Mercado Libre factura y Seller todavía no cuenta. Solo se muestran: no se guarda nada."
        accion={
          <BotonLink href="/panel/finanzas/gastos" variante="fantasma">
            Volver a Gastos
          </BotonLink>
        }
      />

      <form method="get" className={styles.filtros}>
        <Campo etiqueta="Mes">
          <input type="month" name="mes" defaultValue={mes} max={mesActual} required className="zx-control" />
        </Campo>
        <Campo etiqueta="Cuenta">
          <select name="cuenta" defaultValue={cuentaId ?? ""} className="zx-control">
            <option value="">Todas</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.apodo}
              </option>
            ))}
          </select>
        </Campo>
        <div className={styles.accionesFiltro}>
          <Boton type="submit" name="consultar" value="1" disabled={cuentas.length === 0}>
            Consultar Mercado Libre
          </Boton>
        </div>
      </form>

      {cuentas.length === 0 && <EstadoVacio>No hay cuentas de Mercado Libre conectadas.</EstadoVacio>}

      {!consulta && cuentas.length > 0 && (
        <EstadoVacio>Elige el mes y la cuenta, y toca “Consultar Mercado Libre”. La consulta lee una cuenta a la vez.</EstadoVacio>
      )}

      {consulta && (
        <>
          {consulta.cuentas
            .filter((c) => c.avisos.length > 0)
            .map((c) =>
              c.avisos.map((aviso, i) => (
                <p key={`${c.cuentaId}-${i}`} className={c.estado === "error" ? styles.avisoError : styles.suave}>
                  {c.apodo}: {aviso}
                </p>
              ))
            )}

          <section className={styles.gridKpi}>
            {GRUPOS.map((g) => (
              <TarjetaKpi
                key={g.clave}
                titulo={g.titulo}
                valor={totales(consulta.clasificados[g.clave].totales)}
                detalle={[`${consulta.clasificados[g.clave].cargos.length} cargos. ${g.ayuda}`]}
              />
            ))}
          </section>

          {GRUPOS.map((g) => (
            <Tarjeta key={g.clave}>
              <h2 className={styles.tituloSeccion}>{g.titulo}</h2>
              <TablaCargos cargos={consulta.clasificados[g.clave].cargos} apodo={apodo} />
            </Tarjeta>
          ))}
        </>
      )}
    </>
  );
}

function TablaCargos({ cargos, apodo }: { cargos: CargoMlClasificado[]; apodo: Map<string, string> }) {
  if (cargos.length === 0) return <EstadoVacio>Sin cargos en este grupo.</EstadoVacio>;
  return (
    <Tabla scroll encabezados={["Fecha", "Cuenta", "Concepto", "Detalle", { clave: "monto", contenido: "Monto", numerica: true }]}>
      {cargos.map((c) => (
        <FilaTabla key={c.idCargo}>
          <CeldaTabla>{c.fecha ? c.fecha.slice(0, 10) : "—"}</CeldaTabla>
          <CeldaTabla>{apodo.get(c.cuentaId) ?? "—"}</CeldaTabla>
          <CeldaTabla>{c.concepto}</CeldaTabla>
          <CeldaTabla>{c.detalle}</CeldaTabla>
          <CeldaTabla numerica>{formatearMonedaIso(c.monto, c.moneda)}</CeldaTabla>
        </FilaTabla>
      ))}
    </Tabla>
  );
}
