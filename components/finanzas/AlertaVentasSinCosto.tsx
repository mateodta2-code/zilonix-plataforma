import Link from "next/link";
import { mostrarMonto } from "@/lib/finanzas/montos";
import type { AlertaVentasSinCosto as Alerta } from "@/lib/finanzas/ventas-pantalla";
import estilos from "./ventasUtilidad.module.css";

// Recuadro de aviso arriba de los KPI de Finanzas → Ventas (pestaña
// Ventas, Sharel 3-dic-2026): cuántas ventas del rango y filtros actuales
// no tienen costo, cuánto recaudo queda fuera de la utilidad y cada venta
// con su cuenta, su orden y sus SKU. Caso real que lo motivó: orden
// #2000019937416708, cuenta ANTONICO, FULBEN5952X25 «FALTA COSTO».
//
// Si la maestra YA puede costear el SKU (el costo se cargó o se amplió la
// regla de combos después de importar la venta), cargar el costo de nuevo
// no arregla nada: la venta guarda una foto congelada. Ahí se manda a
// «Aplicar costos de la maestra» / «Recalcular costo» (los paneles de
// esta misma página), no a «Cargar costo».
type Props = {
  alerta: Alerta;
  // SKU que la maestra ya costea (leerSkusConCostoEnMaestra).
  yaEnMaestra: ReadonlySet<string>;
  // Los paneles de aplicar/recalcular solo salen con finanzas.modificar.
  puedeAplicar: boolean;
};

function hrefCargarCosto(sku: string): string {
  return `/panel/finanzas/maestra-sku/editar?sku=${encodeURIComponent(sku)}`;
}

export function AlertaVentasSinCosto({ alerta, yaEnMaestra, puedeAplicar }: Props) {
  const hayParaAplicar = alerta.filas.some((f) => f.skus.some((s) => s !== null && yaEnMaestra.has(s)));
  return (
    <section className={estilos.alertaSinCosto} aria-labelledby="titulo-alerta-sin-costo" role="status">
      <h2 id="titulo-alerta-sin-costo" className={estilos.tituloSeccion}>
        Ventas sin costo en la tabla maestra
      </h2>
      <p className={estilos.alertaSinCostoResumen}>
        <strong>
          {alerta.ventas} {alerta.ventas === 1 ? "venta" : "ventas"}
        </strong>{" "}
        sin costo en este rango · <strong>{mostrarMonto(alerta.recaudo)}</strong> de recaudo fuera de la utilidad.
      </p>
      {hayParaAplicar && (
        <p className={estilos.suave}>
          Algunos SKU ya tienen costo en la maestra, pero estas ventas se guardaron antes.{" "}
          {puedeAplicar ? (
            <>
              Usa <a href="#titulo-aplicar-costos" className={estilos.enlace}>Aplicar costos de la maestra</a> o{" "}
              <a href="#titulo-recalculo" className={estilos.enlace}>Recalcular costo</a> para que tomen el costo.
            </>
          ) : (
            "Pide a quien administra Finanzas que aplique los costos de la maestra."
          )}
        </p>
      )}
      <ul className={estilos.alertaSinCostoLista}>
        {alerta.filas.map((f) => (
          <li key={f.pedidoId}>
            <Link href={`/panel/finanzas/ventas/${f.pedidoId}`} className={estilos.enlace}>
              #{f.pedidoIdExterno || f.pedidoId}
            </Link>{" "}
            · {f.cuenta} · {mostrarMonto(f.recaudo)} ·{" "}
            {f.skus.map((sku, i) => (
              <span key={sku ?? `sin-sku-${i}`}>
                {i > 0 && ", "}
                {sku === null ? (
                  <span className={estilos.suave}>sin SKU</span>
                ) : yaEnMaestra.has(sku) ? (
                  <>
                    <code>{sku}</code> <span className={estilos.alertaSinCostoChip}>ya tiene costo, falta aplicar</span>
                  </>
                ) : (
                  <>
                    <code>{sku}</code>{" "}
                    <Link href={hrefCargarCosto(sku)} className={estilos.enlace}>
                      Cargar costo
                    </Link>
                  </>
                )}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
