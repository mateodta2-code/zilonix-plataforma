"use client";

import { useMemo, useState } from "react";
import type { FilaStockConvenio } from "@/lib/convenios/stock";
import { formatearMonedaIso } from "@/lib/ml/sitios";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { FotoConZoom } from "@/components/marco/FotoConZoom";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import styles from "@/app/panel/inventario/inventario.module.css";

// Filtros de «Stock en bodegas con convenio» (1-dic, Refs #830). Todo en el
// cliente, sobre las filas que ya trajo stockEnBodegasConConvenio(): el
// loader y stock_bodega_convenio() no cambian, así el filtro nunca puede
// mostrar algo que la función de base no haya dejado pasar.

export const BODEGA_TODAS = "todas";

export type FiltroStockConvenio = { texto: string; bodegaId: string; soloConStock: boolean };

// Sin mayúsculas ni tildes: «camara» encuentra «Cámara».
function normalizar(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

export function filtrarStockConvenio(filas: FilaStockConvenio[], f: FiltroStockConvenio): FilaStockConvenio[] {
  const texto = normalizar(f.texto);
  return filas.filter(
    (fila) =>
      (f.bodegaId === BODEGA_TODAS || fila.bodegaId === f.bodegaId) &&
      (!f.soloConStock || fila.disponible > 0) &&
      (texto === "" || normalizar(fila.sku).includes(texto) || normalizar(fila.nombre).includes(texto))
  );
}

export function TablaStockConvenio({ filas }: { filas: FilaStockConvenio[] }) {
  const [texto, setTexto] = useState("");
  const [bodegaId, setBodegaId] = useState(BODEGA_TODAS);
  const [soloConStock, setSoloConStock] = useState(false);

  const bodegas = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of filas) if (!m.has(f.bodegaId)) m.set(f.bodegaId, `${f.bodegaNombre} · de ${f.duenaNombre}`);
    return [...m].map(([id, etiqueta]) => ({ id, etiqueta }));
  }, [filas]);

  const visibles = useMemo(() => filtrarStockConvenio(filas, { texto, bodegaId, soloConStock }), [filas, texto, bodegaId, soloConStock]);

  return (
    <>
      <div className={styles.filtros} role="search" aria-label="Filtrar stock en bodegas con convenio">
        <Campo etiqueta="Buscar">
          <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="SKU o nombre" maxLength={80} className={`zx-control ${styles.campoBusqueda}`} />
        </Campo>
        {bodegas.length > 1 && (
          <Campo etiqueta="Bodega">
            <select value={bodegaId} onChange={(e) => setBodegaId(e.target.value)} className="zx-control">
              <option value={BODEGA_TODAS}>Todas</option>
              {bodegas.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.etiqueta}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <div className={styles.accionesFiltro}>
          <Boton type="button" variante={soloConStock ? "primario" : "secundario"} aria-pressed={soloConStock} onClick={() => setSoloConStock((v) => !v)}>
            Solo con stock
          </Boton>{" "}
          <span className={styles.detalle} aria-live="polite">
            {visibles.length} de {filas.length} SKU
          </span>
        </div>
      </div>

      {visibles.length === 0 ? (
        <EstadoVacio>Ningún SKU coincide con el filtro.</EstadoVacio>
      ) : (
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
          {visibles.map((f) => (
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
      )}
    </>
  );
}
