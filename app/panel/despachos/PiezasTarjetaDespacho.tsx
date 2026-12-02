"use client";

import { SinFotoProducto } from "@/components/marco/SinFotoProducto";
import { FotoConZoom } from "@/components/marco/FotoConZoom";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import { urlFotoGrandeMl } from "@/lib/ml/imagen-ml";
import { linkPublicacion } from "@/lib/ml/permalink";
import styles from "./page.module.css";

// Piezas compartidas entre la tarjeta de Despachos propia
// (TarjetaDespachoCliente) y la de «Ventas de otros vendedores»
// (DespachoConvenioFila, Refs #830): las dos tarjetas tienen que verse
// iguales, así que la fila de producto y los formatos viven en un solo
// lugar. Cambiar algo acá cambia las dos pestañas.

export function formatoFechaColombia(fecha: Date): string {
  return fecha.toLocaleString("es-CO", { timeZone: "America/Bogota" });
}

export function formatoPrecio(precio: string): string {
  const numero = Number(precio);
  if (!Number.isFinite(numero)) return precio;
  return numero.toLocaleString("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
}

export type FilaItemDespachoProps = {
  itemIdExterno: string | null;
  titulo: string;
  cantidad: number;
  skuCodigo: string | null;
  imagenUrl: string | null;
  precioUnitario: string | null;
  // undefined = no se muestra el stock (convenio: el stock de la otra
  // empresa no es de la dueña); null = se muestra «—».
  stockDisponible?: number | null;
};

export function FilaItemDespacho(item: FilaItemDespachoProps) {
  const href = item.itemIdExterno ? linkPublicacion(item.itemIdExterno) : null;
  const mostrarStock = item.stockDisponible !== undefined;
  const stockAgotado = item.stockDisponible != null && item.stockDisponible <= 0;
  return (
    <div className={styles.filaItem}>
      {item.imagenUrl ? (
        <FotoConZoom src={item.imagenUrl} srcAmpliada={urlFotoGrandeMl(item.imagenUrl)} alt={item.titulo} claseMiniatura={styles.imagenItem} claseSinFoto={styles.imagenItemVacia} />
      ) : (
        <SinFotoProducto nombre={item.titulo} className={styles.imagenItemVacia} />
      )}
      <div className={styles.datosItem}>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className={styles.tituloItem}>
            {item.titulo}
          </a>
        ) : (
          <p className={styles.tituloItem}>{item.titulo}</p>
        )}
        <p className={styles.lineaDatos}>
          Cantidad: {item.cantidad} · SKU:{" "}
          {item.skuCodigo ? (
            <SkuCopiable sku={item.skuCodigo} />
          ) : (
            "—"
          )}{" "}
          · Vendido a: {item.precioUnitario != null ? formatoPrecio(item.precioUnitario) : "—"}
          {mostrarStock && (
            <>
              {" "}
              · <span className={stockAgotado ? styles.stockAgotado : undefined}>Stock: {item.stockDisponible ?? "—"}</span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
