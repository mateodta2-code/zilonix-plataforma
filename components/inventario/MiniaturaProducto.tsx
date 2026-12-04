import { urlFotoGrandeMl } from "@/lib/ml/imagen-ml";
import { FotoInventario } from "./FotoInventario";
import styles from "./CampoFotoProducto.module.css";

// Issue #280 — miniatura 40×40 de la foto propia del producto (listas
// y vista previa de la carga masiva). Con foto, reusa FotoInventario
// (la misma de /panel/inventario): vista de ~240px al pasar el mouse, al
// enfocarla con teclado o con el primer toque, en portal con posición
// fija (la tabla tiene scroll y recortaría un :hover absoluto), y el
// clic abre FotoConZoom, que no se toca. urlFotoGrandeMl solo reescribe
// fotos de mlstatic; con Cloudinary u otro host devuelve la misma URL.
// Solo llegan links ya validados contra los hosts del CSP (validarFotoUrl).
export function MiniaturaProducto({ src, alt }: { src: string | null; alt: string }) {
  if (!src) return <span aria-label="Sin foto">—</span>;
  return <FotoInventario src={src} srcAmpliada={urlFotoGrandeMl(src)} alt={alt} claseMiniatura={styles.miniatura} />;
}
