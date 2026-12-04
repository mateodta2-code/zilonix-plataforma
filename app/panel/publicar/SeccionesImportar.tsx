"use client";

import type { Cuenta } from "./CuentasDestino";
import { ImportarPorBookmarklet } from "./importadores/ImportarPorBookmarklet";
import { ImportarPorSku } from "./importadores/ImportarPorSku";
import type { ItemImportado } from "./formulario-logica";
import styles from "./publicar.module.css";

// Parte 3, punto A — reemplaza los 3 "Próximamente" de
// SeccionesImportarPlaceholder.tsx (Parte 2) por los importadores
// reales, misma UX de marca (<details> plegados, cerrados por
// defecto). «Importar publicación desde un link» se quitó de la
// pantalla a pedido del equipo; quedan SKU y el botón del navegador.
// Los caminos llegan al MISMO lugar (PaginaPublicar.tsx
// hidrata el formulario con construirEstadoInicialDesdeImportacion) —
// nunca publican nada todavía, solo precargan.
export function SeccionesImportar({
  cuentas,
  itemImportado,
  importarOrigen,
  skuNoEncontrado,
  errorImportacion,
  onImportarBookmarklet,
}: {
  cuentas: Cuenta[];
  itemImportado: ItemImportado | null;
  importarOrigen: string;
  skuNoEncontrado: string;
  errorImportacion?: string;
  onImportarBookmarklet: (item: ItemImportado) => void;
}) {
  return (
    <div id="importar" style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>
      <details className={styles.recuadroMarca}>
        <summary className={styles.resumenDetalle}>Importar publicación por SKU</summary>
        <div className={styles.cuerpoDetalle}>
          <ImportarPorSku cuentas={cuentas} skuNoEncontrado={skuNoEncontrado} importado={Boolean(itemImportado) && importarOrigen === "sku"} errorImportacion={errorImportacion} />
        </div>
      </details>
      <details className={styles.recuadroMarca}>
        <summary className={styles.resumenDetalle}>Importar con el botón del navegador</summary>
        <div className={styles.cuerpoDetalle}>
          <ImportarPorBookmarklet onImportar={onImportarBookmarklet} />
        </div>
      </details>
    </div>
  );
}
