import { EXPLICACION_REINSCRITA, PASOS_REINSCRITA, TITULO_REINSCRITA } from "@/lib/promociones/aviso-reinscripcion";
import styles from "./promocionesReal.module.css";

// Aviso con los pasos cuando Mercado Libre vuelve a inscribir un producto
// solo tras «Dejar de participar» (participación automática prendida en
// la cuenta). Textos en lib/promociones/aviso-reinscripcion.ts.
export function AvisoReinscrita({ cantidad }: { cantidad?: number }) {
  return (
    <div role="alert" className={styles.avisoReinscrita}>
      <p className={styles.avisoReinscritaTitulo}>
        {TITULO_REINSCRITA}
        {cantidad && cantidad > 1 ? ` (${cantidad} promociones)` : ""}
      </p>
      <p>{EXPLICACION_REINSCRITA} Para que la salida quede firme:</p>
      <ol>
        {PASOS_REINSCRITA.map((paso) => (
          <li key={paso}>{paso}</li>
        ))}
      </ol>
    </div>
  );
}
