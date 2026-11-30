"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { guardarMetaVentasDiaAction, leerEnVivoAction, quitarMetaVentasDiaAction } from "@/app/panel/en-vivo/actions";
import { Boton } from "@/components/marco/Boton";
import { desbloquearSonido, tocarCaching } from "@/components/notificaciones/sonidoCaching";
import { avanceMeta, cruzoMeta, haceCuanto, idsNuevos, SEGUNDOS_REFRESCO, variacionPct } from "@/lib/en-vivo/calculo";
import type { DatosEnVivo } from "@/lib/en-vivo/datos";
import { formatearMonedaIso } from "@/lib/ml/sitios";
import { DEPARTAMENTO_POR_CODIGO } from "@/lib/en-vivo/mapa-colombia";
import styles from "./EnVivo.module.css";
import { MapaVentas, type Cometa } from "./MapaVentas";

// Inicio «En vivo» (29-nov): contador grande de lo vendido hoy, gráfica
// por hora contra ayer, últimas ventas, meta del día con celebración y
// «Modo TV» (pantalla completa para dejarla en un televisor). Se refresca
// sola cada SEGUNDOS_REFRESCO mientras la pestaña está visible. Debajo, el
// mapa de Colombia por departamento (MapaVentas, solo Mercado Libre).

const NOMBRE_MARKETPLACE = { ml: "Mercado Libre", falabella: "Falabella" } as const;

function plata(valor: number, moneda: string): string {
  return formatearMonedaIso(Math.round(valor), moneda).replace(/[,.]00$/, "");
}

// El contador sube animado del valor anterior al nuevo (~1,2 s).
function useNumeroAnimado(objetivo: number): number {
  const [valor, setValor] = useState(objetivo);
  const desde = useRef(objetivo);
  useEffect(() => {
    const inicio = performance.now();
    const origen = desde.current;
    if (origen === objetivo) return;
    let cuadro = 0;
    const paso = (t: number) => {
      const p = Math.min(1, (t - inicio) / 1200);
      const suave = 1 - Math.pow(1 - p, 3);
      const actual = origen + (objetivo - origen) * suave;
      setValor(actual);
      desde.current = actual;
      if (p < 1) cuadro = requestAnimationFrame(paso);
    };
    cuadro = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(cuadro);
  }, [objetivo]);
  return valor;
}

// Si este navegador ya recibe las notificaciones de venta, el «caching» lo
// pone SonidoVentas al llegar el aviso: aquí no se repite.
async function tieneAvisosActivos(): Promise<boolean> {
  try {
    if (!("serviceWorker" in navigator) || typeof Notification === "undefined" || Notification.permission !== "granted") return false;
    const registro = await navigator.serviceWorker.getRegistration("/");
    return Boolean(await registro?.pushManager.getSubscription());
  } catch {
    return false;
  }
}

