"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { leerConstelacionAction } from "@/app/panel/en-vivo/actions";
import { SEGUNDOS_REFRESCO } from "@/lib/en-vivo/calculo";
import {
  burbujasQueSubieron,
  ESTADOS_CONSTELACION,
  ETIQUETA_CORTA,
  ETIQUETA_ESTADO,
  ETIQUETA_MOVIMIENTO,
  NOMBRE_MARKETPLACE,
  repartirTiendas,
  type DatosConstelacion,
  type EstadoConstelacion,
  type NodoCuenta,
} from "@/lib/en-vivo/constelacion-reglas";
import { formatearMonedaIso } from "@/lib/ml/sitios";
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
// Más chico con 3 o 4 cuentas: así no tapa el nombre de la cuenta de arriba.
function altoZix(cuentas: number): number {
  return cuentas >= 3 ? 150 : 205;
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
export function posicionNombre(nodo: Punto, nucleo: Punto): Punto {
  const dx = nucleo.x - nodo.x;
  const dy = nucleo.y - nodo.y;
  const largo = Math.hypot(dx, dy) || 1;
  const ux = dx / largo;
  const uy = dy / largo;
  // Cuenta a un lado: centrado justo debajo del hexágono (pedido del
  // usuario, 2-dic-2026), más pegado que antes para no rozar «Preparar».
  if (Math.abs(ux) >= Math.abs(uy)) return { x: nodo.x, y: nodo.y + RADIO_NODO + 17 };
  // Cuenta arriba (núcleo abajo): debajo; cuenta abajo: encima.
  return uy > 0 ? { x: nodo.x, y: nodo.y + RADIO_NODO + 22 } : { x: nodo.x, y: nodo.y - RADIO_NODO - 14 };
}

// ── Tiendas flotantes (más de 4, 2-dic-2026, pedido del usuario) ──
// Las 4 que más venden van grandes, como siempre; las demás flotan en
// pequeño en los huecos libres alrededor. Los huecos se calculan una vez
// sobre la disposición de 4: una rejilla de la que se quitan los puntos que
// caen encima de un hexágono, una burbuja, su texto, un nombre, una línea
// o ZIX. Luego se reparten parejo por ángulo, así rodean todo el dibujo.
// Un poco más grandes que las burbujas de estado (17), pedido del usuario.
export const RADIO_FLOTANTE = 22;
// Radio alrededor de cada tienda grande donde no puede caer una flotante:
// su órbita de burbujas, la burbuja y su etiqueta, y aire de sobra.
export const ORBITA_LIBRE = RADIO_ORBITA + RADIO_BURBUJA + 30;
const PASO_REJILLA = 52;
const MARGEN = 6;

function distanciaASegmento(p: Punto, a: Punto, b: Punto): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

let huecosCalculados: Punto[] | null = null;
export function huecosFlotantes(): Punto[] {
  if (huecosCalculados) return huecosCalculados;
  const { nucleo, nodos } = disposicion(4);
  const r = RADIO_FLOTANTE + MARGEN;
  const libre = (p: Punto) => {
    // ZIX, su plataforma y «N movimientos hoy».
    if (Math.abs(p.x - nucleo.x) < 95 + r && p.y > nucleo.y - 125 - r && p.y < nucleo.y + 108 + r) return false;
    for (const nodo of nodos) {
      // Nada dentro de la órbita de una tienda grande (sus burbujas y
      // textos): una flotante pegada a «En camino» se confundía con una
      // burbuja más (captura del usuario en staging, 2-dic-2026).
      if (Math.hypot(p.x - nodo.x, p.y - nodo.y) < ORBITA_LIBRE + r) return false;
      if (distanciaASegmento(p, nucleo, nodo) < r) return false;
      const nombre = posicionNombre(nodo, nucleo);
      if (Math.abs(p.x - nombre.x) < 85 + r && Math.abs(p.y - nombre.y + 4) < 8 + r) return false;
      for (const b of posicionesBurbujas(nodo, nucleo)) {
        if (Math.hypot(p.x - b.x, p.y - b.y) < RADIO_BURBUJA + r) return false;
        if (distanciaASegmento(p, nodo, b) < r - 4) return false;
        if (Math.abs(p.x - b.x) < 32 + r && Math.abs(p.y - (b.y + RADIO_BURBUJA + 9)) < 6 + r) return false;
      }
    }
    return true;
  };
  const libres: Punto[] = [];
  for (let fila = 0, y = 28; y <= ALTO - 28; fila++, y += PASO_REJILLA * 0.87)
    for (let x = 28 + (fila % 2) * (PASO_REJILLA / 2); x <= ANCHO - 28; x += PASO_REJILLA) {
      const p = { x: Math.round(x), y: Math.round(y) };
      if (libre(p)) libres.push(p);
    }
  // Por ángulo alrededor del centro: al tomar uno de cada N, quedan repartidos.
  huecosCalculados = libres.sort((a, b) => Math.atan2(a.y - CENTRO.y, a.x - CENTRO.x) - Math.atan2(b.y - CENTRO.y, b.x - CENTRO.x));
  return huecosCalculados;
}

export function lugaresFlotantes(cantidad: number): Punto[] {
  const huecos = huecosFlotantes();
  const k = Math.min(cantidad, huecos.length);
  return Array.from({ length: k }, (_, i) => huecos[Math.floor((i * huecos.length) / k)]);
}

export type NodoDibujo = { nodo: NodoCuenta; centro: Punto; burbujas: Punto[]; nombre: Punto };
export type TiendaFlotante = { cuenta: NodoCuenta; centro: Punto };
export type Geometria = { nucleo: Punto; altoZix: number; nodos: NodoDibujo[]; flotantes: TiendaFlotante[]; elegida: string | null };

// Todo lo que se dibuja: hasta 4 grandes y, si hay más, las flotantes.
export function geometriaConstelacion(cuentas: NodoCuenta[], elegida: string | null = null): Geometria {
  const reparto = repartirTiendas(cuentas, elegida);
  const { nucleo, nodos } = disposicion(reparto.grandes.length);
  const lugares = lugaresFlotantes(reparto.flotantes.length);
  return {
    nucleo,
    altoZix: altoZix(reparto.grandes.length),
    nodos: reparto.grandes.map((nodo, i) => ({ nodo, centro: nodos[i], burbujas: posicionesBurbujas(nodos[i], nucleo), nombre: posicionNombre(nodos[i], nucleo) })),
    flotantes: lugares.map((centro, i) => ({ cuenta: reparto.flotantes[i], centro })),
    elegida: reparto.elegida,
  };
}

// De dónde sale y a dónde llega la partícula de un estado que subió.
// - Grande: del hexágono de la cuenta (la venta, del pecho de ZIX) a su burbuja.
// - Flotante: solo la venta, de ZIX hasta la tienda (así se ve cuál vendió);
//   lo demás solo la enciende.
export function trayectoParticula(geo: Geometria, cuentaId: string, estado: EstadoConstelacion): { desde: Punto; hasta: Punto } | null {
  const venta = estado === "ventas";
  const pecho = pechoZix(geo.nucleo, geo.altoZix);
  const n = geo.nodos.find((x) => x.nodo.id === cuentaId);
  if (n) return { desde: venta ? pecho : n.centro, hasta: n.burbujas[ESTADOS_CONSTELACION.indexOf(estado)] };
  const f = geo.flotantes.find((x) => x.cuenta.id === cuentaId);
  return f && venta ? { desde: pecho, hasta: f.centro } : null;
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

// Plata (2-dic-2026, pedido del usuario): completa en tarjetas y núcleo,
// corta («$ 1,2 M») dentro del hexágono, donde no cabe más.
function plata(valor: number, moneda: string): string {
  return formatearMonedaIso(Math.round(valor), moneda).replace(/[,.]00$/, "");
}
function plataCorta(valor: number, moneda: string): string {
  try {
    return new Intl.NumberFormat("es-CO", { style: "currency", currency: moneda, notation: "compact", maximumFractionDigits: 1 }).format(valor);
  } catch {
    return plata(valor, moneda);
  }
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
  // Tiendas flotantes que se encienden porque algo suyo subió.
  const [encendidas, setEncendidas] = useState<Set<string>>(new Set());
  // Tienda flotante que se tocó para verla en grande (null = orden normal).
  const [elegida, setElegida] = useState<string | null>(null);
  const elegidaRef = useRef<string | null>(null);
  elegidaRef.current = elegida;

  const geo = useMemo(() => geometriaConstelacion(datos?.cuentas ?? [], elegida), [datos, elegida]);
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
      const g = geometriaConstelacion(cuentas, elegidaRef.current);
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
      const flotantes = subidas.filter((s) => g.flotantes.some((f) => f.cuenta.id === s.cuentaId));
      if (flotantes.length > 0) {
        setEncendidas(new Set(flotantes.map((s) => s.cuentaId)));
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
            {estado === "ventas" && <span className={styles.tarjetaPlata}>{plata(datos.vendido, datos.moneda)}</span>}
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
                <tspan className={styles.nucleoPlata}>{plata(datos.vendido, datos.moneda)}</tspan>
                {` · ${datos.totalMovimientos.toLocaleString("es-CO")} ${datos.totalMovimientos === 1 ? "movimiento hoy" : "movimientos hoy"}`}
              </text>

              {/* Tiendas que no están entre las 4 que más venden: flotan en
                  pequeño. Al tocar una, pasa a grande (cambia con la 4.ª). */}
              {geo.flotantes.map(({ cuenta, centro }, i) => (
                <g
                  key={`flotante-${cuenta.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Ver ${cuenta.nombre} en grande`}
                  onClick={() => setElegida(cuenta.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setElegida(cuenta.id))}
                  className={`${styles.flotante} ${cuenta.marketplace === "falabella" ? styles.flotanteFalabella : ""} ${encendidas.has(cuenta.id) ? styles.flotanteEncendida : ""}`}
                  style={{ animationDelay: `${-((i * 0.37) % 3)}s` }}
                >
                  <polygon points={hexagono(centro, RADIO_FLOTANTE)} />
                  <text x={centro.x} y={centro.y + 4.5} className={styles.flotanteIniciales}>
                    {iniciales(cuenta.nombre)}
                  </text>
                  <title>{`${cuenta.nombre} (${NOMBRE_MARKETPLACE[cuenta.marketplace]}): ${plata(cuenta.vendido, datos.moneda)} vendido, ${cuenta.conteos.ventas} ventas y ${cuenta.movimientos} movimientos hoy. Toca para verla en grande.`}</title>
                </g>
              ))}

              {geo.nodos.map(({ nodo: cuenta, centro, burbujas, nombre }) => {
                const esElegida = cuenta.id === geo.elegida;
                return (
                <g key={cuenta.id} className={styles.nodoGrupo}>
                  <circle cx={centro.x} cy={centro.y} r={RADIO_NODO + 10} className={styles.arcoGiratorio} />
                  <polygon
                    points={hexagono(centro, RADIO_NODO)}
                    className={`${styles.nodo} ${cuenta.marketplace === "falabella" ? styles.nodoFalabella : ""} ${esElegida ? styles.nodoElegido : ""}`}
                    {...(esElegida
                      ? {
                          role: "button",
                          tabIndex: 0,
                          "aria-label": `Volver al orden normal`,
                          onClick: () => setElegida(null),
                          onKeyDown: (e: KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setElegida(null)),
                        }
                      : {})}
                  />
                  <text x={centro.x} y={centro.y} className={styles.nodoIniciales}>
                    {iniciales(cuenta.nombre)}
                  </text>
                  {/* Lo vendido hoy por la tienda (antes: cantidad de movimientos, que sigue en el globo). */}
                  <text x={centro.x} y={centro.y + 22} className={styles.nodoNumero}>
                    {plataCorta(cuenta.vendido, datos.moneda)}
                  </text>
                  <text x={nombre.x} y={nombre.y} className={styles.nodoNombre}>
                    {cuenta.nombre.slice(0, 28)}
                  </text>
                  <title>
                    {`${cuenta.nombre} (${NOMBRE_MARKETPLACE[cuenta.marketplace]}): ${plata(cuenta.vendido, datos.moneda)} vendido, ${cuenta.conteos.ventas} ventas y ${cuenta.movimientos} movimientos hoy${esElegida ? ". Toca para volver al orden normal." : ""}`}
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
                        <title>{`${cuenta.nombre} · ${ETIQUETA_ESTADO[estado]}: ${cuenta.conteos[estado]}${estado === "ventas" ? ` (${plata(cuenta.vendido, datos.moneda)})` : ""}`}</title>
                      </g>
                    );
                  })}
                </g>
                );
              })}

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
          {geo.flotantes.length > 0 && (
            <p className={styles.nota}>
              {geo.elegida
                ? "Toca otra vez la tienda que pasaste a grande para volver al orden normal."
                : "En grande, las 4 tiendas que más venden hoy. Toca una de las pequeñas para verla en grande; pasa el mouse para ver su nombre y sus números."}
            </p>
          )}
          {datos.cuentasFuera > 0 && (
            <p className={styles.nota}>
              Se dibujan las {datos.cuentas.length} tiendas que más venden; {datos.cuentasFuera} {datos.cuentasFuera === 1 ? "tienda más suma" : "tiendas más suman"} en las tarjetas de arriba.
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
