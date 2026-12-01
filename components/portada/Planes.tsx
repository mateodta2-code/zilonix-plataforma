import Link from "next/link";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { IconoCheck } from "@/components/marco/iconos";
import { incluyeAcceso, WHATSAPP_URL } from "./datos";
import styles from "./Portada.module.css";
import propio from "./Planes.module.css";

// 1-dic-2026: los precios quedan pendientes hasta que el equipo los cierre.
// En vez de planes con precio se muestra qué incluye el acceso y un botón a
// WhatsApp para preguntar condiciones. Cuando haya precios, se vuelven a
// listar los planes aquí (y en datos.ts).
export default function Planes() {
  return (
    <section id="planes" className={styles.seccion}>
      <div className={styles.contenedorAngosto}>
        <h2 className={styles.titulo}>Precios</h2>
        <p className={styles.subtitulo}>Estamos cerrando los planes. Muy pronto los publicamos aquí.</p>

        <Tarjeta className={propio.tarjeta}>
          <span className={propio.destacado}>Precios muy pronto</span>
          <h3 className={styles.cardTitulo}>Qué incluye</h3>

          <ul className={propio.incluye}>
            {incluyeAcceso.map((item) => (
              <li key={item} className={propio.incluyeItem}>
                <IconoCheck size={16} className={propio.check} />
                {item}
              </li>
            ))}
          </ul>

          <div className={propio.botones}>
            <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={styles.botonPrimario}>
              Pregunta por WhatsApp
            </a>
            <Link href="/empezar" className={styles.botonSecundario}>
              Crear mi cuenta
            </Link>
          </div>
        </Tarjeta>
      </div>
    </section>
  );
}
