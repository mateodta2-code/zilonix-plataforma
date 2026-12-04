"use client";

import { useEffect, useRef, useState } from "react";
import { Tarjeta } from "@/components/marco/Tarjeta";
import styles from "./ConsolaEventos.module.css";

// Dic-2026 (portada más tecnológica): una «consola» con eventos de
// EJEMPLO entrando en vivo, al estilo de un log de sincronización. Igual
// que VentasEnVivo, los datos son ficticios y la tarjeta lo dice: nunca
// se muestran ventas reales de nadie en una página pública.

type Evento = { id: number; hora: string; canal: "ML" | "FALA" | "IA" | "STOCK"; texto: string; monto?: string };

// Primeras líneas fijas: el HTML del servidor y el de la hidratación
// tienen que coincidir, así que acá no hay azar ni la hora actual.
const INICIALES: Evento[] = [
  { id: 1, hora: "09:41:02", canal: "ML", texto: "venta · Bogotá", monto: "+129.900 COP" },
  { id: 2, hora: "09:41:09", canal: "STOCK", texto: "SKU-0142 · bodega principal −1" },
  { id: 3, hora: "09:41:15", canal: "FALA", texto: "venta · Medellín", monto: "+219.900 COP" },
  { id: 4, hora: "09:41:21", canal: "IA", texto: "respuesta sugerida · pregunta nueva" },
  { id: 5, hora: "09:41:30", canal: "ML", texto: "despacho listo · guía impresa" },
];

// Cada línea es algo que el panel SÍ hace (4-dic: se quitaron «avisar
// compra» y «respondida en 2 min», que exageraban: la IA solo sugiere
// y una persona envía la respuesta).
const PLANTILLAS: Omit<Evento, "id" | "hora">[] = [
  { canal: "ML", texto: "venta · Bogotá", monto: "+99.900 COP" },
  { canal: "ML", texto: "venta · Cali", monto: "+159.900 COP" },
  { canal: "FALA", texto: "venta · Barranquilla", monto: "+79.900 COP" },
  { canal: "ML", texto: "venta · Medellín", monto: "+49.900 COP" },
  { canal: "STOCK", texto: "SKU-0098 · stock bajo en publicación" },
  { canal: "IA", texto: "título optimizado · publicación MCO" },
  { canal: "IA", texto: "respuesta sugerida · lista para enviar" },
  { canal: "FALA", texto: "venta · Bucaramanga", monto: "+129.900 COP" },
  { canal: "STOCK", texto: "SKU-0142 · traslado entre bodegas" },
  { canal: "ML", texto: "utilidad calculada · margen 31%" },
];

const MAX_LINEAS = 6;
const CADA_MS = 2200;

function horaActual() {
  return new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export default function ConsolaEventos() {
  const [eventos, setEventos] = useState<Evento[]>(INICIALES);
  const siguienteId = useRef(INICIALES.length + 1);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const intervalo = window.setInterval(() => {
      if (document.visibilityState !== "visible") return; // pestaña oculta: no gasta
      const plantilla = PLANTILLAS[Math.floor(Math.random() * PLANTILLAS.length)]!;
      const id = siguienteId.current++;
      setEventos((actual) => [...actual, { ...plantilla, id, hora: horaActual() }].slice(-MAX_LINEAS));
    }, CADA_MS);
    return () => window.clearInterval(intervalo);
  }, []);

  return (
    <Tarjeta className={styles.consola}>
      <div className={styles.barra}>
        <span className={styles.luces} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className={styles.ruta}>zilonix://sincronizacion</span>
        <span className={styles.ejemplo}>Datos de ejemplo</span>
      </div>
      {/* aria-live apagado: una línea nueva cada 2 s sería ruido para un lector de pantalla. */}
      <ol className={styles.lineas} aria-label="Eventos de ejemplo sincronizándose en vivo">
        {eventos.map((e) => (
          <li key={e.id} className={styles.linea}>
            <span className={styles.hora}>{e.hora}</span>
            <span className={`${styles.canal} ${styles[`canal${e.canal}`] ?? ""}`}>{e.canal}</span>
            <span className={styles.texto}>{e.texto}</span>
            {e.monto && <span className={styles.monto}>{e.monto}</span>}
          </li>
        ))}
      </ol>
      <div className={styles.pie}>
        <span className={styles.cursor} aria-hidden="true">
          ▍
        </span>
        escuchando Mercado Libre y Falabella…
      </div>
    </Tarjeta>
  );
}
