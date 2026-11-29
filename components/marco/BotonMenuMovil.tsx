"use client";

import { EVENTO_MENU_MOVIL } from "./BarraLateral";
import styles from "./BarraSuperior.module.css";

// Celular (28-nov): abre el menú deslizable de BarraLateral. Solo se ve en
// pantallas angostas (BarraSuperior.module.css, .botonMenuMovil).
export function BotonMenuMovil() {
  return (
    <button type="button" className={styles.botonMenuMovil} aria-label="Abrir menú" onClick={() => window.dispatchEvent(new Event(EVENTO_MENU_MOVIL))}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
    </button>
  );
}
