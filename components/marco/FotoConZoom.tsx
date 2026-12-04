"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SinFotoProducto } from "./SinFotoProducto";
import { Tarjeta } from "./Tarjeta";
import styles from "./FotoConZoom.module.css";

export type FotoConZoomProps = {
  src: string;
  alt: string;
  // Clase de la miniatura (tamaño/recorte) — la decide quien use este
  // componente; FotoConZoom solo agrega el disparador y el modal.
  claseMiniatura?: string;
  // Bug real reportado por Mateo en staging: el modal usaba la MISMA
  // URL que la miniatura (src) — que para Mercado Libre es chica a
  // propósito (unos 100-200px) — así que ampliarla con CSS la dejaba
  // borrosa/mínima. srcAmpliada es opcional (no todo llamador tiene
  // una versión grande real); si no se pasa, el modal cae a `src`.
  srcAmpliada?: string;
  // Tamaño del respaldo de marca si la URL falla; por defecto, el de la miniatura.
  claseSinFoto?: string;
};

// Issue "zoom de despachos" (fix-despachos-zoom-fechas → fix-despachos-zoom-modal)
// — bug real reportado por Mateo en staging DOS veces: el popover
// flotante (primero por CSS :hover/:focus-within puro, después por
// estado de React) se quedaba pegado encima del título/precio/datos
// de la tarjeta. Cambio de enfoque pedido explícito: nada de posición
// absoluta sobre la tarjeta — un modal centrado, con portal a
// document.body (así ningún overflow/stacking-context de una tarjeta
// ancestra lo recorta ni lo tapa). Componente único y reutilizable:
// hoy solo lo usa TarjetaDespachoCliente (Pendientes y Despachados
// comparten ese mismo componente), pero cualquier otra pantalla con
// una miniatura de pedido_items lo puede reusar sin duplicar esto.
export function FotoConZoom({ src, alt, claseMiniatura, srcAmpliada, claseSinFoto }: FotoConZoomProps) {
  const [abierta, setAbierta] = useState(false);
  // Issue #805: una URL que falla no debe dejar el ícono roto del navegador.
  const [fallo, setFallo] = useState(false);
  const cerrarRef = useRef<HTMLButtonElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  // Bug real (Pedidos en producción, fotos de Falabella): si la URL falla
  // ANTES de que React hidrate la página, el evento `error` ya pasó y
  // `onError` nunca se entera — quedaba el ícono roto del navegador en vez
  // de las iniciales. Al montar (y al cambiar de URL) se revisa el estado
  // real de la imagen: `complete` con `naturalWidth === 0` = ya falló.
  // Si todavía está cargando, `complete` es false y `onError` la atrapa.
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth === 0) setFallo(true);
  }, [src]);

  useEffect(() => {
    if (!abierta) return;
    // Bloquea el scroll de fondo mientras está abierto — se restaura
    // al valor de ANTES (nunca forzado a ""), por si algo más en la
    // página ya le había puesto un overflow propio.
    const overflowPrevio = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cerrarRef.current?.focus();
    function cerrarConEscape(evento: KeyboardEvent) {
      if (evento.key === "Escape") setAbierta(false);
    }
    document.addEventListener("keydown", cerrarConEscape);
    return () => {
      document.body.style.overflow = overflowPrevio;
      document.removeEventListener("keydown", cerrarConEscape);
    };
  }, [abierta]);

  if (fallo) return <SinFotoProducto nombre={alt} className={claseSinFoto ?? claseMiniatura} />;

  return (
    <>
      {/* Punto 4 de la tarea: sin hover — solo clic/tap abre el modal. */}
      <button type="button" className={styles.disparador} onClick={() => setAbierta(true)} aria-label={`Ver foto ampliada: ${alt}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- miniatura externa de Mercado Libre, no un asset propio del proyecto. */}
        <img ref={imgRef} src={src} alt={alt} className={claseMiniatura} onError={() => setFallo(true)} />
      </button>

      {abierta &&
        createPortal(
          <div
            className={styles.fondo}
            // Solo cierra si el click fue en el fondo mismo, nunca si
            // empezó/terminó adentro del marco (un click que arrastra
            // selección de texto y suelta afuera del marco no cuenta).
            onClick={(evento) => {
              if (evento.target === evento.currentTarget) setAbierta(false);
            }}
          >
            <div role="dialog" aria-modal="true" aria-label={`Foto: ${alt}`} className={styles.ventana}>
              <Tarjeta className={styles.marco}>
                <button type="button" ref={cerrarRef} className={styles.cerrar} onClick={() => setAbierta(false)} aria-label="Cerrar">
                  ×
                </button>
                <div className={styles.contenedorFoto}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- la de alta resolución (o, a falta de ella, la miniatura); nunca next/image, que exigiría dominios remotos en next.config para un ancho que de todos modos no se conoce de antemano. */}
                  <img src={srcAmpliada ?? src} alt={alt} className={styles.imagenGrande} />
                </div>
              </Tarjeta>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
