"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useZonaFondo } from "./zonaFondo";
import { iconoDeClave, IconoContraer } from "./iconos";
import { ItemNavLink } from "./ItemNavLink";
import { SelectorTema } from "./SelectorTema";
import styles from "./BarraLateral.module.css";
import type { GrupoNav } from "./tipos";

const CLAVE_COLAPSADA = "zilonix-barra-colapsada";
// Celular (28-nov): la barra es un menú que se desliza desde la izquierda,
// con los nombres completos; lo abre el botón ☰ de BarraSuperior
// (BotonMenuMovil) con este evento. Mismo corte que el CSS.
export const EVENTO_MENU_MOVIL = "zx:menu-movil";
const CONSULTA_MOVIL = "(max-width: 640px)";

export function BarraLateral({
  grupos,
  etiquetaPanel,
  mostrarMisDatos = true,
}: {
  grupos: GrupoNav[];
  etiquetaPanel?: string;
  mostrarMisDatos?: boolean;
}) {
  // Igual que el tema: el primer render (servidor y cliente antes del
  // efecto) asume la barra expandida — si alguien la había contraído,
  // se corrige en el primer efecto. Acá sí es solo un ancho que
  // cambia, no colores de toda la pantalla, así que no hace falta el
  // script en <head> que sí necesita el tema.
  const [colapsada, setColapsada] = useState(false);
  const [esMovil, setEsMovil] = useState(false);
  const [abiertaMovil, setAbiertaMovil] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const pathname = usePathname();

  // Celular: saber si la pantalla es angosta (el CSS decide el aspecto; esto
  // solo quita el «contraer» y fuerza los nombres en el menú deslizable).
  useEffect(() => {
    const consulta = window.matchMedia(CONSULTA_MOVIL);
    const actualizar = () => setEsMovil(consulta.matches);
    actualizar();
    consulta.addEventListener("change", actualizar);
    return () => consulta.removeEventListener("change", actualizar);
  }, []);

  // El botón ☰ abre/cierra; Escape cierra.
  useEffect(() => {
    const alternar = () => setAbiertaMovil((v) => !v);
    const conTecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAbiertaMovil(false);
    };
    window.addEventListener(EVENTO_MENU_MOVIL, alternar);
    window.addEventListener("keydown", conTecla);
    return () => {
      window.removeEventListener(EVENTO_MENU_MOVIL, alternar);
      window.removeEventListener("keydown", conTecla);
    };
  }, []);

  // Al elegir una sección (cambia la ruta), el menú se cierra solo.
  useEffect(() => {
    setAbiertaMovil(false);
  }, [pathname]);

  // En el celular el menú siempre muestra los nombres, aunque en la
  // computadora la barra esté contraída.
  const contraida = colapsada && !esMovil;

  useEffect(() => {
    try {
      setColapsada(localStorage.getItem(CLAVE_COLAPSADA) === "1");
    } catch {
      // Storage bloqueado — se queda expandida.
    }
  }, []);

  // Cada ítem del menú marca data-zona ("oscura" o "clara") según dónde
  // cae DE VERDAD sobre el degradado, no por grupo: con muchos módulos o
  // una pantalla baja, los últimos del grupo principal bajaban a la zona
  // blanca con texto claro y no se leían (16-nov).
  useZonaFondo(navRef, `.${styles.item}, .${styles.subitem}, .${styles.etiquetaGrupo}`, [contraida, grupos, abiertaMovil]);

  function alternarColapso() {
    const siguiente = !colapsada;
    setColapsada(siguiente);
    try {
      localStorage.setItem(CLAVE_COLAPSADA, siguiente ? "1" : "0");
    } catch {
      // Storage bloqueado — el colapso igual cambia para esta carga.
    }
  }

  return (
    <>
    {abiertaMovil && <button type="button" className={styles.fondoMovil} aria-label="Cerrar menú" onClick={() => setAbiertaMovil(false)} />}
    <aside className={styles.barra} data-colapsada={contraida ? "true" : "false"} data-abierta-movil={abiertaMovil ? "true" : "false"}>
      <button type="button" className={styles.cerrarMovil} aria-label="Cerrar menú" onClick={() => setAbiertaMovil(false)}>
        ✕
      </button>
      <div className={styles.logo}>
        {/* Las tres imágenes siempre están en el DOM — cuál se ve es
            puro CSS (data-colapsada de .barra, más el media query de
            pantallas angostas que fuerza el ícono sin depender del
            estado de React). Mismo criterio que .etiquetaItem de
            abajo: nunca una condición de JS decide qué tan ancho cabe
            en la pantalla real.

            SVG oficial del manual de marca, nunca redibujado — 260px
            de ancho exactos (tamaño mínimo digital, proporción del
            viewBox). El área de protección (2× el ancho de la "I") y
            el ancho de la barra están medidos en .barra, en el CSS:
            el margen que el SVG ya trae no se vuelve a sumar. Nunca
            se estira, se rota, se recolorea ni se le agrega
            sombra/brillo/filtro.

            Ícono colapsado: recorte del propio logotipo (no un ícono
            genérico), mínimo 32px. En tema claro se cambia a la
            versión gris oscuro (icono-gris-oscuro.png) porque la
            plata pierde contraste sobre un fondo casi blanco — el
            logo completo SÍ se queda en plata sobre blanco en los dos
            temas, eso el manual lo permite explícitamente, el ícono
            solo no. */}
        <img src="/marca/zilonix-seller-logo.svg" alt="Zilonix Seller" className={styles.logoCompleto} width={260} height={94} />
        <img src="/marca/zilonix-seller-logo-claro.svg" alt="Zilonix Seller" className={styles.logoCompletoClaro} width={260} height={94} />
        <img src="/marca/icono-plata.png" alt="Zilonix Seller" className={styles.iconoColapsado} data-variante="plata" />
        <img src="/marca/icono-gris-oscuro.png" alt="Zilonix Seller" className={styles.iconoColapsado} data-variante="oscuro" />
      </div>
      {etiquetaPanel && !contraida && <p className={`zx-etiqueta ${styles.tipoPanel}`}>{etiquetaPanel}</p>}

      <nav ref={navRef} className={styles.nav}>
        {grupos.map((grupo, indice) => (
          <div key={grupo.etiqueta ?? `grupo-${indice}`} className={styles.grupo}>
            {grupo.etiqueta && !contraida && <p className={`zx-etiqueta ${styles.etiquetaGrupo}`}>{grupo.etiqueta}</p>}
            {grupo.items.map((item) => (
              <ItemNavLink key={item.href} item={item} colapsada={contraida} />
            ))}
          </div>
        ))}
      </nav>

      <div className={styles.piePrincipal} data-colapsada={contraida ? "true" : "false"}>
        <Link href="/cuenta" className={styles.botonCuadrado} title="Mi cuenta">
          {iconoDeClave("cuenta", { size: 16 })}
          {!contraida && <span className={styles.etiquetaCuadrado}>Mi cuenta</span>}
        </Link>
        {/* Issue #318 — exportar/borrar los datos propios (Ley 1581),
        junto a "Mi cuenta": ninguno de los dos es un módulo de negocio
        de ninguna empresa. */}
        {mostrarMisDatos && (
          <Link href="/panel/mis-datos" className={styles.botonCuadrado} title="Mis datos personales">
            {iconoDeClave("datosPersonales", { size: 16 })}
            {!contraida && <span className={styles.etiquetaCuadrado}>Mis datos</span>}
          </Link>
        )}
        <SelectorTema variante="cuadrado" />
        {/* «Contraer» es para pantallas anchas; en el celular el menú se cierra con ✕. */}
        {!esMovil && (
          <button type="button" onClick={alternarColapso} className={styles.botonCuadrado} title={colapsada ? "Expandir" : "Contraer"}>
            <IconoContraer size={16} />
            {!colapsada && <span className={styles.etiquetaCuadrado}>Contraer</span>}
          </button>
        )}
      </div>
    </aside>
    </>
  );
}
