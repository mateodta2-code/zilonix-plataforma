"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { guardarMetaVentasDiaAction, leerEnVivoAction, quitarMetaVentasDiaAction } from "@/app/panel/en-vivo/actions";
import { Boton } from "@/components/marco/Boton";
import { desbloquearSonido, tocarCaching } from "@/components/notificaciones/sonidoCaching";
import { avanceMeta, cruzoMeta, idsNuevos, SEGUNDOS_REFRESCO, variacionPct } from "@/lib/en-vivo/calculo";
import type { DatosEnVivo } from "@/lib/en-vivo/datos";
import { formatearMonedaIso } from "@/lib/ml/sitios";
import styles from "./EnVivo.module.css";
import { MapaVentas, RankingCategorias, RankingDepartamentos, type Cometa } from "./MapaVentas";
import { Constelacion } from "./Constelacion";

// Inicio «En vivo» (29-nov): contador grande de lo vendido hoy, gráfica
// por hora contra ayer, meta del día con celebración y
// «Modo TV» (pantalla completa para dejarla en un televisor). Se refresca
// sola cada SEGUNDOS_REFRESCO mientras la pestaña está visible. A la
// derecha, el mapa de Colombia por departamento (MapaVentas). Las ventas
// recientes (datos.ultimas) ya no se listan: solo sirven para detectar las
// nuevas en cada refresco y lanzar las estelas del mapa y el «caching».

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

type Vista = "mapa" | "constelacion";
const CLAVE_VISTA = "zx-en-vivo-vista";
const VISTAS: { valor: Vista; etiqueta: string }[] = [
  { valor: "mapa", etiqueta: "Mapa" },
  { valor: "constelacion", etiqueta: "Constelación" },
];

// 2-dic-2026 (pedido del usuario): ver también lo de AYER, el día completo
// comparado contra anteayer. Solo en la vista Mapa; la Constelación es de hoy.
type Dia = "hoy" | "ayer";
const DIAS: { valor: Dia; etiqueta: string }[] = [
  { valor: "hoy", etiqueta: "Hoy" },
  { valor: "ayer", etiqueta: "Ayer" },
];

