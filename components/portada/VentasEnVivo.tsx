"use client";

import { useEffect, useRef, useState } from "react";
import type { VentasDepartamento } from "@/lib/en-vivo/datos";
import { MapaVentas, type Cometa } from "@/components/en-vivo/MapaVentas";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { IconoCheck } from "@/components/marco/iconos";
import styles from "./Portada.module.css";
import propio from "./VentasEnVivo.module.css";

// 1-dic-2026: la portada muestra el mapa de «En vivo · hoy» del panel con
// ventas de EJEMPLO cayendo cada pocos segundos (la estela y el destello
// son los mismos componentes del panel). Los datos son ficticios y así lo
// dice la tarjeta: nunca se muestran ventas reales de nadie en una página
// pública.

// Departamentos y montos de partida (pesos colombianos, ficticios).
const INICIAL: VentasDepartamento[] = [
  { codigo: "DC", total: "1850000", pedidos: 14 },
  { codigo: "ANT", total: "1240000", pedidos: 9 },
  { codigo: "VAC", total: "860000", pedidos: 7 },
  { codigo: "ATL", total: "540000", pedidos: 4 },
  { codigo: "SAN", total: "420000", pedidos: 3 },
  { codigo: "CUN", total: "390000", pedidos: 3 },
  { codigo: "BOL", total: "260000", pedidos: 2 },
  { codigo: "RIS", total: "180000", pedidos: 1 },
];
// Hacia dónde caen las ventas nuevas: repetidos pesan más (Bogotá y
// Antioquia venden más), y alguno sin ventas aún para que aparezca un
// círculo nuevo de vez en cuando.
const DESTINOS = ["DC", "DC", "DC", "ANT", "ANT", "VAC", "VAC", "ATL", "SAN", "CUN", "BOL", "RIS", "NAR", "MET", "HUI", "TOL", "MAG", "CES"];
const MONTOS = [49900, 79900, 99900, 129900, 159900, 219900];
const CADA_MS = 2600;
// Cuando la suma pasa de esto, vuelve al inicio: el ejemplo no crece sin fin.
const TOPE_TOTAL = 14_000_000;

const pesos = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
const formatear = (n: number) => pesos.format(n);

function azar<T>(lista: readonly T[]): T {
  return lista[Math.floor(Math.random() * lista.length)]!;
}

export default function VentasEnVivo() {
  const [porDepartamento, setPorDepartamento] = useState<VentasDepartamento[]>(INICIAL);
  const [cometas, setCometas] = useState<Cometa[]>([]);
  const contador = useRef(0);

  useEffect(() => {
    // Con «reducir movimiento» el mapa queda quieto (el CSS del panel ya
    // oculta las estelas, aquí ni siquiera se generan).
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const tic = () => {
      if (document.visibilityState !== "visible") return; // pestaña oculta: no gasta
      const codigo = azar(DESTINOS);
      const monto = azar(MONTOS);
      contador.current += 1;
      // Una estela a la vez: la nueva reemplaza a la anterior (cada una
      // dura menos que el intervalo).
      setCometas([{ id: `demo-${contador.current}`, codigo }]);
      setPorDepartamento((actual) => {
        const suma = actual.reduce((s, d) => s + Number(d.total), 0);
        const base = suma > TOPE_TOTAL ? INICIAL : actual;
        const existe = base.some((d) => d.codigo === codigo);
        const siguiente = existe
          ? base.map((d) => (d.codigo === codigo ? { ...d, total: String(Number(d.total) + monto), pedidos: d.pedidos + 1 } : d))
          : [...base, { codigo, total: String(monto), pedidos: 1 }];
        return siguiente.sort((a, b) => Number(b.total) - Number(a.total));
      });
    };

    const primero = window.setTimeout(tic, 800);
    const intervalo = window.setInterval(tic, CADA_MS);
    return () => {
      window.clearTimeout(primero);
      window.clearInterval(intervalo);
    };
  }, []);

  const total = porDepartamento.reduce((s, d) => s + Number(d.total), 0);
  const pedidos = porDepartamento.reduce((s, d) => s + d.pedidos, 0);

  return (
    <section className={styles.seccion}>
      <div className={`${styles.contenedor} ${propio.rejilla}`}>
        <div>
          <h2 className={propio.titulo}>Mira tus ventas caer en el mapa, en vivo</h2>
          <p className={propio.texto}>
            Cada venta de Mercado Libre o Falabella se enciende en su departamento en el momento en que entra. Ponlo en un TV de la
            oficina y todo el equipo ve cómo va el día.
          </p>
          <ul className={propio.lista}>
            {[
              "Lo vendido hoy, comparado con ayer a la misma hora",
              "Meta del día con celebración cuando la cruzas",
              "Modo TV a pantalla completa",
              "Aviso con sonido en tu celular por cada venta",
            ].map((item) => (
              <li key={item} className={propio.item}>
                <IconoCheck size={16} className={propio.check} />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <Tarjeta className={propio.tarjeta}>
          <div className={propio.encabezado}>
            <span className={propio.enVivo}>
              <span className={propio.punto} aria-hidden="true" /> En vivo · hoy
            </span>
            <span className={propio.ejemplo}>Datos de ejemplo</span>
          </div>
          <p className={propio.monto}>{formatear(total)}</p>
          <p className={propio.pedidos}>{pedidos} pedidos</p>
          <MapaVentas porDepartamento={porDepartamento} cometas={cometas} formatear={formatear} />
        </Tarjeta>
      </div>
    </section>
  );
}
