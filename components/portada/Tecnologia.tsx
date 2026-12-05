import { Tarjeta } from "@/components/marco/Tarjeta";
import { pilaresTecnologia } from "./datos";
import styles from "./Portada.module.css";

// Dic-2026 (portada tecnológica): sección nueva con lo que hay por debajo
// del panel — seguridad, sincronización e IA. Los textos viven en datos.ts.
export default function Tecnologia() {
  return (
    <section id="tecnologia" className={`${styles.seccion} ${styles.seccionRejilla}`}>
      <div className={styles.contenedor}>
        <p className={styles.eyebrow}>{"// tecnología"}</p>
        <h2 className={styles.titulo}>Ingeniería de verdad detrás de tu tienda</h2>
        <p className={styles.subtitulo}>Seguridad, sincronización e IA construidas desde el primer día, no agregadas después.</p>
        <div className={styles.grid3}>
          {pilaresTecnologia.map((p) => (
            <Tarjeta key={p.etiqueta} className={styles.tarjetaTec}>
              <span className={styles.chipMono}>{p.etiqueta}</span>
              <h3 className={styles.cardTitulo}>{p.titulo}</h3>
              <p className={styles.cardTexto}>{p.texto}</p>
            </Tarjeta>
          ))}
        </div>
      </div>
    </section>
  );
}
