"use client";

import { TEXTO_VERIFICACION_ML } from "@/lib/optimizacion/competidoresExtension";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Chip } from "@/components/marco/Chip";
import { Boton } from "@/components/marco/Boton";
import { BarraCarga } from "@/components/marco/BarraCarga";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { InsigniaExtension } from "@/components/marco/InsigniaExtension";
import { TarjetaKpi } from "@/components/marco/TarjetaKpi";
import {
  actualizarSesion,
  aplicarVendidosConfirmados,
  calcularKpisMercado,
  calcularResumenBloque,
  calcularResumenLocalBloque,
  cargarSesiones,
  clasificarSenalVentas,
  estimarAproximadosListado,
  facturacionEstimadaListado,
  generarEstrategiaListado,
  generarVeredictoListado,
  guardarSesiones,
  linkHttpSeguro,
  mejorOpcionParaImportar,
  obtenerBloquesDeSesion,
  ordenarProductos,
  type Bloque,
  type CriterioOrden,
  type ProductoListado,
  type SesionBusqueda,
} from "@/lib/ml/listadoCliente";
import { ETIQUETA_APROXIMADO } from "@/lib/seguimiento/aproximados";
import { completarQueriesAnalizar, TOPE_QUERIES_ANALIZAR } from "@/lib/ml/variantesBusqueda";
import { ComparacionFoto } from "./ComparacionFoto";
import { consumirClicAnalizarReciente, marcarClicAnalizar, type PlataformaAnalizar } from "./analizarClic";
import { generarQueriesAnalizarAction, generarQueriesPlataformaAction } from "./actions";
import { INTERRUPTORES_EXTENSION } from "@/lib/extension/configuracion";
import styles from "./page.module.css";

// Issue #227 — "quitar API de Investigación": Demanda/Mercado/Estrategia
// ya no dependen de buscarInvestigacionProducto (la API de catálogo,
// borrada — el smoke de Sharel con "calzado" mostró ~6 publicaciones
// casi todas "Sin dato" contra ~24-40 reales de Selltrix/Zilonix OS).
// Las 3 pestañas se calculan ACÁ, del lado del cliente, a partir de
// bloques de listados reales escaneados por la extensión (issue
// #221/#225) — nunca más un solo "resultado" que venía del servidor.
// Client Component a propósito: depende de window/postMessage/
// localStorage, que no existen en el servidor.
//
// /panel/investigacion/seguimiento NO usa nada de esto — sigue 100%
// con la API de Mercado Libre, sin tocar (issue #227, explícito).
const MAX_CANDIDATOS_COMPLETAR = 5;
const TOPE_ITEMS_RESENAS = 8;
// Issue #231 — el botón secundario "Analizar también en: Mercado
// Libre" (ver abajo) no tiene su propio selector de país — usa
// Colombia siempre, documentado acá. Para otro país hay que usar el
// selector del formulario de Analizar (arriba de la página) y volver
// a analizar con ese país — eso ya agrega su propio bloque al stack,
// sin pisar ninguno existente.
const PAIS_ML_SECUNDARIO = "CO";

function money(n: number): string {
  return `$${Math.round(n).toLocaleString("es-CO")}`;
}

function numero(n: number): string {
  return Math.round(n).toLocaleString("es-CO");
}

// Issue #227 — bug real de Zilonix OS que esto evita: su panel tenía
// un timeout fijo de 90s sin importar cuántos términos hubiera — con
// 5 términos a 23s cada uno eran 115s reales en el peor caso. Acá el
// margen siempre depende de cuántas queries se escanean de verdad.
const AVISO_EXTENSION_SIN_RESPUESTA = "La extensión no respondió. Recarga la pestaña de Mercado Libre o esta página y vuelve a intentar.";
const AVISO_ESCANEO_TARDO = "El escaneo tardó demasiado y se detuvo. Vuelve a intentar en un momento.";
const AVISO_SIN_PUBLICACIONES = "El escaneo terminó, pero no trajo publicaciones. Prueba con otro término.";
// Sin ningún mensaje de la extensión tras este tiempo, se avisa (sin esperar el límite largo del escaneo).
const ESPERA_RESPUESTA_EXTENSION_MS = 8_000;
// Si el content script llega tarde, se reintenta este tiempo antes de rendirse.
const ESPERA_ATRIBUTO_EXTENSION_MS = 3_000;

function calcularTimeoutEscaneoMs(nTerminos: number): number {
  return nTerminos * 25_000 + 10_000;
}

const PLATAFORMAS_MULTIPLATAFORMA: { clave: "amazon" | "temu" | "aliexpress" | "shein" | "alibaba" | "falabella"; nombre: string }[] = [
  { clave: "amazon", nombre: "Amazon" },
  { clave: "temu", nombre: "Temu" },
  { clave: "aliexpress", nombre: "AliExpress" },
  { clave: "shein", nombre: "Shein" },
  // Alibaba está en pausa: sin botón hasta encender el interruptor.
  { clave: "alibaba", nombre: "Alibaba" },
  { clave: "falabella", nombre: "Falabella" },
].filter((p) => p.clave !== "alibaba" || INTERRUPTORES_EXTENSION.alibaba) as { clave: "amazon" | "temu" | "aliexpress" | "shein" | "alibaba" | "falabella"; nombre: string }[];

const CRITERIOS_ORDEN: { clave: CriterioOrden; etiqueta: string }[] = [
  { clave: "facturacion", etiqueta: "Facturación est." },
  { clave: "vendidos", etiqueta: "Más vendidos" },
  { clave: "calificacion", etiqueta: "Más calificación" },
  { clave: "full", etiqueta: "Full" },
  { clave: "precioAsc", etiqueta: "Más económico" },
  { clave: "precioDesc", etiqueta: "Más caro" },
];

type ProductoWire = {
  titulo: string;
  precio: number;
  vendidos: number | null;
  foto?: string | null;
  calificacion?: number | null;
  esFull?: boolean | null;
  esPrime?: boolean | null;
  esEnvioGratis?: boolean | null;
  vendedor?: string | null;
  itemId?: string | null;
  // Issue #251 (fix "aproximados siempre visibles") — id de catálogo
  // (/p/MCO…), ver el comentario de ProductoListado.productId en
  // listadoCliente.ts.
  productId?: string | null;
  link: string | null;
};

function esProductoWireValido(valor: unknown): valor is ProductoWire {
  if (!valor || typeof valor !== "object") return false;
  const p = valor as Record<string, unknown>;
  return typeof p.titulo === "string" && typeof p.precio === "number" && Number.isFinite(p.precio);
}

function construirProductoListado(plataforma: string, p: ProductoWire): ProductoListado {
  return {
    plataforma,
    itemId: typeof p.itemId === "string" && p.itemId ? p.itemId : null,
    productId: typeof p.productId === "string" && p.productId ? p.productId : null,
    titulo: p.titulo,
    precio: p.precio,
    foto: linkHttpSeguro(p.foto ?? null),
    senalVentas: clasificarSenalVentas(plataforma, typeof p.vendidos === "number" && Number.isFinite(p.vendidos) ? p.vendidos : null),
    esFull: typeof p.esFull === "boolean" ? p.esFull : null,
    esPrime: typeof p.esPrime === "boolean" ? p.esPrime : null,
    esEnvioGratis: typeof p.esEnvioGratis === "boolean" ? p.esEnvioGratis : null,
    calificacion: typeof p.calificacion === "number" && Number.isFinite(p.calificacion) ? p.calificacion : null,
    vendedor: typeof p.vendedor === "string" && p.vendedor ? p.vendedor : null,
    link: linkHttpSeguro(p.link),
  };
}

type MensajeListadoExtension = { plataforma: string; productos: ProductoWire[]; origen?: string };

function esMensajeListadoValido(valor: unknown): valor is MensajeListadoExtension {
  if (!valor || typeof valor !== "object") return false;
  const m = valor as Record<string, unknown>;
  if (typeof m.plataforma !== "string" || !Array.isArray(m.productos)) return false;
  return m.productos.every(esProductoWireValido);
}

type MensajeVendidosExtension = { itemId: string; sold_quantity: number; date_created?: string | null; esFull?: boolean; etiquetaMasN?: boolean };

function esMensajeVendidosValido(valor: unknown): valor is MensajeVendidosExtension {
  if (!valor || typeof valor !== "object") return false;
  const m = valor as Record<string, unknown>;
  return typeof m.itemId === "string" && typeof m.sold_quantity === "number" && Number.isFinite(m.sold_quantity);
}