export function EnVivo({ inicial, puedeFijarMeta }: { inicial: DatosEnVivo; puedeFijarMeta: boolean }) {
  const [datos, setDatos] = useState(inicial);
  const [ahora, setAhora] = useState(() => new Date());
  const [nuevas, setNuevas] = useState<Set<string>>(new Set());
  const [cometas, setCometas] = useState<Cometa[]>([]);
  const [celebrando, setCelebrando] = useState(false);
  const [modoTv, setModoTv] = useState(false);
  const [editandoMeta, setEditandoMeta] = useState(false);
  const [textoMeta, setTextoMeta] = useState("");
  const [avisoMeta, setAvisoMeta] = useState<string | null>(null);
  const [desconectado, setDesconectado] = useState(false);
  const vistas = useRef(new Set(inicial.ultimas.map((v) => v.id)));
  const totalAnterior = useRef(Number(inicial.hoy.total));
  const conAvisos = useRef(false);
  const bloque = useRef<HTMLElement>(null);

  const total = Number(datos.hoy.total);
  const meta = datos.meta === null ? null : Number(datos.meta);
  const totalAnimado = useNumeroAnimado(total);

  useEffect(() => {
    void tieneAvisosActivos().then((si) => (conAvisos.current = si));
  }, []);

  const celebrar = useCallback((dia: string, montoMeta: string) => {
    // Una vez por día y meta en este navegador: un TV encendido no repite.
    const clave = `zx-meta-dia-${dia}-${montoMeta}`;
    try {
      if (localStorage.getItem(clave)) return;
      localStorage.setItem(clave, "1");
    } catch {
      // Navegación privada sin localStorage: se celebra igual.
    }
    setCelebrando(true);
    tocarCaching();
    window.setTimeout(() => setCelebrando(false), 6000);
  }, []);

  const refrescar = useCallback(async () => {
    try {
      const r = await leerEnVivoAction();
      if (!r.ok) return;
      const d = r.datos;
      setDesconectado(false);
      const recien = idsNuevos(vistas.current, d.ultimas);
      if (recien.length > 0) {
        recien.forEach((id) => vistas.current.add(id));
        setNuevas(new Set(recien));
        // La más vieja primero: las estelas caen en el orden en que entraron.
        setCometas(
          d.ultimas
            .filter((v) => recien.includes(v.id) && v.departamento)
            .reverse()
            .map((v) => ({ id: v.id, codigo: v.departamento as string }))
        );
        window.setTimeout(() => {
          setNuevas(new Set());
          setCometas([]);
        }, 8000);
        if (!conAvisos.current) tocarCaching();
      }
      const nuevoTotal = Number(d.hoy.total);
      const nuevaMeta = d.meta === null ? null : Number(d.meta);
      if (d.meta !== null && cruzoMeta(totalAnterior.current, nuevoTotal, nuevaMeta)) celebrar(d.dia, d.meta);
      totalAnterior.current = nuevoTotal;
      setDatos(d);
    } catch {
      setDesconectado(true);
    }
  }, [celebrar]);

  useEffect(() => {
    const intervalo = window.setInterval(() => {
      setAhora(new Date());
      if (document.visibilityState === "visible") void refrescar();
    }, SEGUNDOS_REFRESCO * 1000);
    const alVolver = () => document.visibilityState === "visible" && void refrescar();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [refrescar]);

  // Modo TV: clase propia (funciona también en iPhone, que no deja poner
  // un bloque en pantalla completa) + pantalla completa real si se puede.
  async function alternarTv() {
    desbloquearSonido();
    if (!modoTv) {
      setModoTv(true);
      try {
        await bloque.current?.requestFullscreen?.();
      } catch {
        // Sin pantalla completa: queda el modo TV de la página.
      }
    } else {
      setModoTv(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    }
  }
  useEffect(() => {
    const alSalir = () => !document.fullscreenElement && setModoTv(false);
    document.addEventListener("fullscreenchange", alSalir);
    return () => document.removeEventListener("fullscreenchange", alSalir);
  }, []);
  useEffect(() => {
    if (!modoTv) return;
    const conEsc = (e: KeyboardEvent) => e.key === "Escape" && setModoTv(false);
    window.addEventListener("keydown", conEsc);
    return () => window.removeEventListener("keydown", conEsc);
  }, [modoTv]);

  // «Probar efecto»: una estela sobre el departamento que más vendió hoy
  // (o Bogotá si todavía no hay) y el «caching», sin tocar ningún dato.
  // También sirve para desbloquear el sonido en el TV antes de la primera venta.
  const pruebas = useRef(0);
  function probarEfecto() {
    desbloquearSonido();
    pruebas.current += 1;
    const codigo = datos.porDepartamento[0]?.codigo ?? "DC";
    setCometas([{ id: `prueba-${pruebas.current}`, codigo }]);
    tocarCaching();
    window.setTimeout(() => setCometas([]), 4000);
  }

  async function guardarMeta() {
    setAvisoMeta(null);
    const r = await guardarMetaVentasDiaAction(textoMeta, datos.moneda);
    if (!r.ok) return setAvisoMeta(r.mensaje);
    setEditandoMeta(false);
    setTextoMeta("");
    await refrescar();
  }

  async function quitarMeta() {
    setAvisoMeta(null);
    const r = await quitarMetaVentasDiaAction(datos.moneda);
    if (!r.ok) return setAvisoMeta(r.mensaje);
    setEditandoMeta(false);
    await refrescar();
  }

  const variacion = variacionPct(datos.hoy.total, datos.ayerMismaHora.total);
  const avance = avanceMeta(total, meta);
  const ticket = datos.hoy.pedidos > 0 ? total / datos.hoy.pedidos : null;
  const horaActual = (ahora.getUTCHours() + 24 - 5) % 24;
  const maxHora = Math.max(1, ...datos.porHora, ...datos.ayerPorHora);

  return (
    <section ref={bloque} className={[styles.bloque, modoTv ? styles.tv : ""].join(" ")} aria-labelledby="titulo-en-vivo">
      <header className={styles.encabezado}>
        <h2 id="titulo-en-vivo" className={styles.titulo}>
          <span className={desconectado ? styles.puntoApagado : styles.punto} aria-hidden="true" />
          En vivo · hoy
        </h2>
        <div className={styles.encabezadoAcciones}>
          {!modoTv && (
            <Boton type="button" variante="fantasma" chico onClick={probarEfecto}>
              ✨ Probar efecto
            </Boton>
          )}
          <Boton type="button" variante="fantasma" chico onClick={alternarTv}>
            {modoTv ? "Salir del modo TV" : "⛶ Modo TV"}
          </Boton>
        </div>
      </header>

      <div className={styles.cuerpo}>
        <div className={styles.cifras}>
          <p className={styles.etiqueta}>Vendido hoy</p>
          <p className={styles.contador} aria-live="polite">
            {plata(totalAnimado, datos.moneda)}
          </p>
          <ul className={styles.datos}>
            <li>
              <strong>{datos.hoy.pedidos}</strong> {datos.hoy.pedidos === 1 ? "pedido" : "pedidos"}
            </li>
            {ticket !== null && (
              <li>
                Ticket <strong>{plata(ticket, datos.moneda)}</strong>
              </li>
            )}
            <li className={variacion === null ? undefined : variacion >= 0 ? styles.sube : styles.baja}>
              {variacion === null ? "Ayer a esta hora: sin ventas" : `${variacion >= 0 ? "▲" : "▼"} ${Math.abs(variacion)} % vs ayer a esta hora`}
            </li>
          </ul>

          <div className={styles.meta}>
            {meta !== null && avance !== null ? (
              <>
                <div className={styles.metaFila}>
                  <span>
                    Meta del día <strong>{plata(meta, datos.moneda)}</strong>
                  </span>
                  <strong>{avance >= 100 ? "¡Cumplida! 🎉" : `${avance} %`}</strong>
                </div>
                <div className={styles.barra} role="progressbar" aria-valuenow={Math.min(avance, 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className={styles.barraRelleno} style={{ width: `${Math.min(avance, 100)}%` }} />
                </div>
              </>
            ) : (
              <p className={styles.metaVacia}>{puedeFijarMeta ? "Pon una meta de ventas del día y Zilonix celebra cuando la cruces." : "Sin meta de ventas del día."}</p>
            )}
            {puedeFijarMeta && !modoTv && (
              <div className={styles.metaAcciones}>
                {editandoMeta ? (
                  <>
                    <input
                      className={styles.metaInput}
                      inputMode="numeric"
                      placeholder="Ej. 5.000.000"
                      value={textoMeta}
                      onChange={(e) => setTextoMeta(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && void guardarMeta()}
                      aria-label="Meta de ventas del día"
                    />
                    <Boton type="button" chico onClick={() => void guardarMeta()}>
                      Guardar
                    </Boton>
                    {meta !== null && (
                      <Boton type="button" variante="fantasma" chico onClick={() => void quitarMeta()}>
                        Quitar meta
                      </Boton>
                    )}
                    <Boton type="button" variante="fantasma" chico onClick={() => setEditandoMeta(false)}>
                      Cancelar
                    </Boton>
                  </>
                ) : (
                  <Boton type="button" variante="fantasma" chico onClick={() => setEditandoMeta(true)}>
                    {meta === null ? "Poner meta del día" : "✎ Cambiar meta"}
                  </Boton>
                )}
              </div>
            )}
            {avisoMeta && <p className={styles.aviso}>{avisoMeta}</p>}
          </div>

          <div className={styles.grafica} aria-label="Ventas por hora: hoy en barras, ayer en gris">
            {datos.porHora.map((valor, hora) => (
              <div key={hora} className={styles.columna} title={`${hora}:00 · hoy ${plata(valor, datos.moneda)} · ayer ${plata(datos.ayerPorHora[hora], datos.moneda)}`}>
                <div className={styles.barraAyer} style={{ height: `${(datos.ayerPorHora[hora] / maxHora) * 100}%` }} />
                <div
                  className={[styles.barraHoy, hora === horaActual ? styles.barraAhora : ""].join(" ")}
                  style={{ height: `${hora > horaActual ? 0 : (valor / maxHora) * 100}%` }}
                />
              </div>
            ))}
          </div>
          <div className={styles.graficaEje}>
            <span>0 h</span>
            <span>12 h</span>
            <span>23 h</span>
          </div>
          {datos.hayOtrasMonedas && <p className={styles.aviso}>También hay ventas en otra moneda; aquí solo se suma {datos.moneda}.</p>}
        </div>

        <div className={styles.lista}>
          <p className={styles.etiqueta}>Últimas ventas</p>
          {datos.ultimas.length === 0 ? (
            <p className={styles.vacio}>Todavía no hay ventas hoy. Apenas entre una, aparece aquí.</p>
          ) : (
            <ul className={styles.ventas}>
              {datos.ultimas.map((v) => (
                <li key={v.id} className={[styles.venta, nuevas.has(v.id) ? styles.ventaNueva : ""].join(" ")}>
                  {v.imagenUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- la app no usa next/image (ver BarraSuperior)
                    <img src={v.imagenUrl} alt="" width={40} height={40} className={styles.foto} loading="lazy" />
                  ) : (
                    <span className={styles.fotoVacia} aria-hidden="true">
                      🛍
                    </span>
                  )}
                  <div className={styles.ventaTexto}>
                    <span className={styles.ventaTitulo}>
                      {v.unidades && v.unidades > 1 ? `${v.unidades}× ` : ""}
                      {v.titulo ?? "Venta"}
                    </span>
                    {/* «hace X min» depende del reloj: el del servidor y el del navegador difieren unos segundos. */}
                    <span className={styles.ventaDetalle} suppressHydrationWarning>
                      {NOMBRE_MARKETPLACE[v.marketplace]} · {v.tienda}
                      {v.departamento && DEPARTAMENTO_POR_CODIGO.get(v.departamento) ? ` · ${DEPARTAMENTO_POR_CODIGO.get(v.departamento)?.nombre}` : ""} · {haceCuanto(v.fecha, ahora)}
                    </span>
                  </div>
                  <strong className={styles.ventaMonto}>{plata(Number(v.total), v.moneda)}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <MapaVentas porDepartamento={datos.porDepartamento} sinUbicar={datos.sinUbicar} cometas={cometas} formatear={(n) => plata(n, datos.moneda)} />

      {celebrando && meta !== null && (
        <div className={styles.celebracion} role="status">
          <span className={styles.celebracionTexto}>¡Meta del día!</span>
          <span className={styles.celebracionMonto}>{plata(meta, datos.moneda)}</span>
        </div>
      )}
    </section>
  );
}
