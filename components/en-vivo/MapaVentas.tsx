"use client";

import { useMemo } from "react";
import type { VentasCategoria, VentasDepartamento } from "@/lib/en-vivo/datos";
import { CATEGORIAS_PRODUCTO } from "@/lib/inventario/categorias-foto-producto";
import { COLUMNAS, DEPARTAMENTO_POR_CODIGO, FILAS, ISLAS_SAN_ANDRES, proyectar, PUNTOS_SILUETA, RECUADRO_SAN_ANDRES } from "@/lib/en-vivo/mapa-colombia";
import styles from "./EnVivo.module.css";

// Inicio «En vivo», mapa (29-nov): silueta de Colombia en puntos y un
// círculo por departamento con ventas hoy (más grande = más plata),
// Mercado Libre y Falabella. Cada venta nueva lanza una estela (cometa) que
// cae desde arriba hasta su departamento y estalla en un brillo con anillos
// (30-nov, como el tablero del video que trajo el usuario). Si entran
// varias juntas, salen una tras otra.
//
// 30-nov: el mapa ocupa la columna derecha del bloque (donde estaba
// «Últimas ventas», que se quitó) y el ranking va debajo de la gráfica:
// por eso son dos componentes que comparten el cálculo de círculos.

const MAX_RANKING = 6;
// Radio del círculo en unidades de la grilla (un punto de la silueta = 1).
const RADIO_MIN = 0.7;
const RADIO_MAX = 1.8;
// Segundos entre una estela y la siguiente cuando entran varias ventas.
const SEPARACION_COMETAS = 0.7;

export type Cometa = { id: string; codigo: string };

type Circulo = VentasDepartamento & { nombre: string; x: number; y: number; r: number };

// Un círculo por departamento reconocido, en el orden del ranking.
function usarCirculos(porDepartamento: VentasDepartamento[]): Circulo[] {
  return useMemo(() => {
    const maximo = Math.max(1, ...porDepartamento.map((d) => Number(d.total)));
    return porDepartamento.flatMap((d) => {
      const dep = DEPARTAMENTO_POR_CODIGO.get(d.codigo);
      if (!dep) return [];
      const { x, y } = proyectar(dep.lat, dep.lon);
      // Área proporcional a la plata (raíz), con un mínimo visible.
      const r = RADIO_MIN + (RADIO_MAX - RADIO_MIN) * Math.sqrt(Number(d.total) / maximo);
      return [{ ...d, nombre: dep.nombre, x, y, r }];
    });
  }, [porDepartamento]);
}