type ResenaProducto = {
  resenasTotales: number | null;
  promedio: number | null;
  positivas: number;
  negativas: number;
  resenasVisibles: number;
  recientes30: number;
  recientes90: number;
};

function esResenaValida(valor: unknown): valor is ResenaProducto {
  if (!valor || typeof valor !== "object") return false;
  const r = valor as Record<string, unknown>;
  return (
    (r.resenasTotales === null || typeof r.resenasTotales === "number") &&
    (r.promedio === null || typeof r.promedio === "number") &&
    typeof r.positivas === "number" &&
    typeof r.negativas === "number" &&
    typeof r.resenasVisibles === "number"
  );
}

function esMensajeResenasValido(valor: unknown): valor is { resenasPorItemId: Record<string, ResenaProducto> } {
  if (!valor || typeof valor !== "object") return false;
  const m = valor as Record<string, unknown>;
  if (!m.resenasPorItemId || typeof m.resenasPorItemId !== "object") return false;
  return Object.values(m.resenasPorItemId).every(esResenaValida);
}

function idBloque(): string {
  return `b${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function PanelInvestigacion({ termino, tab }: { termino: string; tab: "demanda" | "mercado" | "estrategia" }) {
  // Issue #262, punto 2 — "ahora" para antiguedadDias (vendidos
  // estimados/ventas-mes/facturación-mes aprox., y el volumen que usa
  // mejorOpcionParaImportar) — fijo durante todo este montaje del
  // componente (useMemo con deps vacías), nunca un `new Date()` distinto
  // en cada fila ni en cada re-render, para que todas las filas de la
  // misma pantalla midan la antigüedad contra el mismo instante.
  const ahora = useMemo(() => new Date(), []);
  const [conExtension, setConExtension] = useState<boolean | null>(null);
  const [bloques, setBloques] = useState<Bloque[]>([]);
  const [sesiones, setSesiones] = useState<SesionBusqueda[]>([]);
  const [cargado, setCargado] = useState(false);

  const [escaneoEnCurso, setEscaneoEnCurso] = useState(false);
  // Para mostrar «completa» ~4 s cuando termina un escaneo (ML o secundaria).
  const [escaneoTermino, setEscaneoTermino] = useState(false);
  const [queriesUsadas, setQueriesUsadas] = useState<string[]>([]);
  // Issue #884 — nota discreta cuando la IA no estuvo disponible.
  const [notaIaMl, setNotaIaMl] = useState<string | null>(null);
  const [sinIaConectada, setSinIaConectada] = useState(false);
  const [notasIa, setNotasIa] = useState<Record<string, string | null>>({});
  const [escaneoPlataformaEnCurso, setEscaneoPlataformaEnCurso] = useState<string | null>(null);
  const [captchaPlataforma, setCaptchaPlataforma] = useState<string | null>(null);
  const [avisoBloqueado, setAvisoBloqueado] = useState(false);
  const [pendiente, setPendiente] = useState<{ plataforma: string; productos: ProductoListado[] } | null>(null);
  const [resenas, setResenas] = useState<Record<string, ResenaProducto>>({});
  const [resenasEnCurso, setResenasEnCurso] = useState(false);
  const [fotoAmpliada, setFotoAmpliada] = useState<string | null>(null);
  const [yaAbrioCompletar, setYaAbrioCompletar] = useState<Record<string, boolean>>({});
  // Issue #231 — "ordenar/filtrar por cada bloque, no un sort único
  // global": antes había un solo `criterioOrden` que ordenaba TODOS
  // los bloques igual — ahora cada bloque guarda el suyo, por id.
  const [ordenPorBloque, setOrdenPorBloque] = useState<Record<string, CriterioOrden>>({});
  // "Cada bloque colapsable" — por default expandido (sin entrada acá
  // = expandido); colapsado solo después de un clic real.
  const [colapsados, setColapsados] = useState<Record<string, boolean>>({});
  // "Thumbnails reales + preview al hover, sigue fallando" — causa
  // real confirmada: el preview viejo (CSS puro, position:absolute)
  // quedaba recortado por `overflow-x: auto` del contenedor de
  // <Tabla> (components/marco/Tabla.module.css) — un position:absolute
  // nunca escapa el overflow de su ancestro, un position:fixed sí.
  // Se mueve a un único preview "flotante" controlado por JS,
  // posicionado con coordenadas reales del mouse/la miniatura.
  const [previewFoto, setPreviewFoto] = useState<{ src: string; x: number; y: number } | null>(null);
  // Si una URL de foto realmente no carga (404, bloqueo de hotlink,
  // etc.) se muestra "—" en vez de un ícono de imagen rota — mismo
  // criterio de honestidad que el resto del panel: sin dato real,
  // nunca algo roto a medias.
  const [fotosFallidas, setFotosFallidas] = useState<Set<string>>(new Set());

  // Refs (nunca disparan un render por sí solas): los timeouts de
  // seguridad de cada tipo de escaneo, y las queries que de verdad se
  // usaron en ESE escaneo (para etiquetar el bloque cuando el
  // resultado llegue — el mensaje de background.js no las repite).
  const limiteMlRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Aviso visible cuando la extensión no responde o no arranca el escaneo
  // (nunca una pantalla vacía sin explicación). Los refs "recibido" dicen
  // si llegó algún mensaje de la extensión antes de vencer el límite.
  // Un aviso por origen ("extension", "ml" o la clave de la plataforma): el de
  // una plataforma nunca pisa ni borra el de otra.
  const [avisos, setAvisos] = useState<Record<string, string>>({});
  const respondioRef = useRef<Record<string, boolean>>({});
  const [verificacionMl, setVerificacionMl] = useState(false);
  function ponerAviso(origen: string, texto: string | null) {
    setAvisos((actuales) => {
      if (texto === null) {
        if (!(origen in actuales)) return actuales;
        const { [origen]: _quitado, ...resto } = actuales;
        return resto;
      }
      return { ...actuales, [origen]: texto };
    });
  }
  const limitePlataformaRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avisoRapidoMlRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avisoRapidoPlataformaRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queriesUsadasPlataformaRef = useRef<string[]>([]);
  // Refs #227 — a qué término pertenece el escaneo en curso de CADA
  // tipo (ML / multiplataforma), fijado cuando arranca (ver
  // escanearMercadoLibre/analizarEnPlataforma). Con FormularioAnalizar
  // ya sin recargar la página completa (ver su propio comentario), la
  // persona puede arrancar la búsqueda B mientras el escaneo de A
  // sigue en curso — si el resultado de A llega DESPUÉS de ese cambio,
  // no es de la búsqueda que se ve ahora: usar el `termino` vivo lo
  // mezclaría con los bloques de B. agregarBloque usa este valor para
  // guardarlo bajo la sesión de A, nunca en pantalla por error.
  const terminoEscaneoMlRef = useRef<string | null>(null);
  const terminoEscaneoPlataformaRef = useRef<string | null>(null);
  // Issue #227 (fix cache) — "último valor real, sin re-disparar el
  // efecto por cada cambio": refs en vez de deps, para que el efecto
  // de abajo (el que cambia de término) pueda leer el bloques/sesiones
  // de ESTE MISMO instante sin tenerlos en su array de deps (si los
  // tuviera, correría también cuando bloques cambia DENTRO del mismo
  // término, que ya tiene su propio efecto de guardado más abajo).
  const terminoCargadoRef = useRef<string | null>(null);
  const bloquesRef = useRef<Bloque[]>([]);
  const sesionesRef = useRef<SesionBusqueda[]>([]);
  useEffect(() => {
    bloquesRef.current = bloques;
  }, [bloques]);
  useEffect(() => {
    sesionesRef.current = sesiones;
  }, [sesiones]);

  // Issue #227 (fix cache real, reportado en staging) — bug de
  // carrera confirmado: con dos efectos separados (cargar por
  // [termino], guardar por [termino, bloques]), al cambiar de término
  // los dos corrían en la MISMA pasada — el de guardar leía los
  // bloques del término VIEJO (los `setState` del de cargar no son
  // sincrónicos en la misma pasada) pero ya con la clave del término
  // NUEVO, escribiendo ahí los bloques viejos; recién en la pasada
  // siguiente (con bloques=[] del término nuevo) se "corregía" solo —
  // una carrera real, no cosmética, si la persona cambiaba de término
  // dos veces rápido.
  //
  // Ahora es UN SOLO efecto: primero guarda lo del término VIEJO (si
  // había uno cargado) bajo SU propia clave, recién DESPUÉS lee/arma
  // el del término NUEVO — nunca al revés. `termino` es la única
  // dependencia a propósito (bloquesRef/sesionesRef dan el valor real
  // sin que un cambio de bloques dentro del MISMO término dispare esto).
  useEffect(() => {
    let todas: SesionBusqueda[];
    if (terminoCargadoRef.current === null) {
      todas = cargarSesiones();
    } else {
      todas = actualizarSesion(sesionesRef.current, terminoCargadoRef.current, bloquesRef.current);
      guardarSesiones(todas);
    }
    setSesiones(todas);
    setBloques(obtenerBloquesDeSesion(todas, termino));
    terminoCargadoRef.current = termino;
    setCargado(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a propósito solo [termino], ver el comentario de arriba
  }, [termino]);

  // Guardado dentro del MISMO término (ej. un bloque nuevo que llega
  // de un escaneo, o "Eliminar" un bloque) — nunca compite con el
  // efecto de arriba: ese ya deja `terminoCargadoRef.current` en el
  // término correcto ANTES de que `bloques` cambie a los del término
  // nuevo, así que este efecto (sin `termino` en sus deps) siempre
  // guarda bajo la clave que de verdad le corresponde a `bloques`.
  useEffect(() => {
    if (!cargado) return;
    const terminoDeEstosBloques = terminoCargadoRef.current ?? termino;
    const todas = actualizarSesion(sesionesRef.current, terminoDeEstosBloques, bloques);
    guardarSesiones(todas);
    setSesiones(todas);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a propósito sin `termino`, ver el comentario de arriba
  }, [bloques, cargado]);

  // Issue #227 (fix cache) — búsquedas anteriores (otro término, con
  // al menos un bloque todavía vigente) para la lista de "volver a
  // ellas" — nunca la del término actual (esa ya se muestra abajo).
  const busquedasAnteriores = useMemo(() => {
    const claveActual = termino.trim().toLowerCase();
    const masReciente = (s: SesionBusqueda) => Math.max(0, ...s.bloques.map((b) => b.creadoTs));
    return sesiones
      .filter((s) => s.termino.trim().toLowerCase() !== claveActual)
      .sort((a, b) => masReciente(b) - masReciente(a));
  }, [sesiones, termino]);

  useEffect(() => {
    setConExtension(document.documentElement.hasAttribute("data-zilonix-extension"));
  }, []);

  // Issue #221/#227 — un clic real y reciente en "Analizar" (con el
  // país elegido) dispara el escaneo de Mercado Libre.
  //
  // Issue #231 — la lógica de escanear Mercado Libre se sacó a
  // `escanearMercadoLibre` (abajo), reutilizable: el botón secundario
  // "Analizar también en: Mercado Libre" (issue #231, punto D — antes
  // esa fila nunca incluía ML) la llama igual que este efecto.
  useEffect(() => {
    // Con `false` no se consume la marca: ver el reintento de abajo.
    if (conExtension !== true) return;
    const marca = consumirClicAnalizarReciente();
    if (!marca) return;
    if (marca.plataforma === "ml") {
      void escanearMercadoLibre(marca.pais, marca.consultasFoto);
    } else {
      void analizarEnPlataforma(marca.plataforma);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- escanearMercadoLibre/analizarEnPlataforma son estables (misma identidad por render)
  }, [conExtension, termino]);

  // Si la extensión todavía no marcó la página (content script tardío), se
  // reintenta unos segundos; si aparece, el efecto de arriba sigue su curso
  // con la marca intacta. Si no aparece y había un clic real reciente, se
  // avisa y la marca se vuelve a guardar para no perder ese clic.
  useEffect(() => {
    if (conExtension !== false) return;
    const inicio = Date.now();
    // Issue #881 — además de releer el atributo, se pide un ping al marcador.
    const pedirPing = () => window.postMessage({ fuente: "zilonix-panel", tipo: "ping-extension" }, window.location.origin);
    pedirPing();
    const id = setInterval(() => {
      pedirPing();
      if (document.documentElement.hasAttribute("data-zilonix-extension")) {
        clearInterval(id);
        setConExtension(true);
        return;
      }
      if (Date.now() - inicio < ESPERA_ATRIBUTO_EXTENSION_MS) return;
      clearInterval(id);
      const marca = consumirClicAnalizarReciente();
      if (!marca) return;
      marcarClicAnalizar(marca.pais, marca.plataforma, marca.consultasFoto);
      ponerAviso("extension", AVISO_EXTENSION_SIN_RESPUESTA);
    }, 250);
    return () => clearInterval(id);
  }, [conExtension]);

  // Issue #231 — extraído del efecto de arriba para poder llamarlo
  // también desde el botón secundario (ver PLATAFORMAS_SECUNDARIAS,
  // más abajo). `limiteMlRef` reemplaza al `cancelado`/`limite` locales
  // de la versión anterior (que solo vivían dentro del efecto) — mismo
  // criterio que ya usa `limitePlataformaRef` para el escaneo
  // multiplataforma.
  async function escanearMercadoLibre(pais: string, consultasFoto?: string[]) {
    if (limiteMlRef.current) clearTimeout(limiteMlRef.current);
    let queries: string[];
    let iaOk = true;
    if (consultasFoto?.length) {
      // «Buscar por foto»: las consultas ya vienen de la IA de la empresa
      // (editadas por la persona) — se mezclan con el término y el respaldo
      // de reglas, tope TOPE_QUERIES_ANALIZAR, y NO se llama a la IA de la
      // plataforma (generarQueriesAnalizarAction), que Zilonix pagaría.
      queries = completarQueriesAnalizar(termino, consultasFoto);
    } else {
      try {
        const r = await generarQueriesAnalizarAction(termino);
        queries = r.queries;
        iaOk = r.iaDisponible;
        setSinIaConectada(r.sinIaConectada);
      } catch {
        queries = completarQueriesAnalizar(termino, []);
        iaOk = false;
      }
    }
    setNotaIaMl(iaOk ? null : `Las variantes con IA no estaban disponibles; se usaron ${queries.length} búsquedas de respaldo.`);
    if (!queries.length) return;
    terminoEscaneoMlRef.current = termino;
    respondioRef.current.ml = false;
    setVerificacionMl(false);
    ponerAviso("ml", null);
    ponerAviso("extension", null);
    setQueriesUsadas(queries);
    window.postMessage({ fuente: "zilonix-panel", tipo: "iniciar-escaneo", payload: { terminos: queries, pais } }, window.location.origin);
    setEscaneoEnCurso(true);
    if (avisoRapidoMlRef.current) clearTimeout(avisoRapidoMlRef.current);
    avisoRapidoMlRef.current = setTimeout(() => {
      if (!respondioRef.current.ml) ponerAviso("ml", AVISO_EXTENSION_SIN_RESPUESTA);
    }, ESPERA_RESPUESTA_EXTENSION_MS);
    limiteMlRef.current = setTimeout(() => {
      setEscaneoEnCurso(false);
      // Bug #884: antes el aviso salía cuando SÍ había respondido (el temporizador
      // quedaba vivo tras un escaneo exitoso). Ahora `respondioRef` = «ya hubo
      // resultado, verificación o captcha»: solo si NO pasó nada de eso se avisa
      // (reemplaza al «no respondió», nunca dos avisos a la vez).
      if (!respondioRef.current.ml) ponerAviso("ml", AVISO_ESCANEO_TARDO);
    }, calcularTimeoutEscaneoMs(queries.length));
  }

  // Issue #884 — un resultado, verificación o captcha cancela los temporizadores.
  function limpiarTemporizadoresMl() {
    if (limiteMlRef.current) clearTimeout(limiteMlRef.current);
    if (avisoRapidoMlRef.current) clearTimeout(avisoRapidoMlRef.current);
    limiteMlRef.current = null;
    avisoRapidoMlRef.current = null;
  }
  function limpiarTemporizadoresPlataforma() {
    if (limitePlataformaRef.current) clearTimeout(limitePlataformaRef.current);
    if (avisoRapidoPlataformaRef.current) clearTimeout(avisoRapidoPlataformaRef.current);
    limitePlataformaRef.current = null;
    avisoRapidoPlataformaRef.current = null;
  }
  useEffect(
    () => () => {
      limpiarTemporizadoresMl();
      limpiarTemporizadoresPlataforma();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al desmontar
    []
  );

  // Refs #227 — `terminoBloque` (default: el término vivo, para el
  // caso normal de "Enviar a Zilonix" manual y cualquier otro llamado
  // síncrono) puede venir de un escaneo que arrancó con OTRO término
  // (ver los refs de arriba). Comparado contra `terminoCargadoRef`
  // (nunca contra el `termino` cerrado en este closure — el listener
  // de mensajes solo se vuelve a crear cuando cambia `queriesUsadas`,
  // no `termino`, así que su copia de `termino` puede quedar vieja
  // varios renders — `terminoCargadoRef` en cambio se actualiza en
  // CADA cambio real de término, lo ponga el efecto que lo ponga).
  // Si coincide con el que se está viendo AHORA, entra al stack
  // visible de siempre; si no, se guarda directo en la sesión de ESE
  // término — nunca en `bloques` (lo que se ve en pantalla es solo
  // del término actual) y nunca pisa otras sesiones (actualizarSesion
  // ya es por clave propia, ver listadoCliente.ts).
  function agregarBloque(plataforma: string, queriesUsadasBloque: string[], productos: ProductoListado[], terminoBloque: string = termino) {
    if (!productos.length) return;
    const terminoActual = terminoCargadoRef.current ?? termino;
    const nuevoBloque: Bloque = { id: idBloque(), plataforma, termino: terminoBloque, queriesUsadas: queriesUsadasBloque, creadoTs: Date.now(), productos };
    if (terminoBloque === terminoActual) {
      setBloques((actuales) => [...actuales, nuevoBloque]);
      return;
    }
    const todas = actualizarSesion(sesionesRef.current, terminoBloque, [...obtenerBloquesDeSesion(sesionesRef.current, terminoBloque), nuevoBloque]);
    guardarSesiones(todas);
    setSesiones(todas);
  }

  useEffect(() => {
    function alRecibirMensaje(evento: MessageEvent) {
      if (evento.origin !== window.location.origin || evento.source !== window) return;
      const datos = evento.data as { fuente?: string; tipo?: string; payload?: unknown } | null;
      if (!datos || datos.fuente !== "zilonix-extension") return;

      if (datos.tipo === "vendidos-completados") {
        if (!esMensajeVendidosValido(datos.payload)) return;
        const payload = datos.payload;
        setBloques((actuales) =>
          actuales.map((b) => ({
            ...b,
            productos: aplicarVendidosConfirmados(b.productos, {
              itemId: payload.itemId,
              sold_quantity: payload.sold_quantity,
              date_created: payload.date_created ?? null,
              esFull: payload.esFull === true,
              etiquetaMasN: payload.etiquetaMasN === true,
            }),
          }))
        );
        return;
      }

      if (datos.tipo === "listado-importado") {
        if (!esMensajeListadoValido(datos.payload)) return;
        const payload = datos.payload;
        const productos = payload.productos.map((p) => construirProductoListado(payload.plataforma, p));
        if (payload.origen === "escaneo-analizar") {
          respondioRef.current.ml = true;
          limpiarTemporizadoresMl();
          setEscaneoEnCurso(false);
          // 0 productos: el aviso correcto es «no trajo publicaciones», nunca «tardó demasiado».
          ponerAviso("ml", productos.length ? null : AVISO_SIN_PUBLICACIONES);
        }
        if (!productos.length) return;
        if (payload.origen === "escaneo-analizar") {
          // Issue #221/#227 — la persona ya autorizó esto con el clic
          // de Analizar: se agrega el bloque directo, sin confirmar.
          setEscaneoEnCurso(false);
          agregarBloque(payload.plataforma, queriesUsadas, productos, terminoEscaneoMlRef.current ?? termino);
          return;
        }
        // "Enviar a Zilonix" manual — sí pide confirmación, nunca se
        // agrega solo con recibir el mensaje.
        setPendiente({ plataforma: payload.plataforma, productos });
        return;
      }

      // Issue #881 — Mercado Libre mandó la pestaña del escaneo a
      // verificación/login: aviso exacto + botón que la enfoca. No se
      // reintenta en silencio.
      if (datos.tipo === "escaneo-verificacion") {
        respondioRef.current.ml = true;
        limpiarTemporizadoresMl();
        setEscaneoEnCurso(false);
        setVerificacionMl(true);
        ponerAviso("ml", TEXTO_VERIFICACION_ML);
        return;
      }

      if (datos.tipo === "escaneo-plataforma-captcha") {
        const payload = datos.payload as { plataforma?: string } | null;
        if (payload?.plataforma) {
          setCaptchaPlataforma(payload.plataforma);
          const clave = payload.plataforma;
          respondioRef.current[clave] = true;
          ponerAviso(clave, null);
          // Captcha: la persona tiene 120 s para resolverlo — se extiende el
          // límite en vez de avisar; si vence, el chip de captcha ya explica.
          limpiarTemporizadoresPlataforma();
          limitePlataformaRef.current = setTimeout(() => {
            setEscaneoPlataformaEnCurso((actual) => (actual === clave ? null : actual));
          }, 120_000 + 10_000);
        }
        return;
      }

      if (datos.tipo === "escaneo-plataforma-importado") {
        limpiarTemporizadoresPlataforma();
        setEscaneoPlataformaEnCurso(null);
        setCaptchaPlataforma(null);
        if (!esMensajeListadoValido(datos.payload)) return;
        const payload = datos.payload;
        respondioRef.current[payload.plataforma] = true;
        ponerAviso(payload.plataforma, payload.productos.length ? null : AVISO_SIN_PUBLICACIONES);
        const config = PLATAFORMAS_MULTIPLATAFORMA.find((p) => p.clave === payload.plataforma);
        const nombrePlataforma = config?.nombre ?? payload.plataforma;
        const productos = payload.productos.map((p) => construirProductoListado(nombrePlataforma, p));
        agregarBloque(nombrePlataforma, queriesUsadasPlataformaRef.current, productos, terminoEscaneoPlataformaRef.current ?? termino);
        return;
      }

      if (datos.tipo === "resenas-leidas") {
        setResenasEnCurso(false);
        if (!esMensajeResenasValido(datos.payload)) return;
        const payload = datos.payload;
        setResenas((actual) => ({ ...actual, ...payload.resenasPorItemId }));
      }
    }

    window.addEventListener("message", alRecibirMensaje);
    return () => window.removeEventListener("message", alRecibirMensaje);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queriesUsadas]);

  // Issue #213, adaptado — "Enviar a Zilonix" manual: la persona elige
  // agregar el bloque (stack) o descartarlo.
  function confirmarPendiente() {
    if (!pendiente) return;
    agregarBloque(pendiente.plataforma, [], pendiente.productos);
    setPendiente(null);
  }
  function descartarPendiente() {
    setPendiente(null);
  }

  // Issue #227 (parte B, adaptado) — un clic por plataforma autoriza
  // el escaneo (hasta 5 queries de IA) en Amazon/Temu/AliExpress/Shein/Alibaba.
  async function analizarEnPlataforma(clave: "amazon" | "temu" | "aliexpress" | "shein" | "alibaba" | "falabella") {
    if (limitePlataformaRef.current) clearTimeout(limitePlataformaRef.current);
    setEscaneoPlataformaEnCurso(clave);
    setCaptchaPlataforma(null);
    respondioRef.current[clave] = false;
    ponerAviso(clave, null);
    ponerAviso("extension", null);
    let queries: string[];
    try {
      const r = await generarQueriesPlataformaAction(termino, clave);
      queries = r.queries;
      if (r.sinIaConectada) setSinIaConectada(true);
      setNotasIa((n) => ({ ...n, [clave]: r.iaDisponible ? null : `Las variantes con IA no estaban disponibles; se usaron ${queries.length} búsquedas de respaldo.` }));
    } catch {
      queries = [termino];
    }
    if (!queries.length) {
      setEscaneoPlataformaEnCurso(null);
      return;
    }
    queriesUsadasPlataformaRef.current = queries;
    terminoEscaneoPlataformaRef.current = termino;
    window.postMessage({ fuente: "zilonix-panel", tipo: "iniciar-escaneo-plataforma", payload: { plataforma: clave, terminos: queries } }, window.location.origin);
    if (avisoRapidoPlataformaRef.current) clearTimeout(avisoRapidoPlataformaRef.current);
    avisoRapidoPlataformaRef.current = setTimeout(() => {
      if (!respondioRef.current[clave]) ponerAviso(clave, AVISO_EXTENSION_SIN_RESPUESTA);
    }, ESPERA_RESPUESTA_EXTENSION_MS);
    limitePlataformaRef.current = setTimeout(() => {
      setEscaneoPlataformaEnCurso((actual) => (actual === clave ? null : actual));
      if (!respondioRef.current[clave]) ponerAviso(clave, AVISO_ESCANEO_TARDO);
    }, calcularTimeoutEscaneoMs(queries.length) + 120_000);
  }

  // Issue #231, punto D — "Analizar también en…" tiene que listar
  // TODAS las plataformas sin bloque para este término, Mercado Libre
  // incluido (antes quedaba afuera siempre). `bloques` ya está
  // filtrado al término actual (se recarga por término — ver el
  // efecto de `cargarBloques` arriba), así que alcanza con mirar
  // `plataforma` de lo que ya existe.
  const yaTieneBloqueMl = useMemo(() => bloques.some((b) => b.plataforma.startsWith("Mercado Libre")), [bloques]);
  const algoEnCurso = escaneoEnCurso || escaneoPlataformaEnCurso != null;
  const plataformasPendientes = useMemo(() => {
    const lista: { tipo: PlataformaAnalizar; nombre: string }[] = [];
    if (!yaTieneBloqueMl) lista.push({ tipo: "ml", nombre: "Mercado Libre" });
    for (const p of PLATAFORMAS_MULTIPLATAFORMA) {
      if (!bloques.some((b) => b.plataforma === p.nombre)) lista.push({ tipo: p.clave, nombre: p.nombre });
    }
    return lista;
  }, [bloques, yaTieneBloqueMl]);

  const escaneoActivo = algoEnCurso;
  const nombrePlataformaEnCurso = plataformasPendientes.find((x) => x.tipo === escaneoPlataformaEnCurso)?.nombre ?? escaneoPlataformaEnCurso ?? "";
  // Al pasar de «en curso» a terminado, la barra muestra «completa» (se oculta sola en ~4 s).
  const estabaActivo = useRef(false);
  useEffect(() => {
    if (estabaActivo.current && !escaneoActivo) setEscaneoTermino(true);
    if (escaneoActivo) setEscaneoTermino(false);
    estabaActivo.current = escaneoActivo;
  }, [escaneoActivo]);

  function analizarSecundaria(tipo: PlataformaAnalizar) {
    if (tipo === "ml") {
      void escanearMercadoLibre(PAIS_ML_SECUNDARIO);
    } else {
      void analizarEnPlataforma(tipo);
    }
  }

  // Issue #227 (parte Top 8 reseñas) — Top 8 de TODOS los bloques de
  // Mercado Libre juntos (el único lugar donde hay itemId real),
  // ordenados por la señal de ventas.
  const productosMl = useMemo(() => bloques.filter((b) => b.plataforma.startsWith("Mercado Libre")).flatMap((b) => b.productos), [bloques]);
  const top8ParaResenas = useMemo(
    () => ordenarProductos(productosMl.filter((p) => p.itemId && p.link), "vendidos").slice(0, TOPE_ITEMS_RESENAS),
    [productosMl]
  );

  function verResenas() {
    const items = top8ParaResenas.map((p) => ({ itemId: p.itemId as string, link: p.link as string }));
    if (!items.length) return;
    window.postMessage({ fuente: "zilonix-panel", tipo: "iniciar-resenas", payload: { items } }, window.location.origin);
    setResenasEnCurso(true);
  }

  // Issue #210, adaptado (#227) — "Completar vendidos" por bloque de
  // Mercado Libre: solo tiene sentido ahí (itemId real).
  function completarVendidosBloque(bloque: Bloque) {
    const candidatos = bloque.productos.filter((p) => p.itemId && p.link && p.senalVentas.tipo === "ausente").slice(0, MAX_CANDIDATOS_COMPLETAR);
    let abiertas = 0;
    for (const candidato of candidatos) {
      // Corrección de Pablo (PR #211) — nunca "noopener"/"noreferrer"
      // en window.open: por estándar de HTML, con esas features el
      // navegador SIEMPRE devuelve null, sin importar si se abrió de
      // verdad — se abre sin ninguna y se le quita `opener` a mano.
      const ventana = window.open(candidato.link as string, "_blank");
      if (ventana) {
        ventana.opener = null;
        abiertas++;
      }
    }
    setYaAbrioCompletar((actual) => ({ ...actual, [bloque.id]: true }));
    setAvisoBloqueado(abiertas < candidatos.length);
  }

  // Issue #231, punto C — sort/colapso/borrado por bloque.
  function ordenDeBloque(id: string): CriterioOrden {
    return ordenPorBloque[id] ?? "facturacion";
  }
  function cambiarOrdenBloque(id: string, criterio: CriterioOrden) {
    setOrdenPorBloque((actual) => ({ ...actual, [id]: criterio }));
  }
  function toggleColapso(id: string) {
    setColapsados((actual) => ({ ...actual, [id]: !actual[id] }));
  }
  function eliminarBloque(id: string) {
    setBloques((actuales) => actuales.filter((b) => b.id !== id));
  }

  // Issue #231, punto B — preview real al pasar el mouse. Posición en
  // coordenadas de VIEWPORT (no del documento) porque el preview usa
  // position:fixed (ver nota en el estado `previewFoto`, arriba, y en
  // page.module.css) — escapa el overflow-x:auto de <Tabla> que
  // recortaba el preview viejo. Clampeado para nunca salirse de la
  // ventana visible (a la izquierda de la miniatura si no entra a la
  // derecha; nunca más abajo del borde inferior).
  const ANCHO_PREVIEW = 220;
  const ALTO_PREVIEW = 220;
  function mostrarPreview(e: React.MouseEvent<HTMLImageElement>, src: string) {
    const r = e.currentTarget.getBoundingClientRect();
    const margen = 10;
    let x = r.right + margen;
    if (x + ANCHO_PREVIEW > window.innerWidth) x = Math.max(8, r.left - ANCHO_PREVIEW - margen);
    let y = r.top;
    if (y + ALTO_PREVIEW > window.innerHeight) y = Math.max(8, window.innerHeight - ALTO_PREVIEW - 8);
    setPreviewFoto({ src, x, y });
  }
  function ocultarPreview() {
    setPreviewFoto(null);
  }
  function marcarFotoFallida(src: string) {
    setFotosFallidas((actual) => {
      const copia = new Set(actual);
      copia.add(src);
      return copia;
    });
  }

  const kpisMercado = useMemo(() => calcularKpisMercado(productosMl), [productosMl]);
  const estrategiaListado = useMemo(
    () => generarEstrategiaListado({ publicacionesEncontradas: kpisMercado.publicacionesEncontradas, vendedoresDistintos: kpisMercado.vendedoresDistintos, precioPromedio: kpisMercado.precioPromedio, porcentajeFull: kpisMercado.porcentajeFull }),
    [kpisMercado]
  );
  const veredictoListado = useMemo(
    () => generarVeredictoListado({ publicacionesEncontradas: kpisMercado.publicacionesEncontradas, vendedoresDistintos: kpisMercado.vendedoresDistintos }),
    [kpisMercado]
  );

  // Refs #227 (fix "se pierde la búsqueda anterior") — "apiladas... o
  // como pestañas/chips bien visibles encima de los resultados, no
  // escondidas en texto pequeño": la actual (pestaña activa, sin link)
  // + cada búsqueda anterior vigente (hasta 1h) como su propio link de
  // navegación normal (?termino=...) — cambia el prop `termino`, el
  // efecto de arriba carga la sesión guardada, y como nunca se marca
  // el "clic reciente en Analizar" (consumirClicAnalizarReciente),
  // ningún escaneo se dispara solo: restaura al instante lo que ya
  // estaba guardado. Se muestra en las 3 pestañas (nunca solo en
  // Demanda) porque las sesiones guardadas no son un dato de una
  // pestaña puntual — siempre con al menos la actual, para que la
  // franja nunca desaparezca sola apenas hay un término.
  const bloquesActual = obtenerBloquesDeSesion(sesiones, termino);
  const pestanasBusquedasJsx = (
    <div className={styles.pestanasBusquedas}>
      <span className={styles.etiquetaPestanas}>Búsquedas (hasta 1h, un clic restaura sin volver a escanear):</span>
      <span className={styles.pestanaBusqueda} data-activa="true">
        {termino} {bloquesActual.length > 0 ? <span className={styles.contadorPestana}>({bloquesActual.length})</span> : null}
      </span>
      {busquedasAnteriores.map((s) => (
        <Link key={s.termino} href={`?termino=${encodeURIComponent(s.termino)}&tab=${tab}`} className={styles.pestanaBusqueda} data-activa="false">
          {s.termino} <span className={styles.contadorPestana}>({s.bloques.length})</span>
        </Link>
      ))}
    </div>
  );

  if (tab === "mercado") {
    return (
      <>
        {pestanasBusquedasJsx}
        <div className={styles.kpis}>
          <TarjetaKpi titulo="PUBLICACIONES ENCONTRADAS" valor={kpisMercado.publicacionesEncontradas || undefined} textoVacio="Sin dato" />
          <TarjetaKpi titulo="VENDEDORES DISTINTOS" valor={kpisMercado.vendedoresDistintos || undefined} textoVacio="Sin dato" />
          <TarjetaKpi titulo="PRECIO MÍNIMO" valor={kpisMercado.precioMinimo != null ? money(kpisMercado.precioMinimo) : undefined} textoVacio="Sin dato" />
          <TarjetaKpi titulo="PRECIO PROMEDIO (TICKET)" valor={kpisMercado.precioPromedio != null ? money(kpisMercado.precioPromedio) : undefined} textoVacio="Sin dato" />
          <TarjetaKpi titulo="PRECIO MÁXIMO" valor={kpisMercado.precioMaximo != null ? money(kpisMercado.precioMaximo) : undefined} textoVacio="Sin dato" />
          <TarjetaKpi titulo="% FULL" valor={kpisMercado.porcentajeFull != null ? `${kpisMercado.porcentajeFull}%` : undefined} textoVacio="Sin dato" />
          <TarjetaKpi titulo="% ENVÍO GRATIS" valor={kpisMercado.porcentajeEnvioGratis != null ? `${kpisMercado.porcentajeEnvioGratis}%` : undefined} textoVacio="Sin dato" />
        </div>
      </>
    );
  }

  if (tab === "estrategia") {
    return (
      <>
        {pestanasBusquedasJsx}
        <div className={styles.bloque}>
          <p className={styles.tituloSeccion}>Veredicto</p>
          {veredictoListado ? <p className={styles.veredicto}>{veredictoListado}</p> : <p className={styles.notaInsignia}>Sin suficientes datos todavía para un veredicto.</p>}
        </div>
        <div className={styles.bloque}>
          <p className={styles.tituloSeccion}>Plan de ataque</p>
          {estrategiaListado.length ? (
            <ul className={styles.listaEstrategia}>
              {estrategiaListado.map((regla, i) => (
                <li key={i}>{regla.texto}</li>
              ))}
            </ul>
          ) : (
            <p className={styles.notaInsignia}>No hay suficientes datos reales todavía para sugerir un plan.</p>
          )}
        </div>
      </>
    );
  }

  // --- Demanda ---
  return (
    <>
      {pestanasBusquedasJsx}
      {fotoAmpliada ? (
        <div className={styles.lightbox} onClick={() => setFotoAmpliada(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- foto de un marketplace ajeno, mismo criterio que el resto del panel */}
          <img src={fotoAmpliada} alt="" referrerPolicy="no-referrer" className={styles.lightboxImagen} />
        </div>
      ) : null}

      {previewFoto ? (
        // Issue #231 — preview único, controlado por JS (ver
        // mostrarPreview arriba): position:fixed con coordenadas reales
        // del viewport, nunca recortado por el overflow-x:auto de
        // <Tabla> (causa real confirmada de por qué el preview de #229
        // nunca se veía). pointer-events:none en el CSS — el mouse
        // sigue interactuando con la miniatura de abajo, nunca con esto.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previewFoto.src} alt="" referrerPolicy="no-referrer" className={styles.fotoPreviewFija} style={{ left: previewFoto.x, top: previewFoto.y }} />
      ) : null}

      <div className={styles.insignia}>
        <InsigniaExtension />
        <span className={styles.notaInsignia}>
          Analizar (con extensión) escanea el listado real de Mercado Libre — ya no depende de la API de catálogo. Cada búsqueda agrega un bloque
          nuevo abajo, que queda guardado hasta 1h.
        </span>
      </div>

      {/* Issue #231, punto E — banner tipo Selltrix/Zilonix OS, solo
          cuando hay datos reales de Mercado Libre (cualquier país/
          bloque, combinados) — nunca una cifra de visitas ni "/mes"
          para esto: calcularKpisMercado es la misma función ya
          probada de la pestaña Mercado, pensada para poder sumar otra
          plataforma más adelante (ej. Amazon) sin rehacerla. */}
      {productosMl.length > 0 ? (
        <div className={styles.bloque}>
          <p className={styles.tituloSeccion}>Demanda — Mercado Libre</p>
          <div className={styles.kpis}>
            <TarjetaKpi titulo="PUBLICACIONES" valor={kpisMercado.publicacionesEncontradas || undefined} textoVacio="Sin dato" />
            <TarjetaKpi titulo="VENDEDORES DISTINTOS" valor={kpisMercado.vendedoresDistintos || undefined} textoVacio="Sin dato" />
            <TarjetaKpi titulo="PRECIO MÍNIMO" valor={kpisMercado.precioMinimo != null ? money(kpisMercado.precioMinimo) : undefined} textoVacio="Sin dato" />
            <TarjetaKpi titulo="PRECIO MÁXIMO" valor={kpisMercado.precioMaximo != null ? money(kpisMercado.precioMaximo) : undefined} textoVacio="Sin dato" />
            <TarjetaKpi titulo="% FULL" valor={kpisMercado.porcentajeFull != null ? `${kpisMercado.porcentajeFull}%` : undefined} textoVacio="Sin dato" />
          </div>
          <p className={styles.notaInsignia}>
            Resumen de todos los bloques de Mercado Libre juntos (cualquier país) — nunca una venta/mes estimada acá; ver &quot;Vendidos&quot; y
            &quot;Fact. est.&quot; por fila, con la etiqueta &quot;{ETIQUETA_APROXIMADO}&quot; cuando es una estimación (requiere antigüedad real o
            calibrada de la publicación — puede faltar todavía, ver docs/ESTADO.md).
          </p>
        </div>
      ) : null}

      {Object.entries(avisos).map(([origen, texto]) => (
        <div key={origen} className={styles.insignia} role="alert">
          <Chip estado="peligro">{texto}</Chip>
          {origen === "ml" && verificacionMl ? (
            <button type="button" onClick={() => window.postMessage({ fuente: "zilonix-panel", tipo: "enfocar-verificacion-ml" }, window.location.origin)}>
              Abrir Mercado Libre
            </button>
          ) : null}
        </div>
      ))}

      <BarraCarga
        estado={escaneoActivo ? "cargando" : escaneoTermino ? "completa" : "inactiva"}
        titulo={escaneoPlataformaEnCurso ? `Analizando ${nombrePlataformaEnCurso}…` : "Escaneando Mercado Libre…"}
        avance={null}
        textoCompleta="Análisis completo"
        ariaLabel="Progreso del escaneo"
        sticky={false}
      />
      {escaneoActivo ? (
        <p className={styles.notaInsignia}>La extensión está abriendo y cerrando el listado real — no cierres esta pestaña, ya vuelve sola.</p>
      ) : null}

      {queriesUsadas.length > 1 ? (
        <div className={styles.insignia}>
          <span className={styles.notaInsignia}>
            Búsquedas usadas en el último escaneo de ML
            {queriesUsadas.length < TOPE_QUERIES_ANALIZAR ? ` (${TOPE_QUERIES_ANALIZAR} solicitadas, ${queriesUsadas.length} disponibles)` : ""}:
          </span>
          {queriesUsadas.map((q, i) => (
            <Chip key={`${q}-${i}`} estado={i === 0 ? "exito" : "neutro"}>
              {q}
            </Chip>
          ))}
        </div>
      ) : null}

      {sinIaConectada ? (
        <p className={styles.notaInsignia}>
          Conecta tu IA para búsquedas más precisas. <Link href="/panel/conectar-ia">Conectar IA</Link>
        </p>
      ) : null}
      {notaIaMl ? <p className={styles.notaInsignia}>Mercado Libre: {notaIaMl}</p> : null}
      {Object.entries(notasIa).map(([clave, nota]) =>
        nota ? (
          <p key={clave} className={styles.notaInsignia}>
            {PLATAFORMAS_MULTIPLATAFORMA.find((p) => p.clave === clave)?.nombre ?? clave}: {nota}
          </p>
        ) : null
      )}

      {conExtension && plataformasPendientes.length > 0 ? (
        <div className={styles.insignia}>
          <span className={styles.notaInsignia}>Analizar también en (un clic por plataforma, agrega su propio bloque):</span>
          {plataformasPendientes.map(({ tipo, nombre }) => {
            const enCursoEsta = (tipo === "ml" && escaneoEnCurso) || escaneoPlataformaEnCurso === tipo;
            return (
              <Boton key={tipo} type="button" variante="primario" disabled={algoEnCurso} onClick={() => analizarSecundaria(tipo)}>
                {enCursoEsta ? `Analizando ${nombre}…` : nombre}
              </Boton>
            );
          })}
        </div>
      ) : null}

      {conExtension ? (
        <p className={styles.notaInsignia}>
          Amazon: &quot;comprados el mes pasado&quot; es la única cifra real mensual. Mercado Libre: &quot;vendidos&quot; es un acumulado histórico
          sin período real — la fila SÍ puede sumar vendidos estimados/ventas por mes/facturación por mes, siempre con la etiqueta &quot;
          {ETIQUETA_APROXIMADO}&quot;, nunca mezclados con el acumulado como si fueran lo mismo. Temu/AliExpress/Shein/Alibaba: &quot;vendidos&quot;
          sigue siendo acumulado sin período, sin ninguna estimación todavía. Alibaba es mayorista (precio por cantidad) y puede pedir resolver un
          captcha a mano.
        </p>
      ) : null}

      {captchaPlataforma ? (
        <div className={styles.insignia}>
          <Chip estado="peligro">Captcha en {PLATAFORMAS_MULTIPLATAFORMA.find((p) => p.clave === captchaPlataforma)?.nombre ?? captchaPlataforma}</Chip>
          <span className={styles.notaInsignia}>Abrí la pestaña que se abrió sola y resolvela a mano — nunca se evade. El escaneo sigue solo en cuanto la resuelvas.</span>
        </div>
      ) : null}

      {avisoBloqueado ? (
        <p className={styles.notaInsignia}>El navegador bloqueó alguna pestaña — permití ventanas emergentes para este sitio e intentá de nuevo.</p>
      ) : null}

      {pendiente ? (
        <div className={styles.insignia}>
          <Chip estado="aviso">
            {pendiente.plataforma}: {pendiente.productos.length} candidatos recibidos
          </Chip>
          <Boton type="button" variante="primario" onClick={confirmarPendiente}>
            Agregar como bloque nuevo
          </Boton>
          <Boton type="button" variante="fantasma" onClick={descartarPendiente}>
            Descartar
          </Boton>
        </div>
      ) : null}

      {conExtension && top8ParaResenas.length > 0 ? (
        <div className={styles.insignia}>
          <Boton type="button" variante="primario" onClick={verResenas} disabled={resenasEnCurso}>
            {resenasEnCurso ? "Leyendo reseñas…" : `Ver reseñas (Top ${top8ParaResenas.length} ML)`}
          </Boton>
        </div>
      ) : null}

      {!bloques.length ? <p className={styles.notaInsignia}>Todavía no hay ningún bloque — analizá un término para empezar.</p> : null}

      <ComparacionFoto termino={termino} bloques={bloques} />

      {bloques.map((bloque) => {
        const esMl = bloque.plataforma.startsWith("Mercado Libre");
        const criterioBloque = ordenDeBloque(bloque.id);
        const resumen = calcularResumenBloque(bloque.productos);
        const ordenados = ordenarProductos(bloque.productos, criterioBloque);
        const hayAusentesMl = esMl && bloque.productos.some((p) => p.itemId && p.senalVentas.tipo === "ausente");
        const colapsado = Boolean(colapsados[bloque.id]);
        // Issue #231, punto B — "Full" solo tiene sentido como sort en
        // bloques de Mercado Libre: en el resto la columna siempre
        // muestra "N/A" (ver celda de abajo), así que ordenar por ese
        // criterio ahí no cambiaría nada — se saca de la lista.
        const criteriosBloque = esMl ? CRITERIOS_ORDEN : CRITERIOS_ORDEN.filter((c) => c.clave !== "full");
        // Issue #235, punto 8 — "Resumen OS por bloque/desplegable":
        // KPIs locales + Mejor opción, calculados por bloque (nunca un
        // solo resumen global) — referencia visual del pedido: el
        // banner de Amazon de Zilonix OS (PRODUCTOS ANALIZADOS, PRECIO
        // PROM, RANGO, ESTRELLAS, COMPRADOS/MES, % PRIME, DEMANDA
        // VALIDADA, Mejor opción).
        const esAmazon = bloque.plataforma === "Amazon";
        const resumenLocal = calcularResumenLocalBloque(bloque.productos);
        const mejorOpcion = mejorOpcionParaImportar(bloque.productos, termino, ahora);
        return (
          <div key={bloque.id} className={styles.bloque}>
            <div className={styles.encabezadoBloque}>
              <p className={styles.tituloSeccion} style={{ margin: 0 }}>
                {bloque.plataforma} — &quot;{bloque.termino}&quot; ({resumen.total})
              </p>
              <span className={styles.notaInsignia}>
                Precio {resumen.precioMinimo != null ? money(resumen.precioMinimo) : "—"} a {resumen.precioMaximo != null ? money(resumen.precioMaximo) : "—"} · acumulado:{" "}
                {resumen.sumaAcumuladaSinPeriodo != null ? numero(resumen.sumaAcumuladaSinPeriodo) : "Sin dato"} · mensual (Amazon):{" "}
                {resumen.sumaMensualPiso != null ? numero(resumen.sumaMensualPiso) : "Sin dato"}
              </span>
              <select className="zx-control" value={criterioBloque} onChange={(e) => cambiarOrdenBloque(bloque.id, e.target.value as CriterioOrden)}>
                {criteriosBloque.map((c) => (
                  <option key={c.clave} value={c.clave}>
                    {c.etiqueta}
                  </option>
                ))}
              </select>
              {hayAusentesMl ? (
                <Boton type="button" variante="primario" onClick={() => completarVendidosBloque(bloque)}>
                  {yaAbrioCompletar[bloque.id] ? "Completar vendidos de nuevo" : "Completar vendidos"}
                </Boton>
              ) : null}
              <Boton type="button" variante="fantasma" onClick={() => toggleColapso(bloque.id)}>
                {colapsado ? "Mostrar" : "Ocultar"}
              </Boton>
              <Boton type="button" variante="fantasma" onClick={() => eliminarBloque(bloque.id)}>
                Eliminar
              </Boton>
            </div>
            {!colapsado ? (
              <>
                {/* Issue #235, punto 8 — KPIs locales del bloque (nunca el
                    resumen combinado de todos los bloques de arriba —
                    ese sigue siendo solo para Mercado Libre, ver el
                    banner de Demanda más arriba). Genérico: el % que se
                    muestra (Full o Prime) depende de la plataforma de
                    ESTE bloque puntual. */}
                <div className={styles.kpis}>
                  <TarjetaKpi titulo="PRODUCTOS ANALIZADOS" valor={resumenLocal.productosAnalizados || undefined} textoVacio="Sin dato" />
                  <TarjetaKpi titulo="PRECIO PROM." valor={resumenLocal.precioPromedio != null ? money(resumenLocal.precioPromedio) : undefined} textoVacio="Sin dato" />
                  <TarjetaKpi
                    titulo="RANGO"
                    valor={resumenLocal.precioMinimo != null && resumenLocal.precioMaximo != null ? `${money(resumenLocal.precioMinimo)} – ${money(resumenLocal.precioMaximo)}` : undefined}
                    textoVacio="Sin dato"
                  />
                  <TarjetaKpi titulo="ESTRELLAS PROM." valor={resumenLocal.estrellasPromedio != null ? `${resumenLocal.estrellasPromedio.toFixed(1)}★` : undefined} textoVacio="Sin dato" />
                  <TarjetaKpi titulo={resumenLocal.volumenEtiqueta.toUpperCase()} valor={resumenLocal.volumenValor != null ? numero(resumenLocal.volumenValor) : undefined} textoVacio="Sin dato" />
                  {esMl ? (
                    <TarjetaKpi titulo="% FULL" valor={resumenLocal.porcentajeFull != null ? `${resumenLocal.porcentajeFull}%` : undefined} textoVacio="Sin dato" />
                  ) : esAmazon ? (
                    <TarjetaKpi titulo="% PRIME" valor={resumenLocal.porcentajePrime != null ? `${resumenLocal.porcentajePrime}%` : undefined} textoVacio="Sin dato" />
                  ) : null}
                </div>
                {/* "Demanda validada" — solo cuando hay evidencia real
                    (>=5 productos + un volumen de compras confirmado,
                    ver calcularResumenLocalBloque) — nunca una visita
                    inventada ni un histórico tratado como "/mes". */}
                {resumenLocal.demandaValidada ? (
                  <div className={styles.insignia}>
                    <Chip estado="exito">Demanda validada</Chip>
                    <span className={styles.notaInsignia}>
                      {resumenLocal.productosAnalizados} publicaciones reales analizadas, con {resumenLocal.volumenEtiqueta.toLowerCase()} confirmado en al menos una.
                    </span>
                  </div>
                ) : null}
                {mejorOpcion ? (
                  <div className={styles.insignia}>
                    <Chip estado="exito">Mejor opción para importar</Chip>
                    {mejorOpcion.producto.link ? (
                      <a href={mejorOpcion.producto.link} target="_blank" rel="noreferrer" className={styles.enlaceSeguir}>
                        {mejorOpcion.producto.titulo}
                      </a>
                    ) : (
                      <span>{mejorOpcion.producto.titulo}</span>
                    )}
                    <span className={styles.notaInsignia}>{money(mejorOpcion.producto.precio)} — {mejorOpcion.razon}</span>
                  </div>
                ) : null}
                <Tabla
                  encabezados={["Foto", "Producto", "Vendidos", "Precio", "Fact. est.", esMl ? "Full" : "Comprados/mes", "Calif.", "Enlace", ""]}
                >
                {ordenados.map((p, i) => (
                  <FilaTabla key={`${bloque.id}-${p.link ?? p.titulo}-${i}`}>
                    <CeldaTabla>
                      {p.foto && !fotosFallidas.has(p.foto) ? (
                        <span className={styles.fotoContenedor}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- foto de un marketplace ajeno, mismo criterio que BarraSuperior/BarraLateral */}
                          <img
                            src={p.foto}
                            alt=""
                            width={36}
                            height={36}
                            referrerPolicy="no-referrer"
                            className={`${styles.foto} ${styles.fotoClicable}`}
                            onClick={() => setFotoAmpliada(p.foto)}
                            onMouseEnter={(e) => mostrarPreview(e, p.foto as string)}
                            onMouseLeave={ocultarPreview}
                            onError={() => marcarFotoFallida(p.foto as string)}
                          />
                        </span>
                      ) : (
                        "—"
                      )}
                    </CeldaTabla>
                    <CeldaTabla>{p.titulo}</CeldaTabla>
                    <CeldaTabla>
                      {p.senalVentas.valor != null ? (
                        <>
                          {numero(p.senalVentas.valor)}
                          <div className={styles.subdato}>
                            {p.senalVentas.tipo === "mensual_piso" ? "comprados el mes pasado" : "acumulado histórico (sin período real)"}
                          </div>
                          {/* Issue #251 (fix "aproximados siempre visibles")
                              — bug real probado en staging: antes, sin
                              vendidosEst (ej. un resultado de catálogo
                              /p/, sin itemId) esta fila desaparecía
                              entera — ahora SIEMPRE se dibuja: con
                              acumulado presente, vendidosEst casi
                              siempre existe (issue #262, punto 2 —
                              vendidos estimados/ventas-mes aprox.,
                              Mercado Libre, con itemId/productId +
                              antigüedad real o calibrada, puede faltar
                              todavía, ver docs/ESTADO.md); "/mes" cae a
                              "Sin dato (falta antigüedad)" en vez de
                              desaparecer en silencio cuando no hay con
                              qué interpolar. Nunca mezclado sin la
                              etiqueta "aprox." al lado. */}
                          <div className={styles.subdato}>
                            {(() => {
                              const est = estimarAproximadosListado(p, ahora);
                              if (est.vendidosEst == null) {
                                return <Chip title="No hay vendidos confirmados que ajustar">Sin dato</Chip>;
                              }
                              return (
                                <>
                                  {numero(Math.round(est.vendidosEst))} vendidos ·{" "}
                                  {est.ventasMesEst != null ? (
                                    `${numero(Math.round(est.ventasMesEst))} /mes`
                                  ) : (
                                    <Chip title="Falta antigüedad (real o calibrada) para proyectar un ritmo mensual">Sin dato (falta antigüedad)</Chip>
                                  )}{" "}
                                  <Chip>{ETIQUETA_APROXIMADO}</Chip>
                                </>
                              );
                            })()}
                          </div>
                        </>
                      ) : (
                        <Chip>Sin dato</Chip>
                      )}
                    </CeldaTabla>
                    <CeldaTabla>{money(p.precio)}</CeldaTabla>
                    <CeldaTabla>
                      {(() => {
                        const facturacionReal = facturacionEstimadaListado(p);
                        if (facturacionReal != null) return money(facturacionReal); // Amazon, mensual_piso real
                        const facturacionAprox = estimarAproximadosListado(p, ahora).facturacionMesEst;
                        if (facturacionAprox != null) {
                          return (
                            <>
                              {money(facturacionAprox)} <Chip>{ETIQUETA_APROXIMADO}</Chip>
                            </>
                          );
                        }
                        // Issue #251 (fix "aproximados siempre visibles")
                        // — "—" solo cuando de verdad no hay NINGUNA
                        // señal de vendidos (ausente); con acumulado
                        // presente pero sin antigüedad para proyectar
                        // /mes, "Sin dato (falta antigüedad)" explica
                        // POR QUÉ falta, nunca un "—" indistinguible de
                        // "nunca va a haber dato acá".
                        if (p.senalVentas.tipo === "acumulado_sin_periodo" && p.senalVentas.valor != null) {
                          return <Chip title="Falta antigüedad (real o calibrada) para proyectar la facturación mensual">Sin dato (falta antigüedad)</Chip>;
                        }
                        return "—";
                      })()}
                    </CeldaTabla>
                    {/* Issue #231, punto B — "Full aparece en Amazon (Amazon
                        no tiene Full)": "Full" solo tiene sentido en
                        Mercado Libre. Issue #235, punto 4 — fuera de ML
                        esta misma columna se reaprovecha como
                        "Comprados/mes" (mismo valor que ya se ve en
                        Vendidos cuando senalVentas.tipo === "mensual_piso",
                        acá en su propia columna): el número real para
                        Amazon cuando lo confirma, "N/A" para cualquier
                        plataforma que nunca expone una tasa mensual real
                        (Temu/AliExpress/Shein/Alibaba — senalVentas nunca
                        las clasifica como mensual_piso, issue #227), y
                        "—" para Amazon puntual sin ese dato en esta fila
                        (el sitio no siempre lo muestra). Nunca se
                        confunde con el acumulado — ese sigue solo en
                        Vendidos, con su propio label "acumulado — nunca
                        /mes". */}
                    <CeldaTabla>
                      {esMl ? (
                        p.esFull == null ? (
                          "—"
                        ) : p.esFull ? (
                          <Chip estado="exito">Full</Chip>
                        ) : (
                          <Chip>No</Chip>
                        )
                      ) : p.senalVentas.tipo === "mensual_piso" ? (
                        p.senalVentas.valor != null ? (
                          numero(p.senalVentas.valor)
                        ) : (
                          "—"
                        )
                      ) : bloque.plataforma === "Amazon" ? (
                        "—"
                      ) : (
                        "N/A"
                      )}
                    </CeldaTabla>
                    <CeldaTabla>{p.calificacion != null ? `${p.calificacion.toFixed(1)}★` : "—"}</CeldaTabla>
                    <CeldaTabla>
                      {p.link ? (
                        <a href={p.link} target="_blank" rel="noreferrer">
                          Ver
                        </a>
                      ) : (
                        "—"
                      )}
                    </CeldaTabla>
                    <CeldaTabla>
                      {/* Issue #227, punto 9 — "Seguir solo ML": sin itemId (toda plataforma no-ML, o ML sin publicación identificable) no hay link de Seguir. */}
                      {p.itemId ? (
                        <Link href={`/panel/investigacion/seguimiento?agregar=${encodeURIComponent(p.itemId)}`} className={styles.enlaceSeguir}>
                          Seguir
                        </Link>
                      ) : (
                        "—"
                      )}
                      {/* ADENDO UX de Publicar, punto 8 — "botón desde
                      Investigación hacia /panel/publicar/nuevo con
                      prefill seguro": solo título/precio/foto, nunca el
                      vendedor/link del competidor ni ningún dato que
                      Mercado Libre vaya a confiar como propio. La
                      página de destino vuelve a sanear la foto
                      (linkHttpSeguro) antes de usarla — esto solo evita
                      mandar algo obviamente roto. Solo tiene sentido en
                      Mercado Libre (el único marketplace que este
                      módulo publica). */}
                      {esMl && (
                        <Link
                          href={{
                            pathname: "/panel/publicar/nuevo",
                            query: {
                              titulo: p.titulo,
                              ...(p.precio ? { precio: String(p.precio) } : {}),
                              ...(linkHttpSeguro(p.foto) ? { foto: linkHttpSeguro(p.foto) as string } : {}),
                            },
                          }}
                          className={styles.enlaceSeguir}
                          style={{ marginLeft: 8 }}
                        >
                          Publicar
                        </Link>
                      )}
                    </CeldaTabla>
                  </FilaTabla>
                ))}
                </Tabla>
              </>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
