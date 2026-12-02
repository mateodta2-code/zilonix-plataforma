"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { leerConstelacionAction } from "@/app/panel/en-vivo/actions";
import { SEGUNDOS_REFRESCO } from "@/lib/en-vivo/calculo";
import {
  agruparPorMarketplace,
  burbujasQueSubieron,
  ESTADOS_CONSTELACION,
  ETIQUETA_CORTA,
  ETIQUETA_ESTADO,
  ETIQUETA_MOVIMIENTO,
  MAX_CUENTAS_CONSTELACION,
  modoAgrupado,
  NOMBRE_MARKETPLACE,
  ordenAnillo,
  type DatosConstelacion,
  type EstadoConstelacion,
  type NodoCuenta,
} from "@/lib/en-vivo/constelacion-reglas";
import styles from "./Constelacion.module.css";

// Inicio «En vivo» → vista «Constelación» (1-dic-2026): cada cuenta de
// Mercado Libre o Falabella es un hexágono y a su alrededor orbitan los estados de sus
// envíos. Cuando un estado sube entre un refresco y el siguiente, viaja una
// partícula del hexágono a esa burbuja. Diseño propio de Zilonix (idea
// tomada de un tablero de operación que trajo el usuario; no se copia su
// marca ni su aspecto exacto).
//
// Se puede quitar sin tocar nada más: EnVivo solo la monta cuando la vista
// elegida es «constelacion».

const ANCHO = 1000;
const ALTO = 660;
const CENTRO = { x: ANCHO / 2, y: ALTO / 2 };
const RADIO_NODO = 50;
// ZIX en el núcleo (2-dic-2026), animación 3D del GIF «zix giro 360» que
// trajo el usuario, con el fondo quitado cuadro a cuadro (rembg). Dos tiras
// de cuadros con transparencia (148×220 cada cuadro, 70 ms por cuadro):
// - public/marca/zix-quieto.webp: 13 cuadros de pie, en bucle de ida y vuelta.
// - public/marca/zix-celebra.webp: 63 cuadros (se agacha, salta girando 360°,
//   cae, saluda y queda de pie). Solo cuando entra una venta.
// Se pintan con CSS (background-position + steps), así se puede arrancar la
// celebración justo cuando hace falta.
const ZIX_PROPORCION = 148 / 220;
const DURACION_CELEBRACION_MS = 63 * 70;
// Más chico con 3 o 4 cuentas (no tapa el nombre de la de arriba) y en el
// modo agrupado (cabe dentro del anillo de tiendas).
function altoZix(cuentas: number, agrupado = false): number {
  return agrupado || cuentas >= 3 ? 150 : 205;
}
// Distancia del centro del núcleo a los pies de ZIX (la plataforma).
const PIES_ZIX = 62;
export const RADIO_ORBITA = 105;
const RADIO_BURBUJA = 17;
// Tope de partículas por refresco: en un TV viejo, cientos a la vez pesan.
const MAX_PARTICULAS = 8;
const SEPARACION_PARTICULAS_S = 0.35;

type Punto = { x: number; y: number };
// venta = la lanza ZIX (sale de su pecho, no del hexágono de la cuenta).
type Particula = { id: string; desde: Punto; hasta: Punto; estado: EstadoConstelacion; retraso: number; venta: boolean };

// 2-dic-2026 (pedido del usuario): el destello de cada venta sale de ZIX.
// Se espera a que ZIX despegue en su salto (cuadro ~18 de la celebración,
// 0,35 s) para que parezca que la lanza.
const RETRASO_LANZAMIENTO_S = 0.4;
function pechoZix(nucleo: Punto, alto: number): Punto {
  return { x: nucleo.x, y: nucleo.y + PIES_ZIX - alto * 0.55 };
}