export function MapaVentas({
  porDepartamento,
  cometas,
  formatear,
}: {
  porDepartamento: VentasDepartamento[];
  cometas: readonly Cometa[];
  formatear: (valor: number) => string;
}) {
  const destellos = useMemo(() => new Set(cometas.map((c) => c.codigo)), [cometas]);
  const circulos = usarCirculos(porDepartamento);

  return (
    <div className={styles.mapaDibujo}>
      <svg viewBox={`-1 -1 ${COLUMNAS + 1} ${FILAS + 1}`} overflow="visible" className={styles.mapa} role="img" aria-label="Mapa de Colombia con las ventas de hoy por departamento">
        {/* Recuadro de San Andrés y Providencia: están a 700 km del
            continente. Las islas van en puntos, como el resto del país. */}
        <rect x={RECUADRO_SAN_ANDRES.x} y={RECUADRO_SAN_ANDRES.y} width={RECUADRO_SAN_ANDRES.ancho} height={RECUADRO_SAN_ANDRES.alto} rx={0.6} className={styles.mapaRecuadro} />
        {ISLAS_SAN_ANDRES.map((p) => (
          <circle key={`isla-${p.x}-${p.y}`} cx={p.x} cy={p.y} r={0.26} className={styles.mapaPunto} />
        ))}
        <text x={RECUADRO_SAN_ANDRES.x + RECUADRO_SAN_ANDRES.ancho / 2} y={RECUADRO_SAN_ANDRES.y + RECUADRO_SAN_ANDRES.alto + 0.95} className={styles.mapaRecuadroNombre}>
          San Andrés
        </text>
        {PUNTOS_SILUETA.map((p) => (
          <circle key={`${p.x}-${p.y}`} cx={p.x} cy={p.y} r={0.26} className={styles.mapaPunto} />
        ))}
        {circulos.map((c) => (
          <circle key={c.codigo} cx={c.x} cy={c.y} r={c.r} className={[styles.mapaVenta, destellos.has(c.codigo) ? styles.mapaVentaNueva : ""].join(" ")}>
            <title>{`${c.nombre}: ${formatear(Number(c.total))} · ${c.pedidos} ${c.pedidos === 1 ? "pedido" : "pedidos"}`}</title>
          </circle>
        ))}
        {cometas.map((cometa, i) => {
          const dep = DEPARTAMENTO_POR_CODIGO.get(cometa.codigo);
          if (!dep) return null;
          const fin = proyectar(dep.lat, dep.lon);
          // Entra en diagonal desde arriba a la derecha, como una estrella fugaz.
          const inicio = { x: fin.x + 7, y: -4 };
          const retraso = { animationDelay: `${i * SEPARACION_COMETAS}s` };
          const retrasoImpacto = { animationDelay: `${i * SEPARACION_COMETAS + 0.85}s` };
          const idDegradado = `cometa-${i}-${cometa.id.replace(/[^a-zA-Z0-9-]/g, "")}`;
          return (
            <g key={cometa.id} aria-hidden="true">
              <defs>
                <linearGradient id={idDegradado} gradientUnits="userSpaceOnUse" x1={inicio.x} y1={inicio.y} x2={fin.x} y2={fin.y}>
                  <stop offset="0%" stopColor="white" stopOpacity="0" />
                  <stop offset="100%" stopColor="white" stopOpacity="1" />
                </linearGradient>
              </defs>
              <line x1={inicio.x} y1={inicio.y} x2={fin.x} y2={fin.y} pathLength={1} stroke={`url(#${idDegradado})`} className={styles.cometaEstela} style={retraso} />
              <circle cx={fin.x} cy={fin.y} r={1.4} className={styles.cometaBrillo} style={retrasoImpacto} />
              <circle cx={fin.x} cy={fin.y} r={1} className={styles.cometaAnillo} style={retrasoImpacto} />
              <circle cx={fin.x} cy={fin.y} r={1} className={[styles.cometaAnillo, styles.cometaAnillo2].join(" ")} style={retrasoImpacto} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function RankingDepartamentos({
  porDepartamento,
  sinUbicar,
  cometas,
  formatear,
  deAyer = false,
}: {
  porDepartamento: VentasDepartamento[];
  sinUbicar: number;
  cometas: readonly Cometa[];
  formatear: (valor: number) => string;
  deAyer?: boolean;
}) {
  const destellos = useMemo(() => new Set(cometas.map((c) => c.codigo)), [cometas]);
  const circulos = usarCirculos(porDepartamento);

  return (
    <div className={styles.mapaLista}>
      <p className={styles.etiqueta}>Por departamento</p>
      {circulos.length === 0 ? (
        <p className={styles.vacio}>
          {deAyer ? "Ayer no hubo ventas con destino." : "Todavía no hay ventas hoy. Cuando entre una con destino, se enciende su departamento en el mapa."}
        </p>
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
      {sinUbicar > 0 && (
        <p className={styles.aviso}>
          {sinUbicar} {sinUbicar === 1 ? "venta" : "ventas"} de {deAyer ? "ayer" : "hoy"} sin ubicar (guardadas antes del mapa o sin destino).
        </p>
      )}
    </div>
  );
}

const ETIQUETA_CATEGORIA = new Map<string, string>(CATEGORIAS_PRODUCTO.map((c) => [c.valor, c.etiqueta]));

// Ranking por categoría (3-dic; 4-dic: ML con la categoría principal de la
// publicación en Mercado Libre, Falabella con la del SKU). Va al lado de
// «Por departamento», mismo estilo. Las categorías del SKU llegan como
// clave («hogar») y se traducen; las de ML llegan ya con su nombre.
export function RankingCategorias({
  porCategoria,
  sinCategoria,
  formatear,
  deAyer = false,
}: {
  porCategoria: VentasCategoria[];
  sinCategoria: number;
  formatear: (valor: number) => string;
  deAyer?: boolean;
}) {
  return (
    <div className={styles.mapaLista}>
      <p className={styles.etiqueta}>Por categoría</p>
      {porCategoria.length === 0 ? (
        <p className={styles.vacio}>
          {sinCategoria > 0
            ? `Todavía no se sabe la categoría de las ventas de ${deAyer ? "ayer" : "hoy"}. Las de Mercado Libre se leen de la publicación en unos segundos; las de Falabella salen del SKU (Productos → Crear producto).`
            : deAyer
              ? "Ayer no hubo ventas."
              : "Todavía no hay ventas hoy."}
        </p>
      ) : (
        <ol className={styles.ranking}>
          {porCategoria.slice(0, MAX_RANKING).map((c) => (
            <li key={c.categoria}>
              <span className={styles.rankingNombre}>{ETIQUETA_CATEGORIA.get(c.categoria) ?? c.categoria}</span>
              <span className={styles.rankingPedidos}>{c.pedidos}</span>
              <strong className={styles.rankingMonto}>{formatear(Number(c.total))}</strong>
            </li>
          ))}
        </ol>
      )}
      {sinCategoria > 0 && porCategoria.length > 0 && (
        <p className={styles.aviso}>
          {sinCategoria} {sinCategoria === 1 ? "pedido" : "pedidos"} de {deAyer ? "ayer" : "hoy"} con productos sin categoría.
        </p>
      )}
    </div>
  );
}
