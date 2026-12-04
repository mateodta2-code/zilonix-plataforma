"use client";

import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Boton } from "@/components/marco/Boton";
import { ModalInventario } from "@/components/inventario/ModalInventario";
import { archivarSkusEnLoteAction } from "./crear/actions";
import estilosAcciones from "./AccionesSku.module.css";
import styles from "./crear/page.module.css";

// Una fila VISIBLE de la página (máximo 25). Los textos los arma el
// servidor (textoAvisoArchivar / textoMotivoArchivar): el servidor
// vuelve a aplicar la regla al ejecutar.
export type FilaSeleccionable = {
  id: string;
  codigo: string;
  nombre: string;
  stockTotal: number;
  avisoStock: string | null;
  motivoArchivar: string | null; // ej. componente de un kit vigente
};

type Contexto = {
  elegidos: Set<string>;
  alternar: (id: string) => void;
  alternarTodos: () => void;
  todos: boolean;
  algunos: boolean;
};

const ContextoSeleccion = createContext<Contexto | null>(null);
const MAXIMO_EN_LISTA = 8;

// Refs #280 — casillas de la lista «SKUs creados» de /panel/sku.
// «Seleccionar todos» es solo de las filas visibles de esta página, no
// de todo el filtro. page.tsx le pone key con los ids de la página: al
// cambiar de página, de filtro o tras archivar, la selección empieza de cero.
export function SeleccionSku({
  filas,
  vista,
  filtros,
  children,
}: {
  filas: FilaSeleccionable[];
  vista: "vigentes" | "archivados";
  filtros: Record<string, string>;
  children: ReactNode;
}) {
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const valor = useMemo<Contexto>(() => {
    const todos = filas.length > 0 && filas.every((f) => elegidos.has(f.id));
    return {
      elegidos,
      todos,
      algunos: elegidos.size > 0 && !todos,
      alternar: (id) =>
        setElegidos((previos) => {
          const nuevos = new Set(previos);
          if (nuevos.has(id)) nuevos.delete(id);
          else nuevos.add(id);
          return nuevos;
        }),
      alternarTodos: () => setElegidos(todos ? new Set() : new Set(filas.map((f) => f.id))),
    };
  }, [elegidos, filas]);

  return (
    <ContextoSeleccion.Provider value={valor}>
      <BarraSeleccion filas={filas} vista={vista} filtros={filtros} limpiar={() => setElegidos(new Set())} />
      {children}
    </ContextoSeleccion.Provider>
  );
}

function useSeleccion(): Contexto {
  const contexto = useContext(ContextoSeleccion);
  if (!contexto) throw new Error("Falta <SeleccionSku> alrededor de la tabla.");
  return contexto;
}

export function CasillaTodos() {
  const { todos, algunos, alternarTodos } = useSeleccion();
  return (
    <input
      type="checkbox"
      className={styles.casilla}
      checked={todos}
      ref={(el) => {
        if (el) el.indeterminate = algunos;
      }}
      onChange={alternarTodos}
      aria-label="Seleccionar todos los SKU visibles de esta página"
    />
  );
}

export function CasillaSku({ id, etiqueta }: { id: string; etiqueta: string }) {
  const { elegidos, alternar } = useSeleccion();
  return <input type="checkbox" className={styles.casilla} checked={elegidos.has(id)} onChange={() => alternar(id)} aria-label={`Seleccionar ${etiqueta}`} />;
}