// Dónde va el núcleo y cada cuenta. Con una sola cuenta, núcleo a la
// izquierda y cuenta a la derecha (centrados); con dos, a los lados del
// núcleo; con 3 o 4, repartidas en una elipse alrededor.
export function disposicion(n: number): { nucleo: Punto; nodos: Punto[] } {
  if (n <= 0) return { nucleo: CENTRO, nodos: [] };
  if (n === 1) return { nucleo: { x: CENTRO.x - 180, y: CENTRO.y }, nodos: [{ x: CENTRO.x + 160, y: CENTRO.y }] };
  const rx = 330;
  const ry = n === 4 ? 185 : 200;
  const angulos = n === 2 ? [Math.PI, 0] : Array.from({ length: n }, (_, i) => -Math.PI / 2 + (2 * Math.PI * i) / n);
  return { nucleo: CENTRO, nodos: angulos.map((a) => ({ x: CENTRO.x + rx * Math.cos(a), y: CENTRO.y + ry * Math.sin(a) })) };
}

// Las 6 burbujas de una cuenta, en abanico hacia afuera (lejos del núcleo).
export function posicionesBurbujas(nodo: Punto, nucleo: Punto): Punto[] {
  const haciaAfuera = Math.atan2(nodo.y - nucleo.y, nodo.x - nucleo.x);
  const abertura = (150 * Math.PI) / 180;
  const k = ESTADOS_CONSTELACION.length;
  return ESTADOS_CONSTELACION.map((_, i) => {
    const a = haciaAfuera - abertura / 2 + (abertura * i) / (k - 1);
    return { x: nodo.x + RADIO_ORBITA * Math.cos(a), y: nodo.y + RADIO_ORBITA * Math.sin(a) };
  });
}

// Dónde va el nombre de la cuenta: centrado bajo el hexágono, o encima si
// la cuenta está abajo (ahí el abanico de burbujas mira hacia abajo).
export function posicionNombre(nodo: Punto, nucleo: Punto, radio = RADIO_NODO): Punto {
  const dx = nucleo.x - nodo.x;
  const dy = nucleo.y - nodo.y;
  const largo = Math.hypot(dx, dy) || 1;
  const ux = dx / largo;
  const uy = dy / largo;
  // Cuenta a un lado: centrado justo debajo del hexágono (pedido del
  // usuario, 2-dic-2026), más pegado que antes para no rozar «Preparar».
  if (Math.abs(ux) >= Math.abs(uy)) return { x: nodo.x, y: nodo.y + radio + 17 };
  // Cuenta arriba (núcleo abajo): debajo; cuenta abajo: encima.
  return uy > 0 ? { x: nodo.x, y: nodo.y + radio + 22 } : { x: nodo.x, y: nodo.y - radio - 14 };
}

// ── Modo agrupado (más de 4 tiendas, 2-dic-2026) ──
// ZIX en el centro, un anillo con un punto por tienda alrededor de él, y
// afuera un hexágono grande por marketplace con la suma de sus tiendas.
const RADIO_GRUPO = 60;
export const RADIO_PUNTO = 13;
const ANILLO = { rx: 220, ry: 212 };

export function disposicionAgrupada(grupos: number, tiendas: number): { nucleo: Punto; grupos: Punto[]; anillo: Punto[] } {
  // Un solo marketplace: ZIX y su anillo a la izquierda, el hexágono a la
  // derecha. Dos: un hexágono a cada lado del anillo.
  const nucleo = grupos <= 1 ? { x: 370, y: CENTRO.y } : CENTRO;
  const centrosGrupo = grupos <= 1 ? [{ x: 810, y: CENTRO.y }] : [{ x: 150, y: CENTRO.y }, { x: ANCHO - 150, y: CENTRO.y }];
  // Empieza arriba y va en el sentido del reloj, repartidos parejo.
  const anillo = Array.from({ length: tiendas }, (_, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(tiendas, 1);
    return { x: nucleo.x + ANILLO.rx * Math.cos(a), y: nucleo.y + ANILLO.ry * Math.sin(a) };
  });
  return { nucleo, grupos: centrosGrupo.slice(0, Math.max(grupos, 0)), anillo };
}

export type NodoDibujo = { nodo: NodoCuenta; tiendas: number | null; centro: Punto; radio: number; burbujas: Punto[]; nombre: Punto };
export type PuntoTienda = { cuenta: NodoCuenta; centro: Punto };
export type Geometria = { agrupado: boolean; nucleo: Punto; altoZix: number; nodos: NodoDibujo[]; anillo: PuntoTienda[] };

