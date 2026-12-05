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

// Filtra en el cliente lo que la dueña ya tiene cargado (sin consultas
// nuevas). Nunca se busca por comprador: llega null a propósito.
// `tiendas`: tiendas con convenio vigente; salen como chip aunque no tengan
// ninguna venta cargada (sin esto, una tienda con 0 despachos no aparecía).
export function FiltrosVentasOtrosVendedores({
  items,
  tiendas = [],
}: {
  items: ItemVentaOtroVendedor[];
  tiendas?: { id: string; nombre: string }[];
}) {
  const [busqueda, setBusqueda] = useState("");
  const [estado, setEstado] = useState<FiltroEstado>("pendiente");
  const [tiendaId, setTiendaId] = useState("");

  const porEstado = items.filter((i) => estado === "todos" || i.estado === estado);

  // Conteo por tienda respetando el estado (no el buscador).
  const conteos = new Map<string, { nombre: string; n: number }>();
  // Una sola entrada por id: las tiendas con convenio arrancan en 0.
  for (const t of tiendas) if (!conteos.has(t.id)) conteos.set(t.id, { nombre: t.nombre, n: 0 });
  for (const i of items) {
    const act = conteos.get(i.tiendaId) ?? { nombre: i.tienda, n: 0 };
    if (estado === "todos" || i.estado === estado) act.n += 1;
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
