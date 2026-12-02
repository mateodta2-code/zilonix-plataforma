import Link from "next/link";
import { listarBodegasPublicas, listarConvenios } from "@/lib/convenios/bodegas";
import { listarDespachosConvenioComoDuena } from "@/lib/convenios/despachos";
import { stockEnBodegasConConvenio } from "@/lib/convenios/stock";
import { formatearMonedaIso } from "@/lib/ml/sitios";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { FotoConZoom } from "@/components/marco/FotoConZoom";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import { listarTerceros } from "@/lib/terceros";
import { ETIQUETA_ESTADO_CONVENIO, transicionesPermitidas, type EstadoConvenio } from "@/lib/convenios/reglas";
import { decidirConvenioAction, solicitarConvenioAction } from "@/app/panel/configuracion/actions";
import { Boton } from "@/components/marco/Boton";
import { Chip, type EstadoChip } from "@/components/marco/Chip";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { Tarjeta } from "@/components/marco/Tarjeta";
import styles from "@/app/panel/inventario/inventario.module.css";

const COLOR_ESTADO: Record<EstadoConvenio, EstadoChip> = { pendiente: "advertencia", activo: "exito", pausado: "neutro", rechazado: "peligro", revocado: "peligro" };
const ETIQUETA_ACCION: Record<string, string> = { activo: "Aprobar", rechazado: "Rechazar", pausado: "Pausar", revocado: "Revocar" };

// Modo del convenio (Refs #830), para que la dueña sepa qué aprueba.
function textoModo(c: { modo: string; terceroNombre: string | null }): string {
  return c.modo === "proveedor" ? `como proveedor «${c.terceroNombre ?? "sin nombre"}» (sin descontar stock)` : "como bodega (descuenta stock)";
}