// Todo lo que se dibuja, para 1-4 cuentas sueltas o para el modo agrupado.
export function geometriaConstelacion(cuentas: NodoCuenta[]): Geometria {
  if (!modoAgrupado(cuentas.length)) {
    const { nucleo, nodos } = disposicion(cuentas.length);
    return {
      agrupado: false,
      nucleo,
      altoZix: altoZix(cuentas.length),
      nodos: cuentas.map((nodo, i) => ({ nodo, tiendas: null, centro: nodos[i], radio: RADIO_NODO, burbujas: posicionesBurbujas(nodos[i], nucleo), nombre: posicionNombre(nodos[i], nucleo) })),
      anillo: [],
    };
  }
  const grupos = agruparPorMarketplace(cuentas);
  const tiendas = ordenAnillo(cuentas);
  const d = disposicionAgrupada(grupos.length, tiendas.length);
  return {
    agrupado: true,
    nucleo: d.nucleo,
    altoZix: altoZix(cuentas.length, true),
    nodos: grupos.map((g, i) => ({
      nodo: g,
      tiendas: g.tiendas,
      centro: d.grupos[i],
      radio: RADIO_GRUPO,
      burbujas: posicionesBurbujas(d.grupos[i], d.nucleo),
      nombre: posicionNombre(d.grupos[i], d.nucleo, RADIO_GRUPO),
    })),
    anillo: tiendas.map((cuenta, i) => ({ cuenta, centro: d.anillo[i] })),
  };
}

// De dónde sale y a dónde llega la partícula de un estado que subió.
// - Sueltas: del hexágono de la cuenta (la venta, del pecho de ZIX) a su burbuja.
// - Agrupado: la venta sale de ZIX hacia el punto de la tienda que vendió,
//   así se ve cuál fue; los demás estados, del punto de la tienda a la
//   burbuja de su marketplace.
export function trayectoParticula(geo: Geometria, cuentaId: string, estado: EstadoConstelacion): { desde: Punto; hasta: Punto } | null {
  const indiceEstado = ESTADOS_CONSTELACION.indexOf(estado);
  const venta = estado === "ventas";
  const pecho = pechoZix(geo.nucleo, geo.altoZix);
  if (!geo.agrupado) {
    const n = geo.nodos.find((x) => x.nodo.id === cuentaId);
    if (!n) return null;
    return { desde: venta ? pecho : n.centro, hasta: n.burbujas[indiceEstado] };
  }
  const punto = geo.anillo.find((p) => p.cuenta.id === cuentaId);
  if (!punto) return null;
  if (venta) return { desde: pecho, hasta: punto.centro };
  const grupo = geo.nodos.find((n) => n.nodo.marketplace === punto.cuenta.marketplace);
  return grupo ? { desde: punto.centro, hasta: grupo.burbujas[indiceEstado] } : null;
}

