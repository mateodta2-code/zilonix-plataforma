import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerMiMembresia } from "@/lib/membresias";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { tienePermiso } from "@/lib/roles";
import { normalizarParametro } from "@/lib/filtros-listado";
import { listarCuentasConectadas } from "@/lib/ml/cuentas";
import {
  agruparDespachosPorDia,
  contarDespachosYaRecogidosSinImprimir,
  listarDespachosYaImpresos,
  listarItemsPorEnvio,
  DIAS_VENTANA_DESPACHADOS,
  esFlex,
  estadoPlazo,
  ETIQUETA_TIPO_DESPACHO,
  etiquetaEstadoEnvio,
  fechaDespachoDe,
  formatoPlazoChip,
  listarCuentasConErrorDespacho,
  listarDespachosFiltrados,
  listarTarjetasDespacho,
  TAMANO_PAGINA_DESPACHOS,
  TIPOS_DESPACHO_FILTRO,
  VENTANA_DESHACER_MS,
  type PestañaDespachos,
} from "@/lib/ml/despachos";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { Pestanas } from "@/components/marco/Pestanas";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { listarDomiciliariosAsignables, listarEntregasDePedidos } from "@/lib/entregas/entregas";
import { listarNovedadesDeEntregas } from "@/lib/entregas/novedades";
import { listarBodegasQueAtiendenEmpresa } from "@/lib/bodega/empresas";
import { listarDespachosBodegaDePedidos } from "@/lib/bodega/despachos";
import { AsignarDomiciliario } from "./AsignarDomiciliario";
import { EnviarABodega } from "./EnviarABodega";
import { EnviarAConvenio } from "./EnviarAConvenio";
import { DespachoConvenioFila } from "./DespachoConvenioFila";
import { listarConvenios } from "@/lib/convenios/bodegas";
import { motivosSinDespachoAutomatico } from "@/lib/convenios/auto-despacho";
import { listarOrdenesFalabellaParaConvenio } from "@/lib/convenios/auto-despacho-falabella";
import { ConvenioFalabellaVendedora, type OrdenFalabellaConvenioVista } from "./ConvenioFalabellaVendedora";
import { listarDespachosConvenioComoDuenaConContexto, listarDespachosConvenioDePedidos, listarDevueltosComoVendedora } from "@/lib/convenios/despachos";
import { ETIQUETA_MOTIVO_DEVOLUCION, type MotivoDevolucionConvenio } from "@/lib/convenios/reglas";
import { DevueltosConvenio } from "./DevueltosConvenio";
import { alertasStockConvenioComoDuena, alertasStockConvenioComoVendedora, ETIQUETA_ALERTA_STOCK_CONVENIO, skusSinMaestraPorDespacho } from "@/lib/convenios/alertas-stock";
import { AutoRefrescoDespachos } from "./AutoRefrescoDespachos";
import { FiltrosVentasOtrosVendedores } from "./FiltrosVentasOtrosVendedores";
import { ImpresionMasivaForm, type FilaImpresionMasiva } from "./ImpresionMasivaForm";
import { SincronizarAhoraCliente } from "./SincronizarAhoraCliente";
import { TarjetaDespachoCliente } from "./TarjetaDespachoCliente";
import styles from "./page.module.css";

// Las 3 pestañas reales de la pantalla — "impresion" es nueva
// (reportado por Mateo: la impresión masiva vivía adentro de
// Pendientes, mezclada con las tarjetas). listarTarjetasDespacho solo
// conoce "pendientes"/"despachados" (lib/ml/despachos.ts) — en
// "impresion" ni siquiera se le llama, no hace falta esa data acá.
type PestañaPagina = "pendientes" | "despachados" | "impresion" | "convenios";

function formatoFechaColombia(fecha: Date | string): string {
  return new Date(fecha).toLocaleString("es-CO", { timeZone: "America/Bogota" });
}

// Etiquetas de tarjeta (con emoji) — punto 5 de la tarea, confirmado
// contra el Zilonix OS actual (LOGISTIC_LABELS en
// components/negocio/MercadoLibreDespachos.js). Distinto de
// ETIQUETA_TIPO_DESPACHO (lib/ml/despachos.ts, texto plano): esa sigue
// siendo la del filtro y de la tabla compacta de impresión masiva,
// esta es solo para el badge grande de la tarjeta.
const ETIQUETA_TIPO_TARJETA: Record<string, string> = {
  self_service: "⚡ Flex",
  xd_drop_off: "📍 Agencia (Places)",
  cross_docking: "🚚 Colecta",
  otro: "Otro",
};

