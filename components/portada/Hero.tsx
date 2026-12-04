import Link from "next/link";
import ConsolaEventos from "./ConsolaEventos";
import { modulos } from "./datos";
import styles from "./Hero.module.css";
import portada from "./Portada.module.css";

// Dic-2026: portada más tecnológica — rejilla de fondo, estado «en línea»,
// cifras en fuente de máquina y una consola con eventos de ejemplo
// sincronizándose. Todas las cifras de abajo son hechos del producto
// (cuántos módulos, marketplaces e IAs), nunca métricas inventadas.
const CIFRAS = [
  { valor: String(modulos.length), etiqueta: "módulos en un panel" },
  { valor: "2", etiqueta: "marketplaces conectados" },
  { valor: "4", etiqueta: "IAs para elegir" },
  { valor: "24/7", etiqueta: "sincronización en vivo" },
];

export default function Hero() {
  return (
    <section className={styles.hero}>
      <div className={styles.rejilla} aria-hidden="true" />
      <div className={styles.contenido}>
        <div className={styles.texto}>
          <p className={styles.estado}>
            <span className={styles.punto} aria-hidden="true" />
            Para vendedores de Mercado Libre y Falabella
          </p>
          <h1 className={styles.titulo}>
            Tu tienda en marketplaces, <span className="zx-texto-plata">operada con tecnología</span>
          </h1>
          <p className={styles.lema}>
            Ventas, despachos, inventario y finanzas sincronizados en tiempo real, con IA para publicar y responder. Todo lo que hoy
            haces entre paneles y hojas de cálculo, en un solo lugar.
          </p>
          <div className={styles.botones}>
            <Link href="/empezar" className={portada.botonPrimario}>
              Empezar
            </Link>
            <a href="#modulos" className={portada.botonSecundario}>
              Ver módulos
            </a>
          </div>
        </div>
        <div className={styles.visual}>
          <ConsolaEventos />
        </div>
      </div>

      <dl className={styles.cifras}>
        {CIFRAS.map((c) => (
          <div key={c.etiqueta} className={styles.cifra}>
            <dt className={styles.cifraEtiqueta}>{c.etiqueta}</dt>
            <dd className={styles.cifraValor}>{c.valor}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
