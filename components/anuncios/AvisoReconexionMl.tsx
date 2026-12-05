import Link from "next/link";
import styles from "./BandaAnuncios.module.css";

// Aviso de reconexión (4-dic) — arriba de todo el panel cuando una cuenta
// de Mercado Libre de la empresa se cayó (lib/ml/reconexion.ts). A
// diferencia de los anuncios de la plataforma, NO se puede cerrar: mientras
// la cuenta siga caída no entran ventas ni avisos, y desaparece solo al
// reconectarla. Quien no tiene permiso para reconectar (la página pide
// configuracion/consultar) ve a quién pedírselo en vez del link.
export function AvisoReconexionMl({ cuentas, puedeReconectar }: { cuentas: { id: string; nickname: string }[]; puedeReconectar: boolean }) {
  if (cuentas.length === 0) return null;
  const nombres = cuentas.map((c) => c.nickname).join(", ");
  const una = cuentas.length === 1;

  return (
    <div className={styles.lista}>
      <div className={styles.anuncio} data-tipo="peligro" role="alert">
        <p className={styles.texto}>
          <strong>Mercado Libre desconectado:</strong> {una ? "la cuenta" : "las cuentas"} {nombres} perdi{una ? "ó" : "eron"} la conexión y no están
          entrando ventas ni avisos.{" "}
          {puedeReconectar ? (
            <Link href="/panel/conectar-ml" className={styles.enlace}>
              Vuelve a conectar{una ? "la" : "las"} en Conectar marketplaces
            </Link>
          ) : (
            "Pídele al dueño de la empresa que la vuelva a conectar en Administración → Conectar marketplaces."
          )}
        </p>
      </div>
    </div>
  );
}
