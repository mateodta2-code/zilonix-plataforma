import Link from "next/link";
import { TextoLegal } from "./TextoLegal";
import styles from "./DocumentoLegal.module.css";

// Página pública de un texto legal (Privacidad, Términos, Cookies): logo,
// título (la primera línea «# …» del Markdown) y el resto del texto.
// 1-dic-2026: antes solo /privacidad tenía texto; Términos y Cookies decían
// «En preparación».
export default function DocumentoLegal({ markdown }: { markdown: string }) {
  const [titulo, ...resto] = markdown.split("\n");
  return (
    <main className={styles.pagina}>
      <img src="/marca/zilonix-seller-logo.svg" alt="Zilonix Seller" className={styles.logo} width={220} height={80} />
      <h1 className={styles.titulo}>{titulo.replace(/^# /, "")}</h1>
      <TextoLegal markdown={resto.join("\n")} />
      <nav className={styles.otros} aria-label="Otros documentos legales">
        <Link href="/terminos">Términos</Link>
        <Link href="/privacidad">Privacidad</Link>
        <Link href="/cookies">Cookies</Link>
      </nav>
      <Link href="/" className={styles.volver}>
        Volver al inicio
      </Link>
    </main>
  );
}