// Sección «Convenios» al final de Configuración → Bodegas (pedido de Mateo,
// 28-nov). Como dueña: solicitudes de otros vendedores y vendedores con
// convenio. Como vendedora: bodegas públicas disponibles, con sus productos.
export async function SeccionConvenios({ empresaId, usuarioId, puedeDecidir }: { empresaId: string; usuarioId: string; puedeDecidir: boolean }) {
  const [convenios, publicas, despachos, terceros, stockConvenio] = await Promise.all([
    listarConvenios(empresaId),
    listarBodegasPublicas(empresaId),
    listarDespachosConvenioComoDuena(empresaId, {}, 500),
    listarTerceros(empresaId),
    stockEnBodegasConConvenio(usuarioId, empresaId),
  ]);
  const hayConvenioBodega = convenios.comoVendedora.some((c) => c.estado === "activo" && c.modo === "bodega");
  // Solo los terceros activos de tipo proveedor de producto de la maestra.
  const proveedores = terceros.filter((t) => t.tipo === "proveedor_producto");
  const conteoDespachos = new Map<string, number>();
  for (const d of despachos) conteoDespachos.set(d.convenioId, (conteoDespachos.get(d.convenioId) ?? 0) + 1);
  const yaTiene = new Map(convenios.comoVendedora.map((c) => [c.bodegaId, c]));
  const pendientes = convenios.comoDuena.filter((c) => c.estado === "pendiente");
  const resto = convenios.comoDuena.filter((c) => c.estado !== "pendiente");

  return (
    <>
      <div style={{ height: 24 }} />
      <h2>Convenios con otras empresas</h2>
      <p className={styles.detalle}>Vende desde la bodega de otra empresa o deja que otros vendan desde las tuyas (bodegas públicas).</p>
      <Tarjeta>
        <h3>Solicitudes pendientes</h3>
        {pendientes.length === 0 ? (
          <EstadoVacio>No tienes solicitudes pendientes.</EstadoVacio>
        ) : (
          pendientes.map((c) => (
            <form key={c.id} action={decidirConvenioAction} className={styles.filaForm}>
              <input type="hidden" name="convenioId" value={c.id} />
              <p>
                <strong>{c.vendedoraNombre}</strong> pide vender desde <strong>{c.bodegaNombre}</strong> {textoModo(c)} · {c.creadoTs.toLocaleDateString("es-CO", { timeZone: "America/Bogota" })}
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
        <h3>Vendedores con convenio en mis bodegas</h3>
        {resto.length === 0 ? (
          <EstadoVacio>Aún nadie vende desde tus bodegas. Haz pública una bodega en la pestaña Bodegas.</EstadoVacio>
        ) : (
          resto.map((c) => (
            <form key={c.id} action={decidirConvenioAction} className={styles.filaForm}>
              <input type="hidden" name="convenioId" value={c.id} />
              <p>
                <strong>{c.vendedoraNombre}</strong> · {c.bodegaNombre} · {textoModo(c)} <Chip estado={COLOR_ESTADO[c.estado as EstadoConvenio]}>{ETIQUETA_ESTADO_CONVENIO[c.estado as EstadoConvenio]}</Chip>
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
        <h3>Stock en bodegas con convenio</h3>
        {!hayConvenioBodega ? (
          <EstadoVacio>Cuando tengas un convenio de bodega aprobado, aquí verás el stock de tus SKU.</EstadoVacio>
        ) : stockConvenio.length === 0 ? (
          <EstadoVacio>Ninguno de tus SKU está en las bodegas con convenio. Revisa que el código de tu maestra sea igual al de la dueña.</EstadoVacio>
        ) : (
          <>
            <p className={styles.detalle}>Solo lectura: unidades disponibles hoy de tus SKU. «Mi costo» es el de tu maestra, no el de la dueña.</p>
            <Tabla
              encabezados={[
                "Foto",
                "Bodega",
                "SKU",
                "Producto",
                { clave: "costo", contenido: "Mi costo", numerica: true },
                { clave: "disponible", contenido: "Disponible", numerica: true },
              ]}
            >
              {stockConvenio.map((f) => (
                <FilaTabla key={`${f.bodegaId}-${f.sku}`}>
                  <CeldaTabla>
                    {f.fotoUrl ? (
                      <FotoConZoom src={f.fotoUrl} alt={f.nombre} claseMiniatura={styles.miniatura} />
                    ) : (
                      <div className={`${styles.miniatura} ${styles.miniaturaVacia} ${styles.detalle}`}>Sin foto</div>
                    )}
                  </CeldaTabla>
                  <CeldaTabla>
                    {f.bodegaNombre}
                    <span className={styles.detalle}> · de {f.duenaNombre}</span>
                  </CeldaTabla>
                  <CeldaTabla>
                    <SkuCopiable sku={f.sku} />
                  </CeldaTabla>
                  <CeldaTabla>{f.nombre}</CeldaTabla>
                  <CeldaTabla numerica>{f.miCosto === null ? <span className={styles.detalle}>Sin costo</span> : formatearMonedaIso(f.miCosto, "COP")}</CeldaTabla>
                  <CeldaTabla numerica>{f.disponible === 0 ? <Chip estado="peligro">0</Chip> : f.disponible}</CeldaTabla>
                </FilaTabla>
              ))}
            </Tabla>
          </>
        )}
      </Tarjeta>

      <div style={{ height: 16 }} />
      <Tarjeta>
        <h3>Bodegas disponibles de otras empresas</h3>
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
                  {c && <span className={styles.detalle}> · {textoModo(c)}</span>}
                </p>
                <Link href={`/panel/configuracion/convenios/${b.bodegaId}`}>Ver productos</Link>
                {puedePedir && (
                  <select name="terceroId" className="zx-control" aria-label="Tipo de convenio" defaultValue={c?.modo === "proveedor" ? (c.terceroId ?? "") : ""}>
                    <option value="">Bodega: despacha de su stock</option>
                    {proveedores.length > 0 && (
                      <optgroup label="Proveedor: no descuenta su stock">
                        {proveedores.map((t) => (
                          <option key={t.id} value={t.id}>
                            Proveedor · {t.nombre}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                )}
                {puedePedir && <span className={styles.detalle}> · En los dos modos se ve el precio de venta.</span>}
                {puedePedir && <Boton type="submit">{c ? "Volver a pedir convenio" : "Pedir convenio"}</Boton>}
              </form>
            );
          })
        )}
      </Tarjeta>
    </>
  );
}
