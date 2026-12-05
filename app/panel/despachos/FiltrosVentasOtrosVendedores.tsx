"use client";

import { useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import styles from "./page.module.css";

export type ItemVentaOtroVendedor = {
  id: string;
  tiendaId: string;
  tienda: string;
  estado: "pendiente" | "despachado" | "cancelado" | "devuelto";
  // Fecha de la venta (la misma que se muestra en la tarjeta), en ISO.
  fecha: string;
  textoBusqueda: string;
  nodo: React.ReactNode;
};

// «Devueltas» (Refs #855): las que la dueña no pudo despachar. No salen en
// «No despachados» ni suman a sus contadores (el filtro es por estado exacto).
type FiltroEstado = "pendiente" | "despachado" | "devuelto" | "todos";

// Misma normalización que el servidor usa para armar textoBusqueda:
// minúsculas y sin tildes.
function normalizar(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

const ZONA_COLOMBIA = "America/Bogota";
const FORMATO_DIA = /^\d{4}-\d{2}-\d{2}$/;

// Día calendario (AAAA-MM-DD) en hora de Colombia: una venta de las 11 p. m.
// del 4-dic en Bogotá es 5-dic en UTC y tiene que caer en el 4.
export function diaColombia(fecha: Date | string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_COLOMBIA, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(fecha));
}

function restarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

// Lo que llega de la URL se acepta solo si es una fecha AAAA-MM-DD; lo demás se ignora.
function fechaValida(v: string | undefined): string {
  return v && FORMATO_DIA.test(v) ? v : "";
}

// Guarda desde/hasta en la URL (sin recargar) para que al recargar el
// filtro siga puesto; el servidor los devuelve como desdeInicial/hastaInicial.
function guardarEnUrl(desde: string, hasta: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (desde) url.searchParams.set("desde", desde);
  else url.searchParams.delete("desde");
  if (hasta) url.searchParams.set("hasta", hasta);
  else url.searchParams.delete("hasta");
  window.history.replaceState(window.history.state, "", url.toString());
}

// Filtra en el cliente lo que la dueña ya tiene cargado (sin consultas
// nuevas). Nunca se busca por comprador: llega null a propósito.
// `tiendas`: tiendas con convenio vigente; salen como chip aunque no tengan
// ninguna venta cargada (sin esto, una tienda con 0 despachos no aparecía).
export function FiltrosVentasOtrosVendedores({
  items,
  tiendas = [],
  desdeInicial,
  hastaInicial,
}: {
  items: ItemVentaOtroVendedor[];
  tiendas?: { id: string; nombre: string }[];
  desdeInicial?: string;
  hastaInicial?: string;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [estado, setEstado] = useState<FiltroEstado>("pendiente");
  const [tiendaId, setTiendaId] = useState("");
  // Por defecto, sin rango («Todo»): no esconder pendientes viejos.
  const [desde, setDesde] = useState(() => fechaValida(desdeInicial));
  const [hasta, setHasta] = useState(() => fechaValida(hastaInicial));

  function cambiarRango(d: string, h: string) {
    setDesde(d);
    setHasta(h);
    guardarEnUrl(d, h);
  }

  const hoy = diaColombia(new Date());
  const atajos = [
    { etiqueta: "Hoy", desde: hoy, hasta: hoy },
    { etiqueta: "Ayer", desde: restarDias(hoy, 1), hasta: restarDias(hoy, 1) },
    { etiqueta: "Últimos 7 días", desde: restarDias(hoy, 6), hasta: hoy },
    { etiqueta: "Todo", desde: "", hasta: "" },
  ];

  // Ambos extremos incluidos, comparando el día en hora de Colombia.
  const diaPorId = new Map(items.map((i) => [i.id, diaColombia(i.fecha)]));
  const enRango = (i: ItemVentaOtroVendedor) => {
    const dia = diaPorId.get(i.id)!;
    return (!desde || dia >= desde) && (!hasta || dia <= hasta);
  };
  const cumpleEstado = (i: ItemVentaOtroVendedor) => estado === "todos" || i.estado === estado;
  const porEstado = items.filter((i) => cumpleEstado(i) && enRango(i));

  // Conteo por tienda respetando estado y fecha (no el buscador).
  const conteos = new Map<string, { nombre: string; n: number }>();
  // Una sola entrada por id: las tiendas con convenio arrancan en 0.
  for (const t of tiendas) if (!conteos.has(t.id)) conteos.set(t.id, { nombre: t.nombre, n: 0 });
  for (const i of items) {
    const act = conteos.get(i.tiendaId) ?? { nombre: i.tienda, n: 0 };
    if (cumpleEstado(i) && enRango(i)) act.n += 1;
    conteos.set(i.tiendaId, act);
  }
  const chips = [...conteos.entries()]
    .map(([id, v]) => ({ id, ...v }))
    // La tienda elegida se mantiene visible aunque quede en 0; las demás con 0 también (son tiendas con convenio).
    .sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, "es"));

  const q = normalizar(busqueda);
  const visibles = porEstado.filter(
    (i) => (!tiendaId || i.tiendaId === tiendaId) && (!q || i.textoBusqueda.includes(q)),
  );
  const nombreTienda = tiendaId ? conteos.get(tiendaId)?.nombre : null;

  return (
    <>
      <div className={styles.filtros}>
        <div className={styles.campoBusqueda}>
          <Campo etiqueta="Buscar">
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Orden, guía, tienda, cuenta, producto o SKU"
              className="zx-control"
            />
          </Campo>
        </div>
        <Campo etiqueta="Estado">
          <select value={estado} onChange={(e) => setEstado(e.target.value as FiltroEstado)} className="zx-control">
            <option value="pendiente">No despachados</option>
            <option value="despachado">Despachados</option>
            <option value="devuelto">Devueltas</option>
            <option value="todos">Todos</option>
          </select>
        </Campo>
        <Campo etiqueta="Desde">
          <input type="date" value={desde} max={hasta || undefined} onChange={(e) => cambiarRango(e.target.value, hasta)} className="zx-control" />
        </Campo>
        <Campo etiqueta="Hasta">
          <input type="date" value={hasta} min={desde || undefined} onChange={(e) => cambiarRango(desde, e.target.value)} className="zx-control" />
        </Campo>
      </div>

      <div className={styles.chipsTiendas} role="group" aria-label="Rango de fechas">
        {atajos.map((a) => {
          const activo = desde === a.desde && hasta === a.hasta;
          return (
            <Boton key={a.etiqueta} type="button" chico variante={activo ? "primario" : "fantasma"} aria-pressed={activo} onClick={() => cambiarRango(a.desde, a.hasta)}>
              {a.etiqueta}
            </Boton>
          );
        })}
      </div>

      <div className={styles.chipsTiendas}>
        <Boton type="button" chico variante={tiendaId === "" ? "primario" : "fantasma"} aria-pressed={tiendaId === ""} onClick={() => setTiendaId("")}>
          Todas las tiendas ({porEstado.length.toLocaleString("es-CO")})
        </Boton>
        {chips.map((c) => (
          <Boton
            key={c.id}
            type="button"
            chico
            variante={tiendaId === c.id ? "primario" : "fantasma"}
            aria-pressed={tiendaId === c.id}
            onClick={() => setTiendaId(c.id)}
          >
            {c.nombre} ({c.n.toLocaleString("es-CO")})
          </Boton>
        ))}
      </div>

      <p className={styles.contadorFiltro}>
        Mostrando {visibles.length.toLocaleString("es-CO")} de {porEstado.length.toLocaleString("es-CO")}
      </p>

      {visibles.length === 0 ? (
        <EstadoVacio>
          {q ? `Nada coincide con "${busqueda.trim()}".` : `No hay ventas${nombreTienda ? ` de ${nombreTienda}` : ""} con este filtro.`}
        </EstadoVacio>
      ) : (
        <div className={styles.listaAncha}>
          {visibles.map((i) => (
            <div key={i.id}>{i.nodo}</div>
          ))}
        </div>
      )}
    </>
  );
}
