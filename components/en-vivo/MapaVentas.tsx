"use client";

import { useMemo } from "react";
import type { VentasDepartamento } from "@/lib/en-vivo/datos";
import { COLUMNAS, DEPARTAMENTO_POR_CODIGO, FILAS, proyectar, PUNTOS_SILUETA } from "@/lib/en-vivo/mapa-colombia";
import styles from "./EnVivo.module.css";

// Inicio «En vivo», mapa (29-nov): silueta de Colombia en puntos y un
// círculo por departamento con ventas hoy (más grande = más plata). El
// departamento de una venta que acaba de entrar destella unos segundos.
// Solo Mercado Libre (Falabella todavía no trae destino confirmado).

const MAX_RANKING = 6;
// Radio del círculo en unidades de la grilla (un punto de la silueta = 1).
const RADIO_MIN = 0.9;
const RADIO_MAX = 2.6;

export function MapaVentas({
  porDepartamento,
  sinUbicar,
  destellos,
  formatear,
}: {
  porDepartamento: VentasDepartamento[];
  sinUbicar: number;
  destellos: ReadonlySet<string>;
  formatear: (valor: number) => string;
}) {
  const maximo = Math.max(1, ...porDepartamento.map((d) => Number(d.total)));
  const circulos = useMemo(
    () =>
      porDepartamento.flatMap((d) => {
        const dep = DEPARTAMENTO_POR_CODIGO.get(d.codigo);
        if (!dep) return [];
        const { x, y } = proyectar(dep.lat, dep.lon);
        // Área proporcional a la plata (raíz), con un mínimo visible.
        const r = RADIO_MIN + (RADIO_MAX - RADIO_MIN) * Math.sqrt(Number(d.total) / maximo);
        return [{ ...d, nombre: dep.nombre, x, y, r }];
      }),
    [porDepartamento, maximo]
  );
  const ubicados = porDepartamento.reduce((s, d) => s + d.pedidos, 0);

  return (
    <div className={styles.mapaZona}>
      <div className={styles.mapaDibujo}>
        <svg viewBox={`-1 -1 ${COLUMNAS + 1} ${FILAS + 1}`} className={styles.mapa} role="img" aria-label="Mapa de Colombia con las ventas de hoy por departamento">
          {/* Recuadro de San Andrés: está a 700 km del continente. */}
          <rect x={-0.6} y={-0.6} width={4.2} height={3.4} rx={0.6} className={styles.mapaRecuadro} />
          {PUNTOS_SILUETA.map((p) => (
            <circle key={`${p.x}-${p.y}`} cx={p.x} cy={p.y} r={0.26} className={styles.mapaPunto} />
          ))}
          {circulos.map((c) => (
            <g key={c.codigo}>
              {destellos.has(c.codigo) && <circle cx={c.x} cy={c.y} r={c.r} className={styles.mapaDestello} />}
              <circle cx={c.x} cy={c.y} r={c.r} className={styles.mapaVenta}>
                <title>{`${c.nombre}: ${formatear(Number(c.total))} · ${c.pedidos} ${c.pedidos === 1 ? "pedido" : "pedidos"}`}</title>
              </circle>
            </g>
          ))}
        </svg>
      </div>

      <div className={styles.mapaLista}>
        <p className={styles.etiqueta}>Por departamento</p>
        {circulos.length === 0 ? (
          <p className={styles.vacio}>Cuando entre una venta de Mercado Libre con destino, se enciende su departamento en el mapa.</p>
        ) : (
          <ol className={styles.ranking}>
            {circulos.slice(0, MAX_RANKING).map((c) => (
              <li key={c.codigo} className={destellos.has(c.codigo) ? styles.rankingNuevo : undefined}>
                <span className={styles.rankingNombre}>{c.nombre}</span>
                <span className={styles.rankingPedidos}>{c.pedidos}</span>
                <strong className={styles.rankingMonto}>{formatear(Number(c.total))}</strong>
              </li>
            ))}
          </ol>
        )}
        {sinUbicar > 0 && ubicados + sinUbicar > 0 && (
          <p className={styles.aviso}>
            {sinUbicar} {sinUbicar === 1 ? "venta" : "ventas"} de hoy sin ubicar (Falabella o sin destino guardado).
          </p>
        )}
      </div>
    </div>
  );
}