function hexagono(c: Punto, r: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = -Math.PI / 2 + (Math.PI / 3) * i;
    return `${(c.x + r * Math.cos(a)).toFixed(1)},${(c.y + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}

// Estrellas del fondo: siempre las mismas (semilla fija), sin Math.random,
// para que el servidor y el navegador dibujen igual.
const ESTRELLAS: (Punto & { r: number; o: number })[] = (() => {
  let s = 7;
  const azar = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  return Array.from({ length: 110 }, () => ({ x: azar() * ANCHO, y: azar() * ALTO, r: 0.6 + azar() * 1.3, o: 0.15 + azar() * 0.45 }));
})();

function iniciales(nombre: string): string {
  const limpio = nombre.replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ ]/g, " ").trim();
  const partes = limpio.split(/\s+/).filter(Boolean);
  const texto = partes.length >= 2 ? partes[0][0] + partes[1][0] : limpio.slice(0, 2);
  return (texto || "ML").toUpperCase();
}

function hora(ts: string): string {
  return new Intl.DateTimeFormat("es-CO", { hour: "2-digit", minute: "2-digit", timeZone: "America/Bogota" }).format(new Date(ts));
}

export function Constelacion({ empresaId, prueba }: { empresaId: string; prueba: number }) {
  const router = useRouter();
  const [datos, setDatos] = useState<DatosConstelacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [particulas, setParticulas] = useState<Particula[]>([]);
  // ZIX salta feliz solo con ventas nuevas (o «Probar efecto»).
  const [zixFeliz, setZixFeliz] = useState(false);
  const [celebracion, setCelebracion] = useState(0);
  const finCelebracion = useRef<number | null>(null);
  const [sinMovimiento, setSinMovimiento] = useState(false);
  const ventasAntes = useRef<number | null>(null);
  const [nuevos, setNuevos] = useState<Set<string>>(new Set());
  const anteriores = useRef<NodoCuenta[] | null>(null);
  const movimientosVistos = useRef<Set<string> | null>(null);
  const contador = useRef(0);
  const ultimosDatos = useRef<DatosConstelacion | null>(null);
  // Modo agrupado: tiendas cuyo punto se enciende porque algo suyo subió.
  const [encendidas, setEncendidas] = useState<Set<string>>(new Set());

  const geo = useMemo(() => geometriaConstelacion(datos?.cuentas ?? []), [datos]);
  const { nucleo } = geo;

  const celebrar = useCallback(() => {
    // Una venta durante otra celebración la vuelve a empezar desde el inicio.
    if (finCelebracion.current) window.clearTimeout(finCelebracion.current);
    setCelebracion((n) => n + 1);
    setZixFeliz(true);
    finCelebracion.current = window.setTimeout(() => setZixFeliz(false), DURACION_CELEBRACION_MS);
  }, []);

  useEffect(() => {
    setSinMovimiento(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    // Precarga la celebración: la primera venta se ve completa, sin esperar.
    const precarga = new Image();
    precarga.src = "/marca/zix-celebra.webp";
  }, []);

  const lanzar = useCallback(
    (subidas: { cuentaId: string; estado: EstadoConstelacion }[], cuentas: NodoCuenta[]) => {
      const g = geometriaConstelacion(cuentas);
      const lista = subidas.slice(0, MAX_PARTICULAS).flatMap((s, i) => {
        const trayecto = trayectoParticula(g, s.cuentaId, s.estado);
        if (!trayecto) return [];
        const venta = s.estado === "ventas";
        contador.current += 1;
        return [
          {
            id: `p-${contador.current}`,
            ...trayecto,
            estado: s.estado,
            retraso: i * SEPARACION_PARTICULAS_S + (venta ? RETRASO_LANZAMIENTO_S : 0),
            venta,
          },
        ];
      });
      if (g.agrupado && subidas.length > 0) {
        setEncendidas(new Set(subidas.map((s) => s.cuentaId)));
        window.setTimeout(() => setEncendidas(new Set()), 5000);
      }
      if (lista.length === 0) return;
      setParticulas(lista);
      window.setTimeout(() => setParticulas([]), (MAX_PARTICULAS * SEPARACION_PARTICULAS_S + RETRASO_LANZAMIENTO_S + 3) * 1000);
    },
    []
  );

  const refrescar = useCallback(async () => {
    try {
      const r = await leerConstelacionAction(empresaId);
      if (!r.ok) {
        if (r.cambioEmpresa) router.refresh();
        return setError(r.mensaje);
      }
      const d = r.datos;
      setError(null);
      lanzar(burbujasQueSubieron(anteriores.current, d.cuentas), d.cuentas);
      anteriores.current = d.cuentas;
      // Ventas de hoy (todas las cuentas): si subieron, ZIX celebra.
      if (ventasAntes.current !== null && d.totales.ventas > ventasAntes.current) celebrar();
      ventasAntes.current = d.totales.ventas;
      // Movimientos que no estaban en el refresco anterior: se resaltan.
      const ids = d.movimientos.map((m) => m.id);
      if (movimientosVistos.current) {
        const recien = ids.filter((id) => !movimientosVistos.current?.has(id));
        setNuevos(new Set(recien));
        if (recien.length > 0) window.setTimeout(() => setNuevos(new Set()), 6000);
      }
      movimientosVistos.current = new Set(ids);
      ultimosDatos.current = d;
      setDatos(d);
    } catch {
      setError("Sin conexión: se reintenta solo.");
    }
  }, [lanzar, celebrar, empresaId, router]);

  useEffect(() => {
    void refrescar();
    const intervalo = window.setInterval(() => document.visibilityState === "visible" && void refrescar(), SEGUNDOS_REFRESCO * 1000);
    return () => window.clearInterval(intervalo);
  }, [refrescar]);

  // «✨ Probar efecto» del encabezado: una partícula a cada estado de la
  // primera cuenta, sin tocar ningún dato.
  useEffect(() => {
    const d = ultimosDatos.current;
    if (prueba === 0 || !d || d.cuentas.length === 0) return;
    lanzar(
      ESTADOS_CONSTELACION.map((estado) => ({ cuentaId: d.cuentas[0].id, estado })),
      d.cuentas
    );
    celebrar();
  }, [prueba, lanzar, celebrar]);

  const nombreCuenta = useMemo(() => new Map((datos?.cuentas ?? []).map((c) => [c.id, c.nombre])), [datos]);
  const destinos = useMemo(() => new Set(particulas.map((p) => `${p.hasta.x}-${p.hasta.y}`)), [particulas]);

  if (!datos) {
    return <p className={styles.cargando}>{error ?? "Cargando la constelación…"}</p>;
  }

  return (
    <div className={styles.constelacion}>
      <ul className={styles.tarjetas} aria-label="Envíos por estado, todas las cuentas">
        {ESTADOS_CONSTELACION.map((estado) => (
          <li key={estado} className={`${styles.tarjeta} ${styles[`estado_${estado}`]}`}>
            <span className={styles.tarjetaEtiqueta}>{ETIQUETA_ESTADO[estado]}</span>
            <strong className={styles.tarjetaNumero}>{datos.totales[estado].toLocaleString("es-CO")}</strong>
          </li>
        ))}
      </ul>

      <div className={styles.cuerpo}>
        <div className={styles.lienzo}>
          {datos.cuentas.length === 0 ? (
            <p className={styles.vacio}>Conecta una cuenta de Mercado Libre o Falabella para ver su constelación.</p>
          ) : (
            <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} className={styles.svg} role="img" aria-label="Constelación de envíos por cuenta de Mercado Libre y Falabella">
              {ESTRELLAS.map((e, i) => (
                <circle key={i} cx={e.x} cy={e.y} r={e.r} className={styles.estrella} style={{ opacity: e.o, animationDelay: `${(i % 9) * 0.6}s` }} />
              ))}

              {geo.agrupado && (
                <ellipse cx={nucleo.x} cy={nucleo.y} rx={220} ry={212} className={styles.anilloGuia} />
              )}

              {geo.nodos.map(({ nodo: cuenta, centro, burbujas }) => (
                <g key={`lineas-${cuenta.id}`}>
                  <line x1={nucleo.x} y1={nucleo.y} x2={centro.x} y2={centro.y} className={styles.enlaceCentro} />
                  {burbujas.map((b, i) => (
                    <line key={i} x1={centro.x} y1={centro.y} x2={b.x} y2={b.y} className={styles.enlaceBurbuja} />
                  ))}
                </g>
              ))}

              {/* Núcleo: ZIX (animación del GIF) sobre una plataforma. De pie
                  respirando; salta y gira 360° SOLO cuando entra una venta. */}
              <ellipse cx={nucleo.x} cy={nucleo.y + PIES_ZIX} rx={62} ry={15} className={`${styles.plataforma} ${zixFeliz ? styles.plataformaFeliz : ""}`} />
              <ellipse cx={nucleo.x} cy={nucleo.y + PIES_ZIX} rx={74} ry={19} className={styles.plataformaAro} />
              <ellipse cx={nucleo.x} cy={nucleo.y + PIES_ZIX} rx={34} ry={7} className={`${styles.zixSombra} ${zixFeliz ? styles.zixSombraSalta : ""}`} />
              <foreignObject
                x={nucleo.x - (geo.altoZix * ZIX_PROPORCION) / 2 - 20}
                y={nucleo.y + PIES_ZIX - geo.altoZix - 40}
                width={geo.altoZix * ZIX_PROPORCION + 40}
                height={geo.altoZix + 44}
                className={styles.zixLienzo}
              >
                <div className={styles.zixEscena}>
                  <div
                    key={zixFeliz ? `celebra-${celebracion}` : "quieto"}
                    role="img"
                    aria-label="ZIX, el asistente de Zilonix Seller"
                    className={`${styles.zixSprite} ${zixFeliz ? styles.zixCelebra : styles.zixQuieto} ${sinMovimiento ? styles.zixSinMovimiento : ""}`}
                  />
                </div>
              </foreignObject>
              {zixFeliz && (
                <text key={contador.current} x={nucleo.x} y={nucleo.y + PIES_ZIX - geo.altoZix - 12} className={styles.zixGlobo}>
                  ¡Venta! 🎉
                </text>
              )}
              <text x={nucleo.x} y={nucleo.y + PIES_ZIX + 40} className={styles.nucleoTotal}>
                {datos.totalMovimientos.toLocaleString("es-CO")} {datos.totalMovimientos === 1 ? "movimiento hoy" : "movimientos hoy"}
              </text>

              {/* Modo agrupado: un punto por tienda, con sus iniciales. Se
                  enciende cuando algo suyo sube; el nombre, al pasar el mouse. */}
              {geo.anillo.map(({ cuenta, centro }) => (
                <g
                  key={`punto-${cuenta.id}`}
                  className={`${styles.punto} ${cuenta.marketplace === "falabella" ? styles.puntoFalabella : ""} ${encendidas.has(cuenta.id) ? styles.puntoEncendido : ""}`}
                >
                  <circle cx={centro.x} cy={centro.y} r={RADIO_PUNTO} />
                  <text x={centro.x} y={centro.y + 3.5} className={styles.puntoIniciales}>
                    {iniciales(cuenta.nombre)}
                  </text>
                  <title>{`${cuenta.nombre} (${NOMBRE_MARKETPLACE[cuenta.marketplace]}): ${cuenta.conteos.ventas} ventas y ${cuenta.movimientos} movimientos hoy`}</title>
                </g>
              ))}

              {geo.nodos.map(({ nodo: cuenta, tiendas, centro, radio, burbujas, nombre }) => (
                <g key={cuenta.id}>
                  <circle cx={centro.x} cy={centro.y} r={radio + 10} className={styles.arcoGiratorio} />
                  <polygon points={hexagono(centro, radio)} className={`${styles.nodo} ${cuenta.marketplace === "falabella" ? styles.nodoFalabella : ""}`} />
                  <text x={centro.x} y={centro.y} className={styles.nodoIniciales}>
                    {tiendas === null ? iniciales(cuenta.nombre) : cuenta.marketplace === "ml" ? "ML" : "F"}
                  </text>
                  <text x={centro.x} y={centro.y + 22} className={styles.nodoNumero}>
                    {cuenta.movimientos.toLocaleString("es-CO")}
                  </text>
                  <text x={nombre.x} y={nombre.y} className={styles.nodoNombre}>
                    {/* Agrupado: solo «15 tiendas»; el marketplace ya lo dicen el color y «ML»/«F» (el nombre largo se montaba sobre «Preparar»). */}
                    {tiendas === null ? cuenta.nombre.slice(0, 28) : `${tiendas} ${tiendas === 1 ? "tienda" : "tiendas"}`}
                  </text>
                  <title>
                    {tiendas === null
                      ? `${cuenta.nombre} (${NOMBRE_MARKETPLACE[cuenta.marketplace]}): ${cuenta.movimientos} movimientos hoy`
                      : `${cuenta.nombre}, suma de ${tiendas} ${tiendas === 1 ? "tienda" : "tiendas"}: ${cuenta.movimientos} movimientos hoy`}
                  </title>

                  {burbujas.map((b, i) => {
                    const estado = ESTADOS_CONSTELACION[i];
                    const llega = destinos.has(`${b.x}-${b.y}`);
                    return (
                      <g key={estado} className={`${styles.burbuja} ${styles[`estado_${estado}`]} ${llega ? styles.burbujaLlega : ""}`}>
                        <polygon points={hexagono(b, RADIO_BURBUJA)} />
                        <text x={b.x} y={b.y + 4} className={styles.burbujaNumero}>
                          {cuenta.conteos[estado] > 999 ? "999+" : cuenta.conteos[estado]}
                        </text>
                        <text x={b.x} y={b.y + RADIO_BURBUJA + 12} className={styles.burbujaEtiqueta}>
                          {ETIQUETA_CORTA[estado]}
                        </text>
                        <title>{`${cuenta.nombre}${tiendas === null ? "" : " (todas sus tiendas)"} · ${ETIQUETA_ESTADO[estado]}: ${cuenta.conteos[estado]}`}</title>
                      </g>
                    );
                  })}
                </g>
              ))}

              {particulas.map((p) => (
                <g key={p.id} aria-hidden="true" className={styles[`estado_${p.estado}`]}>
                  <line
                    x1={p.desde.x}
                    y1={p.desde.y}
                    x2={p.hasta.x}
                    y2={p.hasta.y}
                    pathLength={1}
                    className={`${styles.particula} ${p.venta ? styles.particulaVenta : ""}`}
                    style={{ animationDelay: `${p.retraso}s` }}
                  />
                  {/* La venta estalla al llegar a su burbuja. */}
                  {p.venta && (
                    <>
                      <circle cx={p.hasta.x} cy={p.hasta.y} r={10} className={styles.impactoVenta} style={{ animationDelay: `${p.retraso + 1.05}s` }} />
                      <circle cx={p.hasta.x} cy={p.hasta.y} r={10} className={styles.anilloVenta} style={{ animationDelay: `${p.retraso + 1.05}s` }} />
                    </>
                  )}
                </g>
              ))}
            </svg>
          )}
          {datos.cuentas.length > 0 && (
            <ul className={styles.leyenda} aria-label="Colores por marketplace">
              {(["ml", "falabella"] as const)
                .filter((m) => datos.cuentas.some((c) => c.marketplace === m))
                .map((m) => (
                  <li key={m} className={m === "falabella" ? styles.leyendaFalabella : styles.leyendaMl}>
                    {NOMBRE_MARKETPLACE[m]}
                  </li>
                ))}
            </ul>
          )}
          {geo.agrupado && (
            <p className={styles.nota}>
              Con más de {MAX_CUENTAS_CONSTELACION} tiendas se agrupan por marketplace: cada punto del anillo es una tienda. Pasa el mouse por un punto para ver su nombre y sus números.
            </p>
          )}
          {datos.cuentasFuera > 0 && (
            <p className={styles.nota}>
              Se dibujan las {datos.cuentas.length} tiendas con más movimiento; {datos.cuentasFuera} {datos.cuentasFuera === 1 ? "tienda más suma" : "tiendas más suman"} en las tarjetas de arriba.
            </p>
          )}
          {error && <p className={styles.aviso}>{error}</p>}
        </div>

        <aside className={styles.movimientos} aria-label="Últimos movimientos de hoy">
          <p className={styles.movimientosTitulo}>Movimientos</p>
          {datos.movimientos.length === 0 ? (
            <p className={styles.vacio}>Todavía no hay movimientos hoy.</p>
          ) : (
            <ol className={styles.lista}>
              {datos.movimientos.map((m) => (
                <li key={m.id} className={`${styles.movimiento} ${styles[`mov_${m.tipo}`]} ${nuevos.has(m.id) ? styles.movimientoNuevo : ""}`}>
                  <span className={styles.movimientoTipo}>{ETIQUETA_MOVIMIENTO[m.tipo]}</span>
                  <span className={styles.movimientoPedido}>#{m.pedido}</span>
                  <span className={styles.movimientoMeta}>
                    {nombreCuenta.get(m.cuentaId) ?? "Otra cuenta"} · {hora(m.ts)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
      <p className={styles.nota}>
        Burbujas: envíos de pedidos de los últimos 30 días en su estado actual; «Ventas hoy» y «Entregado hoy» cuentan solo hoy. Falabella se actualiza cada vez que corre su sincronización, por eso sus movimientos llegan en tandas.
      </p>
    </div>
  );
}
