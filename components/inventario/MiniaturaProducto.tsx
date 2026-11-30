import styles from "./CampoFotoProducto.module.css";

// Issue #280 — miniatura 40×40 de la foto propia del producto (listas
// y vista previa de la carga masiva). <img> normal: solo llegan links
// ya validados contra los hosts del CSP (validarFotoUrl).
export function MiniaturaProducto({ src, alt }: { src: string | null; alt: string }) {
  if (!src) return <span aria-label="Sin foto">—</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={styles.miniatura} loading="lazy" />;
}