function BarraSeleccion({
  filas,
  vista,
  filtros,
  limpiar,
}: {
  filas: FilaSeleccionable[];
  vista: "vigentes" | "archivados";
  filtros: Record<string, string>;
  limpiar: () => void;
}) {
  const { elegidos } = useSeleccion();
  const router = useRouter();
  const [abierta, setAbierta] = useState(false);
  const [pendiente, iniciar] = useTransition();
  const [enviando, setEnviando] = useState(false);

  const seleccion = filas.filter((f) => elegidos.has(f.id));
  const archivar = vista === "vigentes";
  // Al archivar, los bloqueados (componente de un kit vigente) no se
  // envían: se avisan en la ventana. El servidor igual vuelve a revisar.
  const bloqueados = archivar ? seleccion.filter((f) => f.motivoArchivar) : [];
  const aEnviar = archivar ? seleccion.filter((f) => !f.motivoArchivar) : seleccion;
  const conStock = archivar ? aEnviar.filter((f) => f.stockTotal > 0) : [];
  const unidades = conStock.reduce((suma, f) => suma + f.stockTotal, 0);
  const verbo = archivar ? "Archivar" : "Desarchivar";
  const ocupado = enviando || pendiente;

  async function confirmar() {
    const datos = new FormData();
    datos.set("accion", archivar ? "archivar" : "desarchivar");
    datos.set("vista", vista);
    for (const [clave, valor] of Object.entries(filtros)) datos.set(clave, valor);
    for (const f of aEnviar) datos.append("skuId", f.id);
    // La ventana se cierra al confirmar, antes de esperar al servidor.
    setAbierta(false);
    setEnviando(true);
    try {
      const { ruta } = await archivarSkusEnLoteAction(datos);
      limpiar();
      // Misma pestaña y filtros, sin subir al encabezado.
      iniciar(() => router.replace(ruta, { scroll: false }));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className={styles.barraSeleccion}>
      <span className={styles.detalle}>
        {elegidos.size === 0 ? "Marca los SKU de esta página que quieras " + (archivar ? "archivar." : "desarchivar.") : `${elegidos.size} seleccionado(s) en esta página.`}
      </span>
      <Boton type="button" variante="secundario" chico disabled={elegidos.size === 0 || ocupado} onClick={() => setAbierta(true)}>
        {ocupado ? (archivar ? "Archivando…" : "Desarchivando…") : `${verbo} ${elegidos.size} seleccionado${elegidos.size === 1 ? "" : "s"}`}
      </Boton>

      {abierta && (
        <ModalInventario
          titulo={archivar ? "Archivar productos" : "Desarchivar productos"}
          subtitulo={`${aEnviar.length} producto${aEnviar.length === 1 ? "" : "s"}`}
          onCerrar={() => setAbierta(false)}
          angosta
        >
          {aEnviar.length > 0 ? (
            <>
              <p className={estilosAcciones.texto}>
                {archivar
                  ? `Se archivan ${aEnviar.length}: salen de las listas y selectores. Su historial se conserva y puedes desarchivarlos cuando quieras.`
                  : `Se desarchivan ${aEnviar.length}: vuelven a salir en las listas y selectores.`}
              </p>
              <ul className={estilosAcciones.lista}>
                {aEnviar.slice(0, MAXIMO_EN_LISTA).map((f) => (
                  <li key={f.id}>
                    {f.codigo} · {f.nombre}
                  </li>
                ))}
                {aEnviar.length > MAXIMO_EN_LISTA && <li>y {aEnviar.length - MAXIMO_EN_LISTA} más</li>}
              </ul>
              {conStock.length === 1 && conStock[0].avisoStock && (
                <p className={estilosAcciones.aviso}>
                  {conStock[0].codigo}: {conStock[0].avisoStock}
                </p>
              )}
              {conStock.length > 1 && (
                <p className={estilosAcciones.aviso}>
                  {conStock.length} tienen stock ({unidades.toLocaleString("es-CO")} unidades en total). Se conservan y vuelven al desarchivar. Mientras
                  estén archivados no aparecen en listas ni selectores.
                </p>
              )}
            </>
          ) : (
            <p className={estilosAcciones.texto}>Ninguno de los elegidos se puede archivar.</p>
          )}
          {bloqueados.length > 0 && (
            <p className={estilosAcciones.nota}>
              No se archivan ({bloqueados.length}): {bloqueados.map((f) => `${f.codigo} — ${f.motivoArchivar}`).join("; ")}.
            </p>
          )}
          <div className={estilosAcciones.acciones}>
            <Boton type="button" variante="secundario" onClick={() => setAbierta(false)}>
              Cancelar
            </Boton>
            {aEnviar.length > 0 && (
              <Boton type="button" onClick={confirmar} disabled={ocupado}>
                {archivar ? `Sí, archivar ${aEnviar.length}` : `Sí, desarchivar ${aEnviar.length}`}
              </Boton>
            )}
          </div>
        </ModalInventario>
      )}
    </div>
  );
}
