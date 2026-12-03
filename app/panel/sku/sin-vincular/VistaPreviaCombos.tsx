import Link from "next/link";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { TarjetaKpi } from "@/components/marco/TarjetaKpi";
import type { EstadoCombo } from "@/lib/ml/sku-combo";
import type { VistaPreviaCombos as Vista } from "@/lib/ml/sku-combo-aplicar";
import { aplicarCombosAction } from "./actions";
import styles from "./VistaPreviaCombos.module.css";

const ETIQUETA: Record<EstadoCombo, string> = {
  listo: "Listo",
  ya_existe: "Ya existe",
  falta_inventario: "Falta en inventario",
  falta_base: "Falta base",
};

// Issue #128 — vista previa de «Vincular combos». Server Component: las
// casillas viajan en el <form> como publicacionId; la acción vuelve a
// clasificar cada una, así que marcar una «Falta base» a mano no aplica nada.
// «Falta en inventario» viene DESMARCADA: Sharel decide cuáles son
// productos propios (al aplicar se crean sus SKU base desde la maestra).
export function VistaPreviaCombos({ vista }: { vista: Vista }) {
  const aplicables = vista.filas.filter((f) => f.estado !== "falta_base");
  const faltantes = [...new Set(vista.filas.flatMap((f) => f.faltantes))].sort();

  return (
    <section className={styles.panel} aria-labelledby="titulo-combos">
      <div className={styles.cabecera}>
        <p id="titulo-combos" className={`zx-etiqueta ${styles.titulo}`}>
          Vincular combos
        </p>
        <BotonLink href="/panel/sku/sin-vincular" variante="fantasma" chico>
          Cerrar
        </BotonLink>
      </div>
      <p className={styles.descripcion}>
        Publicaciones sin enlazar cuyo SKU de Mercado Libre es un combo (ej. BASEX2 o A-BX3). Al aplicar se crea un SKU kit con ese mismo código, stock 0, y se enlaza la
        publicación. Si el SKU ya existe, solo se enlaza, sin tocarlo. «Falta en inventario»: las bases están en la tabla maestra pero no en tu inventario; si la marcas,
        se crean esos SKU base desde la maestra (stock 0).
      </p>

      <div className={styles.grid}>
        <TarjetaKpi titulo="Listo" valor={vista.conteo.listo} />
        <TarjetaKpi titulo="Ya existe" valor={vista.conteo.ya_existe} />
        <TarjetaKpi titulo="Falta en inventario" valor={vista.conteo.falta_inventario} />
        <TarjetaKpi titulo="Falta base" valor={vista.conteo.falta_base} />
      </div>

      {vista.filas.length === 0 ? (
        <p className={styles.vacio}>No hay publicaciones sin enlazar con SKU de combo.</p>
      ) : (
        <form action={aplicarCombosAction}>
          <Tabla encabezados={["", "Publicación", "SKU de ML", "Componentes", "Estado"]}>
            {vista.filas.map((f) => (
              <FilaTabla key={f.publicacionId}>
                <CeldaTabla>
                  {f.estado !== "falta_base" && (
                    <input
                      type="checkbox"
                      name="publicacionId"
                      value={f.publicacionId}
                      defaultChecked={f.estado !== "falta_inventario"}
                      aria-label={`Aplicar ${f.skuMl}`}
                    />
                  )}
                </CeldaTabla>
                <CeldaTabla>
                  {f.titulo}
                  <span className={styles.idExterno}> · #{f.publicacionIdExterno}</span>
                </CeldaTabla>
                <CeldaTabla>
                  <span className={styles.codigo}>{f.skuMl}</span>
                </CeldaTabla>
                <CeldaTabla>{f.componentes.map((c) => `${c.codigoBase} × ${c.cantidad}`).join(" + ")}</CeldaTabla>
                <CeldaTabla>
                  <span className={styles.estado} data-estado={f.estado}>
                    {ETIQUETA[f.estado]}
                  </span>
                  {f.faltantes.length > 0 && <span className={styles.faltan}>Falta en la maestra: {f.faltantes.join(", ")}</span>}
                  {f.aCrear.length > 0 && <span className={styles.faltan}>Se crea en inventario: {f.aCrear.join(", ")}</span>}
                </CeldaTabla>
              </FilaTabla>
            ))}
          </Tabla>
          <div className={styles.acciones}>
            <Boton type="submit" disabled={aplicables.length === 0}>
              Aplicar seleccionados
            </Boton>
          </div>
        </form>
      )}

      {faltantes.length > 0 && (
        <div className={styles.faltantes}>
          <p className={`zx-etiqueta ${styles.titulo}`}>Códigos que faltan en la tabla maestra</p>
          <p className={styles.listaCodigos}>{faltantes.join(", ")}</p>
          <Link href="/panel/finanzas/maestra-sku" className={styles.enlace}>
            Ir a la tabla maestra
          </Link>
        </div>
      )}
    </section>
  );
}