// Issue #323 — igual que en Pedidos: el botón a /panel/conectar-ml
// (pide configuracion.consultar) solo sale si el rol de esta persona
// puede entrar ahí, nunca manda a un "sin acceso".
async function puedeConsultarConfiguracion(usuarioId: string, empresaId: string): Promise<boolean> {
  try {
    await requierePermiso(usuarioId, empresaId, "configuracion", "consultar");
    return true;
  } catch (error) {
    if (error instanceof SinPermisoError) return false;
    throw error;
  }
}

function hrefConFiltros(base: Record<string, string | undefined>, cambios: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  const combinados = { ...base, ...cambios };
  for (const [clave, valor] of Object.entries(combinados)) {
    if (valor) params.set(clave, valor);
  }
  const qs = params.toString();
  return qs ? `/panel/despachos?${qs}` : "/panel/despachos";
}

// Fase 1 de Despachos (issue "Despachos") — tarjetas agrupadas por
// plazo, en vez de la tabla simple de la tarea 2.10. La impresión
// masiva de siempre (listarDespachosPendientes/obtenerEtiquetasPdf,
// más abajo) se mantiene intacta — mismo alcance, mismo Route
// Handler — pero reportado por Mateo tras el PR #312: mezclada con
// las tarjetas de Pendientes se perdía de vista. Ahora vive en su
// propia pestaña ("Impresión masiva de guías"), al lado de
// "Despachados" (antes "Despachados hoy" — ahora muestra los últimos
// DIAS_VENTANA_DESPACHADOS días, no solo hoy).
export default async function DespachosPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) redirect("/crear-empresa");

  try {
    await requierePermiso(usuario.id, empresa.id, "ventas", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    const miMembresia = await obtenerMiMembresia(usuario.id, empresa.id);
    return <SinAcceso mensaje={`Tu rol (${miMembresia?.rolNombre ?? "sin rol"}) no tiene acceso a esta pantalla.`} />;
  }
  const miMembresia = await obtenerMiMembresia(usuario.id, empresa.id);
  const puedeModificar = Boolean(miMembresia && tienePermiso(miMembresia.permisos, "ventas", "modificar"));
  // Issue "pendientes no muestra venta nueva" — "Sincronizar ahora"
  // (Pendientes) llama a traerVentasDelMes, que escribe en
  // pedidos_finanzas: mismo permiso que ya exige esa función en
  // Finanzas ("finanzas"/"modificar"), nunca "ventas"/"modificar"
  // (eso es solo para marcar/deshacer despachado, acá mismo).
  const puedeSincronizar = Boolean(miMembresia && tienePermiso(miMembresia.permisos, "finanzas", "modificar"));

  const cuentaFiltro = normalizarParametro(searchParams.cuenta);
  const tipoFiltro = normalizarParametro(searchParams.tipo);
  const valorPestaña = normalizarParametro(searchParams.pestaña);
  const pestañaFiltro: PestañaPagina =
    valorPestaña === "despachados" ? "despachados" : valorPestaña === "impresion" ? "impresion" : valorPestaña === "convenios" ? "convenios" : "pendientes";
  // listarTarjetasDespacho solo distingue pendientes/despachados — en
  // la pestaña de impresión ni siquiera hace falta pedirle esa data
  // (ni gastar el backfill de plazo/refresco de estado en vivo por
  // algo que no se va a mostrar).
  const pestañaParaTarjetas: PestañaDespachos = pestañaFiltro === "despachados" ? "despachados" : "pendientes";

  const [cuentas, cuentasConError, tarjetas, puedeConectarMl] = await Promise.all([
    listarCuentasConectadas(empresa.id),
    listarCuentasConErrorDespacho(empresa.id),
    pestañaFiltro === "impresion" || pestañaFiltro === "convenios" ? Promise.resolve([]) : listarTarjetasDespacho(empresa.id, { cuentaId: cuentaFiltro, tipo: tipoFiltro, pestaña: pestañaParaTarjetas }),
    puedeConsultarConfiguracion(usuario.id, empresa.id),
  ]);
  const ahora = new Date();
  // Issue #627 — solo Flex (entrega local) en Pendientes puede ir a un domiciliario.
  const refsLocales = pestañaFiltro === "pendientes" ? tarjetas.filter((t) => esFlex(t.logisticType)).map((t) => t.pedidoIdExterno) : [];
  const [domiciliarios, entregasAsignadas] = refsLocales.length > 0
    ? await Promise.all([listarDomiciliariosAsignables(empresa.id), listarEntregasDePedidos(empresa.id, "mercadolibre", refsLocales)])
    : [[], []];
  const entregaPorPedido = new Map(entregasAsignadas.map((e) => [e.pedidoReferencia, e]));
  // Domi-4 — novedades que reportó el domiciliario en esas entregas.
  const novedades = await listarNovedadesDeEntregas(empresa.id, entregasAsignadas.map((e) => e.id));
  // Issue #628 — pedidos de Pendientes que ya se enviaron a la bodega 3PL y si
  // ya los preparó. Solo se consulta si la empresa tiene una bodega ligada y activa.
  const tieneBodega = pestañaFiltro === "pendientes" && (await listarBodegasQueAtiendenEmpresa(empresa.id)).some((b) => b.estado === "activa");
  const despachosBodega = tieneBodega ? await listarDespachosBodegaDePedidos(empresa.id, tarjetas.map((t) => t.pedidoIdExterno)) : [];
  const bodegaPorPedido = new Map(despachosBodega.map((b) => [b.numeroPedido, b]));
  // Despachados agrupa por la fecha REAL del despacho (fechaDespachoDe:
  // despachado_ts si una persona lo marcó, si no actualizado_ts), no
  // por fecha de venta — un pedido vendido hace 10 días pero
  // despachado hoy tiene que caer en "Hoy".
  // Convenios (28-nov): como vendedora, los convenios activos a los que puede
  // mandar un pedido; como dueña, las ventas de otros que salen de sus bodegas.
  const convenios = await listarConvenios(empresa.id);
  const conveniosActivos = convenios.comoVendedora.filter((c) => c.estado === "activo");
  // Tiendas con convenio vigente (una por vendedora) para los chips, aunque tengan 0 ventas.
  const tiendasConvenio = [
    ...new Map(
      convenios.comoDuena
        .filter((c) => c.estado === "activo" || c.estado === "pausado")
        .map((c) => [c.empresaVendedoraId, { id: c.empresaVendedoraId, nombre: c.vendedoraNombre }] as const),
    ).values(),
  ];
  const esDuenaDeConvenios =convenios.comoDuena.some((c) => c.estado !== "pendiente" && c.estado !== "rechazado");
  const despachosConvenioDuenaSinOrden = pestañaFiltro === "convenios" ? await listarDespachosConvenioComoDuenaConContexto(usuario.id, empresa.id) : [];
  // Regla 4-dic: los pedidos sin stock o con SKU inexistente van arriba y
  // destacados (el aviso se calcula al mostrar, con el saldo de hoy).
  const alertasStockDuena = await alertasStockConvenioComoDuena(empresa.id, despachosConvenioDuenaSinOrden.map((x) => x.despacho));
  const despachosConvenioDuena = [...despachosConvenioDuenaSinOrden].sort((a, b) => Number(alertasStockDuena.has(b.despacho.id)) - Number(alertasStockDuena.has(a.despacho.id)));
  const convenioPorPedido =
    conveniosActivos.length > 0 || convenios.comoVendedora.length > 0
      ? await listarDespachosConvenioDePedidos(empresa.id, tarjetas.map((t) => t.pedidoIdExterno))
      : new Map();
  const alertasStockVendedora = await alertasStockConvenioComoVendedora(empresa.id, [...convenioPorPedido.values()]);
  // SKU que la dueña tiene pero que faltan en la maestra de esta empresa (Refs #855).
  const skusSinMaestraVendedora = await skusSinMaestraPorDespacho(empresa.id, [...convenioPorPedido.values()]);
  const motivoNoAutomatico =
    pestañaFiltro === "pendientes" && conveniosActivos.length > 0
      ? await motivosSinDespachoAutomatico(empresa.id, tarjetas.map((t) => t.pedidoIdExterno).filter((n) => !convenioPorPedido.has(n)))
      : new Map<string, string>();
  const convenioNombrePorId = new Map(convenios.comoVendedora.map((c) => [c.id, c.bodegaNombre]));
  const duenaPorConvenio = new Map(convenios.comoVendedora.map((c) => [c.id, c.duenaNombre]));
  // «<Dueña> no pudo despachar» (Refs #855): como vendedora, los despachos que
  // la bodega devolvió; van arriba de todo en todas las pestañas propias.
  const devueltos = convenios.comoVendedora.length > 0 && pestañaFiltro !== "convenios" ? await listarDevueltosComoVendedora(empresa.id) : [];
  // Refs #855: las órdenes de Falabella de esta vendedora en el convenio de bodega.
  const ordenesFalabella: OrdenFalabellaConvenioVista[] = [];
  if (pestañaFiltro === "pendientes" && convenios.comoVendedora.length > 0) {
    const ordenes = await listarOrdenesFalabellaParaConvenio(empresa.id, ahora);
    const despachosFalabella = await listarDespachosConvenioDePedidos(empresa.id, ordenes.map((o) => o.numero), "falabella");
    const [alertas, sinMaestra] = await Promise.all([
      alertasStockConvenioComoVendedora(empresa.id, [...despachosFalabella.values()]),
      skusSinMaestraPorDespacho(empresa.id, [...despachosFalabella.values()]),
    ]);
    for (const o of ordenes) {
      const d = despachosFalabella.get(o.numero);
      ordenesFalabella.push({
        ...o,
        convenio: d
          ? {
              estado: d.estado,
              bodega: convenioNombrePorId.get(d.convenioId) ?? "convenio",
              guia: d.guia,
              alertaStock: alertas.has(d.id) ? ETIQUETA_ALERTA_STOCK_CONVENIO[alertas.get(d.id)!] : null,
              skusSinMaestra: sinMaestra.get(d.id) ?? [],
            }
          : null,
        motivoSinDespacho: d ? null : o.motivoSinDespacho,
      });
    }
  }
  const grupos = agruparDespachosPorDia(tarjetas, ahora, pestañaFiltro === "despachados" ? fechaDespachoDe : undefined);

  const filtrosBase = { cuenta: cuentaFiltro, tipo: tipoFiltro };

  return (
    <>
      <EncabezadoPagina
        titulo="Despachos"
        descripcion={
          <>
            Órdenes ya pagas, listas para empacar — no incluye Full.
            <span className={styles.ultimaActualizacion}> Actualizado: {formatoFechaColombia(ahora)}.</span>
          </>
        }
      />

      {cuentasConError.length > 0 && (
        <div className={styles.aviso}>
          <p className={styles.avisoTitulo}>No se pudieron revisar estas cuentas de Mercado Libre:</p>
          <ul className={styles.avisoLista}>
            {cuentasConError.map((c) => (
              <li key={c.cuentaId}>
                <strong>{c.nickname}</strong> — {c.motivo}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Pestanas
        pestanas={[
          { etiqueta: "Pendientes", href: hrefConFiltros(filtrosBase, { pestaña: undefined }), activa: pestañaFiltro === "pendientes" },
          { etiqueta: "Despachados", href: hrefConFiltros(filtrosBase, { pestaña: "despachados" }), activa: pestañaFiltro === "despachados" },
          { etiqueta: "Impresión masiva de guías", href: hrefConFiltros(filtrosBase, { pestaña: "impresion" }), activa: pestañaFiltro === "impresion" },
          ...(esDuenaDeConvenios ? [{ etiqueta: "Ventas de otros vendedores", href: hrefConFiltros(filtrosBase, { pestaña: "convenios" }), activa: pestañaFiltro === "convenios" }] : []),
        ]}
      />

      <DevueltosConvenio
        puedeModificar={puedeModificar}
        devueltos={devueltos.map(({ despacho: d, slaExpectedDate }) => ({
          id: d.id,
          duena: duenaPorConvenio.get(d.convenioId) ?? "La bodega",
          numeroPedido: d.numeroPedido,
          motivo: d.motivoDevolucion,
          nota: d.notaDevolucion,
          chipPlazo: formatoPlazoChip(slaExpectedDate) ?? (d.marketplace === "falabella" ? "Sin plazo" : null),
          estadoPlazo: estadoPlazo(slaExpectedDate, ahora),
          lineas: d.lineas.map((l) => ({ sku: l.sku, cantidad: l.cantidad, titulo: l.titulo })),
        }))}
      />

      {pestañaFiltro === "convenios" ? (
        despachosConvenioDuena.length === 0 && tiendasConvenio.length === 0 ? (
          <EstadoVacio>Ningún vendedor con convenio ha enviado pedidos a tus bodegas todavía.</EstadoVacio>
        ) : (
          <FiltrosVentasOtrosVendedores
            tiendas={tiendasConvenio}
            // Rango de fechas en la URL para que sobreviva a una recarga (el cliente lo valida).
            desdeInicial={normalizarParametro(searchParams.desde)}
            hastaInicial={normalizarParametro(searchParams.hasta)}
            items={despachosConvenioDuena.map(({ despacho: d, contexto: c }) => {
              // Logística: la del envío vivo de la vendedora; si no hay, la
              // que se copió al enviar el pedido (despachos_convenio.tipo_envio).
              const logistica = c?.logisticType ?? d.tipoEnvio;
              const nodo = (
                <DespachoConvenioFila
                  puedeModificar={puedeModificar}
                  // La guía NO depende del stock ni del SKU (la alerta se conserva en la
                  // tarjeta, #928/#943) y Flex (self_service) tampoco se excluye: igual
                  // que en Pendientes; si ML rechaza una guía, el error sale en la tarjeta.
                  puedeImprimirGuia={d.marketplace === "ml" && c?.status === "ready_to_ship" && logistica !== "fulfillment"}
                  d={{
                    id: d.id,
                    vendedora: d.vendedoraNombre,
                    automatico: d.automatico,
                    marketplace: d.marketplace,
                    cuentaNickname: c?.cuentaNickname ?? null,
                    numeroPedido: d.numeroPedido,
                    comprador: null,
                    fecha: c?.fechaPedido ?? d.creadoTs,
                    estado: d.estado === "pendiente" ? (c?.status === "ready_to_ship" ? "listo" : "pendiente") : d.estado,
                    motivoDevolucion: d.motivoDevolucion,
                    notaDevolucion: d.notaDevolucion,
                    etiquetaTipo: logistica ? (ETIQUETA_TIPO_TARJETA[logistica] ?? ETIQUETA_TIPO_TARJETA.otro) : null,
                    esFlex: esFlex(logistica),
                    chipPlazo: formatoPlazoChip(c?.slaExpectedDate ?? null),
                    estadoPlazo: estadoPlazo(c?.slaExpectedDate ?? null, ahora),
                    guia: d.guia,
                    alertaStock: alertasStockDuena.has(d.id) ? ETIQUETA_ALERTA_STOCK_CONVENIO[alertasStockDuena.get(d.id)!] : null,
                    lineas: d.lineas.map((l) => ({
                      clave: l.sku,
                      itemIdExterno: c?.items.get(l.sku)?.itemIdExterno ?? null,
                      titulo: l.titulo ?? l.sku,
                      cantidad: l.cantidad,
                      skuCodigo: l.sku,
                      imagenUrl: c?.items.get(l.sku)?.imagenUrl ?? null,
                      precioUnitario: l.precioUnitario,
                      piezas: l.piezas,
                    })),
                  }}
                />
              );
              // Texto de búsqueda sin datos del comprador (la dueña nunca los ve).
              const textoBusqueda = [d.numeroPedido, d.guia, d.marketplace === "falabella" ? "falabella" : null, d.vendedoraNombre, c?.cuentaNickname, ...d.lineas.flatMap((l) => [l.titulo, l.sku])]
                .filter(Boolean)
                .join(" ")
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .toLowerCase();
              // Misma fecha que muestra la fila (pedido, o creación del despacho).
              const fecha = new Date(c?.fechaPedido ?? d.creadoTs).toISOString();
              return { id: d.id, tiendaId: d.empresaVendedoraId, tienda: d.vendedoraNombre, estado: d.estado, fecha, textoBusqueda, nodo };
            })}
          />
        )
      ) : pestañaFiltro === "impresion" ? (
        <ImpresionMasiva empresaId={empresa.id} usuarioId={usuario.id} />
      ) : (
        <>
          <AutoRefrescoDespachos />
          {pestañaFiltro === "pendientes" && puedeSincronizar && <SincronizarAhoraCliente />}

          <form method="get" className={styles.filtros}>
            <input type="hidden" name="pestaña" value={pestañaFiltro} />
            <Campo etiqueta="Cuenta">
              <select name="cuenta" defaultValue={cuentaFiltro ?? ""} className="zx-control">
                <option value="">Todas</option>
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nickname}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Tipo">
              <select name="tipo" defaultValue={tipoFiltro ?? ""} className="zx-control">
                <option value="">Todos</option>
                {TIPOS_DESPACHO_FILTRO.map((t) => (
                  <option key={t} value={t}>
                    {ETIQUETA_TIPO_DESPACHO[t]}
                  </option>
                ))}
              </select>
            </Campo>
            <div className={styles.accionesFiltro}>
              <Boton type="submit">
                Filtrar
              </Boton>
              {(cuentaFiltro || tipoFiltro) && (
                <BotonLink href={hrefConFiltros({}, { pestaña: pestañaFiltro })} variante="fantasma">
                  Limpiar filtros
                </BotonLink>
              )}
            </div>
          </form>

          {tarjetas.length === 0 ? (
            <EstadoVacio>
              {cuentas.length === 0 ? (
                // Issue #323 — el problema real no es "no hay despachos
                // pendientes", es que todavía no hay ninguna cuenta de
                // Mercado Libre conectada: sin eso nunca va a aparecer nada.
                // El botón solo sale con configuracion.consultar.
                puedeConectarMl ? (
                  <span className={styles.vacioConAccion}>
                    Para ver tus despachos, primero conecta tu cuenta de Mercado Libre.
                    <BotonLink href="/panel/conectar-ml" variante="primario">
                      Conectar Mercado Libre
                    </BotonLink>
                  </span>
                ) : (
                  "Para ver tus despachos, antes hace falta conectar una cuenta de Mercado Libre."
                )
              ) : pestañaFiltro === "despachados" ? (
                `Nada despachado en los últimos ${DIAS_VENTANA_DESPACHADOS} días.`
              ) : (
                "No hay despachos pendientes por ahora. Aparecen solos acá cuando Mercado Libre marca un pedido como pago."
              )}
            </EstadoVacio>
          ) : (
            grupos.map((grupo) => (
              <section key={grupo.etiqueta} className={styles.grupoDia}>
                <h2 className={styles.tituloGrupo}>{grupo.etiqueta}</h2>
                <div className={styles.listaAncha}>
                  {grupo.despachos.map((d) => (
                    <div key={d.id}>
                    <TarjetaDespachoCliente
                      key={d.id}
                      id={d.id}
                      logisticType={d.logisticType}
                      status={d.status}
                      estadoTraducido={etiquetaEstadoEnvio(d.status, null)}
                      despachadoTs={d.despachadoTs}
                      guiaVistaTs={d.guiaVistaTs}
                      cuentaNickname={d.cuentaNickname}
                      pedidoIdExterno={d.pedidoIdExterno}
                      fechaPedido={d.fechaPedido}
                      comprador={d.comprador}
                      bodegaAsignada={d.bodegaAsignada}
                      items={d.items}
                      etiquetaTipo={ETIQUETA_TIPO_TARJETA[d.logisticType ?? "otro"] ?? "Otro"}
                      esFlex={esFlex(d.logisticType)}
                      chipPlazo={formatoPlazoChip(d.slaExpectedDate)}
                      estadoPlazo={estadoPlazo(d.slaExpectedDate, ahora)}
                      estadoEnvioTexto={etiquetaEstadoEnvio(d.status, d.substatus)}
                      origenDespacho={d.origenDespacho}
                      imprimible={d.imprimible}
                      puedeModificar={puedeModificar}
                      ventanaDeshacerMs={VENTANA_DESHACER_MS}
                    />
                    {tieneBodega && pestañaFiltro === "pendientes" && (
                      <EnviarABodega
                        pedidoIdExterno={d.pedidoIdExterno}
                        puedeModificar={puedeModificar}
                        estado={bodegaPorPedido.get(d.pedidoIdExterno)?.estado ?? null}
                        bodegaNombre={bodegaPorPedido.get(d.pedidoIdExterno)?.bodegaNombre ?? null}
                      />
                    )}
                    {pestañaFiltro === "pendientes" && (conveniosActivos.length > 0 || convenioPorPedido.has(d.pedidoIdExterno)) && (
                      <EnviarAConvenio
                        pedidoIdExterno={d.pedidoIdExterno}
                        puedeModificar={puedeModificar}
                        convenios={conveniosActivos.map((c) => ({ id: c.id, etiqueta: c.modo === "proveedor" ? `${c.terceroNombre ?? c.duenaNombre} · proveedor (${c.duenaNombre})` : `${c.bodegaNombre} (${c.duenaNombre})` }))}
                        estado={
                          convenioPorPedido.get(d.pedidoIdExterno)
                            ? {
                                estado: convenioPorPedido.get(d.pedidoIdExterno)!.estado,
                                bodega: convenioNombrePorId.get(convenioPorPedido.get(d.pedidoIdExterno)!.convenioId) ?? "convenio",
                                guia: convenioPorPedido.get(d.pedidoIdExterno)!.guia,
                                automatico: convenioPorPedido.get(d.pedidoIdExterno)!.automatico,
                                alertaStock: alertasStockVendedora.has(convenioPorPedido.get(d.pedidoIdExterno)!.id)
                                  ? ETIQUETA_ALERTA_STOCK_CONVENIO[alertasStockVendedora.get(convenioPorPedido.get(d.pedidoIdExterno)!.id)!]
                                  : null,
                                skusSinMaestra: skusSinMaestraVendedora.get(convenioPorPedido.get(d.pedidoIdExterno)!.id) ?? [],
                                motivoDevolucion: convenioPorPedido.get(d.pedidoIdExterno)!.motivoDevolucion
                                  ? ETIQUETA_MOTIVO_DEVOLUCION[convenioPorPedido.get(d.pedidoIdExterno)!.motivoDevolucion as MotivoDevolucionConvenio]
                                  : null,
                                duena: duenaPorConvenio.get(convenioPorPedido.get(d.pedidoIdExterno)!.convenioId),
                              }
                            : null
                        }
                        motivoNoAutomatico={motivoNoAutomatico.get(d.pedidoIdExterno) ?? null}
                      />
                    )}
                    {puedeModificar && pestañaFiltro === "pendientes" && esFlex(d.logisticType) && (
                      <AsignarDomiciliario
                        pedidoReferencia={d.pedidoIdExterno}
                        domiciliarios={domiciliarios}
                        entrega={entregaPorPedido.get(d.pedidoIdExterno) ?? null}
                        novedades={novedades.filter((n) => n.entregaId === entregaPorPedido.get(d.pedidoIdExterno)?.id)}
                      />
                    )}
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
          <ConvenioFalabellaVendedora ordenes={ordenesFalabella} />
        </>
      )}

      <BotonLink href="/panel/pedidos" variante="fantasma" className={styles.volver}>
        Volver a pedidos
      </BotonLink>
    </>
  );
}

// Impresión masiva de siempre (tarea 2.10 / issue "tabla completa de
// despachos") — mismo alcance (imprimible=true y sin etiqueta
// impresa; mismo Route Handler, que nunca confía en lo que mande el
// formulario y revalida contra listarDespachosPendientes de nuevo).
// <Tarjeta> le da el mismo borde degradado plata-azul y fondo oscuro
// del resto de /panel. El form en sí (ImpresionMasivaForm) es
// cliente — issue "ocultar imprimir en recogidas": antes era un
// <form action=... target="_blank">, que al fallar (ej. una venta ya
// recogida en el lote) abría una pestaña con el JSON crudo del error;
// ahora pide con fetch y solo abre una pestaña (con un blob: URL
// propio) si de verdad llegó un PDF.
async function ImpresionMasiva({ empresaId, usuarioId }: { empresaId: string; usuarioId: string }) {
  const [resultado, saltadas, yaImpresas, cuentas] = await Promise.all([
    listarDespachosFiltrados(empresaId, {}),
    contarDespachosYaRecogidosSinImprimir(empresaId),
    listarDespachosYaImpresos(empresaId, TAMANO_PAGINA_DESPACHOS),
    listarCuentasConectadas(empresaId),
  ]);
  const itemsPorEnvio = await listarItemsPorEnvio(empresaId, [...resultado.despachos, ...yaImpresas].map((d) => d.shipmentIdExterno));
  const nicknamePorCuenta = new Map(cuentas.map((c) => [c.id, c.nickname]));

  const aFila = <T extends { shipmentIdExterno: string; status: string | null }>(d: T) => ({
    ...d,
    producto: itemsPorEnvio.get(d.shipmentIdExterno)?.map((i) => `${i.cantidad} x ${i.titulo}`).join(" · ") || null,
    estado: etiquetaEstadoEnvio(d.status, null),
  });
  // #879: ventas de otros vendedores que salen de las bodegas de esta empresa
  // (dueña). Solo pendientes, ready_to_ship y no Full; el POST lo revalida.
  // Un bloque por vendedora + cuenta ML (el POST no mezcla).
  const gruposConvenio = new Map<string, { titulo: string; filas: FilaImpresionMasiva[] }>();
  for (const { despacho, contexto } of await listarDespachosConvenioComoDuenaConContexto(usuarioId, empresaId, { estado: "pendiente" })) {
    if (!contexto || contexto.status !== "ready_to_ship" || contexto.logisticType === "fulfillment") continue;
    const clave = `${despacho.empresaVendedoraId}:${contexto.cuentaNickname ?? ""}`;
    const grupo = gruposConvenio.get(clave) ?? { titulo: `${despacho.vendedoraNombre} · cuenta ${contexto.cuentaNickname ?? "—"}`, filas: [] };
    grupo.filas.push({
      id: despacho.id,
      shipmentIdExterno: "",
      referencia: despacho.numeroPedido,
      logisticType: contexto.logisticType,
      status: contexto.status,
      actualizadoTs: despacho.creadoTs,
      producto: despacho.lineas.map((l) => `${l.cantidad} x ${l.titulo ?? l.sku}`).join(" · ") || null,
      estado: etiquetaEstadoEnvio(contexto.status, null),
    });
    gruposConvenio.set(clave, grupo);
  }
  const pendientesPorCuenta = agruparPorCuenta(resultado.despachos.map(aFila));
  const impresasPorCuenta = agruparPorCuenta(yaImpresas.map(aFila));

  return (
    <Tarjeta>
      <h2 className={styles.tituloGrupo}>Impresión masiva de guías</h2>
      {saltadas > 0 && (
        <p className={styles.nota}>
          {saltadas} {saltadas === 1 ? "venta no se incluye" : "ventas no se incluyen"} acá porque la transportadora ya las recogió (su guía ya no
          está disponible).
        </p>
      )}
      {resultado.total > TAMANO_PAGINA_DESPACHOS && (
        <p className={styles.nota}>
          Hay {resultado.total} pendientes de imprimir; acá salen las {TAMANO_PAGINA_DESPACHOS} más recientes. Al imprimirlas aparecen las siguientes.
        </p>
      )}
      {resultado.total === 0 ? (
        <EstadoVacio>No hay despachos pendientes de imprimir.</EstadoVacio>
      ) : (
        pendientesPorCuenta.map(([cuentaId, filas]) => (
          <section key={cuentaId}>
            <h3 className={styles.tituloCuenta}>
              Cuenta {nicknamePorCuenta.get(cuentaId) ?? "—"} ({filas.length})
            </h3>
            <ImpresionMasivaForm filas={filas} etiquetaTipo={ETIQUETA_TIPO_DESPACHO} />
          </section>
        ))
      )}
      {gruposConvenio.size > 0 && (
        <>
          <h2 className={styles.tituloGrupo}>Ventas de otros vendedores</h2>
          {[...gruposConvenio.entries()].map(([clave, g]) => (
            <section key={clave}>
              <h3 className={styles.tituloCuenta}>
                {g.titulo} ({g.filas.length})
              </h3>
              <ImpresionMasivaForm convenio filas={g.filas} etiquetaTipo={ETIQUETA_TIPO_DESPACHO} />
            </section>
          ))}
        </>
      )}
      {impresasPorCuenta.length > 0 && (
        <>
          <h2 className={styles.tituloGrupo}>Ya impresas — reimprimir</h2>
          {impresasPorCuenta.map(([cuentaId, filas]) => (
            <section key={cuentaId}>
              <h3 className={styles.tituloCuenta}>
                Cuenta {nicknamePorCuenta.get(cuentaId) ?? "—"} ({filas.length})
              </h3>
              <ImpresionMasivaForm modo="reimprimir" filas={filas} etiquetaTipo={ETIQUETA_TIPO_DESPACHO} />
            </section>
          ))}
        </>
      )}
    </Tarjeta>
  );
}

// Un grupo por cuenta de Mercado Libre, en el orden en que aparece cada
// cuenta por primera vez (la lista ya viene ordenada por fecha).
function agruparPorCuenta<T extends { cuentaMlId: string }>(filas: T[]): [string, T[]][] {
  const grupos = new Map<string, T[]>();
  for (const fila of filas) grupos.set(fila.cuentaMlId, [...(grupos.get(fila.cuentaMlId) ?? []), fila]);
  return [...grupos.entries()];
}