export function EnVivo({ empresaId, inicial, puedeFijarMeta }: { empresaId: string; inicial: DatosEnVivo; puedeFijarMeta: boolean }) {
  const router = useRouter();
  const cambioEmpresa = useRef(false);
  const [datos, setDatos] = useState(inicial);
  const datosRef = useRef(inicial);
  datosRef.current = datos;
  const [ahora, setAhora] = useState(() => new Date());
  const [cometas, setCometas] = useState<Cometa[]>([]);
  const [celebrando, setCelebrando] = useState(false);
  const [modoTv, setModoTv] = useState(false);
  const [editandoMeta, setEditandoMeta] = useState(false);
  const [textoMeta, setTextoMeta] = useState("");
  const [avisoMeta, setAvisoMeta] = useState<string | null>(null);
  const [desconectado, setDesconectado] = useState(false);
  // 1-dic-2026: vista «Mapa» (ventas por departamento) o «Constelación»
  // (envíos por estado y cuenta de ML). Se recuerda en este navegador.
  const [vista, setVista] = useState<Vista>("mapa");
  const [pruebaConstelacion, setPruebaConstelacion] = useState(0);
  const [dia, setDia] = useState<Dia>("hoy");
  const diaRef = useRef<Dia>("hoy");
  const deAyer = dia === "ayer" && vista === "mapa";
  const vistas = useRef(new Set(inicial.ultimas.map((v) => v.id)));
  const totalAnterior = useRef(Number(inicial.hoy.total));
  const conAvisos = useRef(false);
  const bloque = useRef<HTMLElement>(null);

  const total = Number(datos.hoy.total);
  const meta = datos.meta === null ? null : Number(datos.meta);
  const totalAnimado = useNumeroAnimado(total);

  useEffect(() => {
    void tieneAvisosActivos().then((si) => (conAvisos.current = si));
    try {
      if (localStorage.getItem(CLAVE_VISTA) === "constelacion") setVista("constelacion");
    } catch {
      // Sin localStorage: queda el mapa.
    }
  }, []);

  function elegirDia(nuevo: Dia) {
    if (nuevo === diaRef.current) return;
    diaRef.current = nuevo;
    setDia(nuevo);
    setCometas([]);
    // Al volver a hoy, la meta no «se cruza» por saltar desde el total de ayer.
    totalAnterior.current = Number.POSITIVE_INFINITY;
    void refrescar().then(() => {
      if (diaRef.current === "hoy") totalAnterior.current = Number(datosRef.current.hoy.total);
    });
  }

  function elegirVista(v: Vista) {
    setVista(v);
    try {
      localStorage.setItem(CLAVE_VISTA, v);
    } catch {
      // Navegación privada: la elección dura solo esta visita.
    }
  }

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
      if (cambioEmpresa.current) return;
      const pedido = diaRef.current;
      const r = await leerEnVivoAction(empresaId, pedido);
      // Cambió de Hoy a Ayer (o al revés) mientras llegaba: se descarta.
      if (pedido !== diaRef.current) return;
      if (!r.ok) {
        // La empresa activa ya no es la de esta pantalla: se deja de sondear
        // y se repinta con la empresa real (issue #842).
        if (r.cambioEmpresa) {
          cambioEmpresa.current = true;
          router.refresh();
        }
        return;
      }
      const d = r.datos;
      setDesconectado(false);
      // Ayer: solo se muestran los datos; nada de estelas, sonido ni meta.
      if (pedido === "ayer") return setDatos(d);
      const recien = idsNuevos(vistas.current, d.ultimas);
      if (recien.length > 0) {
        recien.forEach((id) => vistas.current.add(id));
        // La más vieja primero: las estelas caen en el orden en que entraron.
        setCometas(
          d.ultimas
            .filter((v) => recien.includes(v.id) && v.departamento)
            .reverse()
            .map((v) => ({ id: v.id, codigo: v.departamento as string }))
        );
        window.setTimeout(() => setCometas([]), 8000);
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
  }, [celebrar, empresaId, router]);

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
    if (vista === "constelacion") {
      setPruebaConstelacion((n) => n + 1);
      tocarCaching();
      return;
    }
    pruebas.current += 1;
    const codigo = datos.porDepartamento[0]?.codigo ?? "DC";
    setCometas([{ id: `prueba-${pruebas.current}`, codigo }]);
    tocarCaching();
    window.setTimeout(() => setCometas([]), 4000);
  }

  async function guardarMeta() {
    setAvisoMeta(null);
    const r = await guardarMetaVentasDiaAction(empresaId, textoMeta, datos.moneda);
    if (!r.ok && r.cambioEmpresa) {
      cambioEmpresa.current = true;
      router.refresh();
    }
    if (!r.ok) return setAvisoMeta(r.mensaje);
    setEditandoMeta(false);
    setTextoMeta("");
    await refrescar();
  }

  async function quitarMeta() {
    setAvisoMeta(null);
    const r = await quitarMetaVentasDiaAction(empresaId, datos.moneda);
    if (!r.ok && r.cambioEmpresa) {
      cambioEmpresa.current = true;
      router.refresh();
    }
    if (!r.ok) return setAvisoMeta(r.mensaje);
    setEditandoMeta(false);
    await refrescar();
  }

  const variacion = variacionPct(datos.hoy.total, datos.ayerMismaHora.total);
  const avance = avanceMeta(total, meta);
  const ticket = datos.hoy.pedidos > 0 ? total / datos.hoy.pedidos : null;
  // Ayer: el día ya terminó, se ven las 24 horas.
  const horaActual = deAyer ? 23 : (ahora.getUTCHours() + 24 - 5) % 24;
  const maxHora = Math.max(1, ...datos.porHora, ...datos.ayerPorHora);
  const formatear = (n: number) => plata(n, datos.moneda);

  return (
    <section ref={bloque} className={[styles.bloque, modoTv ? styles.tv : ""].join(" ")} aria-labelledby="titulo-en-vivo">
      <header className={styles.encabezado}>
        <h2 id="titulo-en-vivo" className={styles.titulo}>
          <span className={desconectado || deAyer ? styles.puntoApagado : styles.punto} aria-hidden="true" />
          {deAyer ? "Ventas · ayer" : "En vivo · hoy"}
        </h2>
        <div className={styles.encabezadoAcciones}>
          {vista === "mapa" && (
            <div className={styles.vistas} role="group" aria-label="Día">
              {DIAS.map((d) => (
                <button
                  key={d.valor}
                  type="button"
                  className={dia === d.valor ? styles.vistaActiva : styles.vista}
                  aria-pressed={dia === d.valor}
                  onClick={() => elegirDia(d.valor)}
                >
                  {d.etiqueta}
                </button>
              ))}
            </div>
          )}
          <div className={styles.vistas} role="group" aria-label="Vista">
            {VISTAS.map((v) => (
              <button
                key={v.valor}
                type="button"
                className={vista === v.valor ? styles.vistaActiva : styles.vista}
                aria-pressed={vista === v.valor}
                onClick={() => elegirVista(v.valor)}
              >
                {v.etiqueta}
              </button>
            ))}
          </div>
          {!modoTv && !deAyer && (
            <Boton type="button" variante="fantasma" chico onClick={probarEfecto}>
              ✨ Probar efecto
            </Boton>
          )}
          <Boton type="button" variante="fantasma" chico onClick={alternarTv}>
            {modoTv ? "Salir del modo TV" : "⛶ Modo TV"}
          </Boton>
        </div>
      </header>

      {vista === "constelacion" ? (
        <Constelacion empresaId={empresaId} prueba={pruebaConstelacion} />
      ) : (
      <div className={styles.cuerpo}>
        <div className={styles.cifras}>
          <p className={styles.etiqueta} title={`Mercado Libre + Falabella: pagadas ${deAyer ? "ayer" : "hoy"}, sin canceladas ni reembolsadas`}>
            {deAyer ? "Vendido ayer" : "Vendido hoy"}
          </p>
          <p className={styles.contador} aria-live="polite">
            {plata(totalAnimado, datos.moneda)}
          </p>
          <ul className={styles.datos}>
            <li>
              <strong>{datos.hoy.pedidos}</strong> {datos.hoy.pedidos === 1 ? "pedido" : "pedidos"}
            </li>
            <li>
              Mercado Libre <strong>{datos.desglose.ml}</strong> · Falabella <strong>{datos.desglose.falabella}</strong>
            </li>
            {ticket !== null && (
              <li>
                Ticket <strong>{plata(ticket, datos.moneda)}</strong>
              </li>
            )}
            <li className={variacion === null ? undefined : variacion >= 0 ? styles.sube : styles.baja}>
              {deAyer
                ? variacion === null
                  ? "Anteayer: sin ventas"
                  : `${variacion >= 0 ? "▲" : "▼"} ${Math.abs(variacion)} % vs anteayer`
                : variacion === null
                  ? "Ayer a esta hora: sin ventas"
                  : `${variacion >= 0 ? "▲" : "▼"} ${Math.abs(variacion)} % vs ayer a esta hora`}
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
            {puedeFijarMeta && !modoTv && !deAyer && (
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

          <div className={styles.grafica} aria-label={deAyer ? "Ventas por hora: ayer en barras, anteayer en gris" : "Ventas por hora: hoy en barras, ayer en gris"}>
            {datos.porHora.map((valor, hora) => (
              <div
                key={hora}
                className={styles.columna}
                title={`${hora}:00 · ${deAyer ? "ayer" : "hoy"} ${plata(valor, datos.moneda)} · ${deAyer ? "anteayer" : "ayer"} ${plata(datos.ayerPorHora[hora], datos.moneda)}`}
              >
                <div className={styles.barraAyer} style={{ height: `${(datos.ayerPorHora[hora] / maxHora) * 100}%` }} />
                <div
                  className={[styles.barraHoy, hora === horaActual && !deAyer ? styles.barraAhora : ""].join(" ")}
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

          <div className={styles.rankings}>
            <RankingDepartamentos porDepartamento={datos.porDepartamento} sinUbicar={datos.sinUbicar} cometas={cometas} formatear={formatear} deAyer={deAyer} />
            <RankingCategorias porCategoria={datos.porCategoria} sinCategoria={datos.sinCategoria} formatear={formatear} deAyer={deAyer} />
          </div>
        </div>

        <div className={styles.columnaMapa}>
          <MapaVentas porDepartamento={datos.porDepartamento} cometas={cometas} formatear={formatear} />
        </div>
      </div>
      )}


      {celebrando && meta !== null && (
        <div className={styles.celebracion} role="status">
          <span className={styles.celebracionTexto}>¡Meta del día!</span>
          <span className={styles.celebracionMonto}>{plata(meta, datos.moneda)}</span>
        </div>
      )}
    </section>
  );
}
