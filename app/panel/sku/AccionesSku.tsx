"use client";

import { useEffect, useRef, useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { ModalInventario } from "@/components/inventario/ModalInventario";
import { archivarProductoAction, desarchivarProductoAction, eliminarProductoAction } from "./crear/actions";
import styles from "./AccionesSku.module.css";

type Props = {
  skuId: string;
  codigo: string;
  nombre: string;
  archivado: boolean;
  vista: "vigentes" | "archivados";
  puedeModificar: boolean;
  puedeAnular: boolean;
  stockTotal: number;
  // Textos ya traducidos (textoMotivoArchivar / textoMotivoEliminar) que
  // arma el servidor con evaluarSku; al ejecutar se vuelve a comprobar allá.
  motivosArchivar: string[];
  motivosEliminar: string[];
  // textoAvisoArchivar(stockTotal), calculado en el servidor.
  avisoStock: string | null;
  // q, tipo, orden y pagina de la lista: al volver se conservan.
  filtros?: Record<string, string>;
};

// Refs #280 — Archivar y Eliminar en la misma ventana emergente que
// «Historial ingresos» de /panel/inventario (ModalInventario). Eliminar
// tiene dos pasos (explica, luego escribir el código exacto) y nada
// llega al servidor hasta el paso 2. Desarchivar es inmediato.
export function AccionesSku(props: Props) {
  const { skuId, codigo, nombre, archivado, vista, puedeModificar, puedeAnular, motivosArchivar, motivosEliminar, avisoStock, filtros } = props;
  const [abierto, setAbierto] = useState<null | "archivar" | "eliminar">(null);
  const [paso, setPaso] = useState<1 | 2>(1);
  const [escrito, setEscrito] = useState("");
  const [enviando, setEnviando] = useState(false);
  const disparador = useRef<HTMLButtonElement | null>(null);
  const campo = useRef<HTMLInputElement>(null);

  function abrir(cual: "archivar" | "eliminar", boton: HTMLButtonElement | null) {
    disparador.current = boton;
    setPaso(1);
    setEscrito("");
    setAbierto(cual);
  }

  function cerrar() {
    setAbierto(null);
    setPaso(1);
    setEscrito("");
    // El foco vuelve al botón que abrió la ventana.
    requestAnimationFrame(() => disparador.current?.focus());
  }

  useEffect(() => {
    if (abierto === "eliminar" && paso === 2) campo.current?.focus();
  }, [abierto, paso]);

  async function enviar(accion: (formData: FormData) => Promise<void>, extra: Record<string, string> = {}) {
    const datos = new FormData();
    datos.set("skuId", skuId);
    datos.set("vista", vista);
    for (const [clave, valor] of Object.entries(filtros ?? {})) datos.set(clave, valor);
    for (const [clave, valor] of Object.entries(extra)) datos.set(clave, valor);
    setEnviando(true);
    // La ventana se cierra AL ARRANCAR, no cuando termina el await: la
    // action hace redirect (que lanza) y el producto sale de la lista.
    // Junto con key={skuId} en page.tsx, la ventana nunca queda abierta
    // sobre el producto que ocupa su lugar (un clic más lo archivaba).
    setAbierto(null);
    setPaso(1);
    setEscrito("");
    try {
      await accion(datos);
    } finally {
      setEnviando(false);
    }
  }

  const sePuedeArchivar = puedeModificar && !archivado && motivosArchivar.length === 0;
  const subtitulo = `${nombre} · ${codigo}`;

  return (
    <div className={styles.botones}>
      {puedeModificar && archivado && (
        <Boton type="button" variante="secundario" chico disabled={enviando} onClick={() => enviar(desarchivarProductoAction)}>
          Desarchivar
        </Boton>
      )}
      {puedeModificar && !archivado && (
        <Boton type="button" variante="fantasma" chico disabled={enviando} onClick={(e) => abrir("archivar", e.currentTarget)}>
          Archivar
        </Boton>
      )}
      {puedeAnular && (
        <Boton type="button" variante="peligro" chico disabled={enviando} onClick={(e) => abrir("eliminar", e.currentTarget)}>
          Eliminar
        </Boton>
      )}

      {abierto === "archivar" && (
        <ModalInventario key="archivar" titulo="Archivar producto" subtitulo={subtitulo} onCerrar={cerrar} angosta>
          {motivosArchivar.length > 0 ? (
            <>
              <p className={styles.texto}>No se puede archivar porque:</p>
              <ul className={styles.lista}>
                {motivosArchivar.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
              <div className={styles.acciones}>
                <Boton type="button" variante="secundario" onClick={cerrar}>
                  Entendido
                </Boton>
              </div>
            </>
          ) : (
            <>
              <p className={styles.texto}>Sale de las listas y selectores. Su historial se conserva y puedes desarchivarlo cuando quieras.</p>
              {avisoStock && <p className={styles.aviso}>{avisoStock}</p>}
              <div className={styles.acciones}>
                <Boton type="button" variante="secundario" onClick={cerrar} disabled={enviando}>
                  Cancelar
                </Boton>
                <Boton type="button" onClick={() => enviar(archivarProductoAction)} disabled={enviando}>
                  {enviando ? "Archivando…" : "Sí, archivar"}
                </Boton>
              </div>
            </>
          )}
        </ModalInventario>
      )}

      {abierto === "eliminar" && (
        <ModalInventario key="eliminar" titulo="Eliminar producto" subtitulo={subtitulo} onCerrar={cerrar} angosta>
          {motivosEliminar.length > 0 ? (
            <>
              <p className={styles.texto}>No se puede eliminar porque:</p>
              <ul className={styles.lista}>
                {motivosEliminar.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
              <p className={styles.texto}>Puedes archivarlo: sale de las listas y su historial se conserva.</p>
              {puedeModificar && !archivado && motivosArchivar.length > 0 && <p className={styles.nota}>Tampoco se puede archivar: {motivosArchivar[0]}.</p>}
              <div className={styles.acciones}>
                <Boton type="button" variante="secundario" onClick={cerrar}>
                  Cerrar
                </Boton>
                {sePuedeArchivar && (
                  // No archiva directo: pasa a la ventana Archivar para que
                  // se vea el aviso de stock.
                  <Boton type="button" onClick={() => setAbierto("archivar")}>
                    Archivar en su lugar
                  </Boton>
                )}
              </div>
            </>
          ) : paso === 1 ? (
            <>
              <p className={styles.texto}>Esta acción no se puede deshacer. El producto se elimina de forma permanente.</p>
              <div className={styles.acciones}>
                <Boton type="button" variante="secundario" onClick={cerrar}>
                  Cancelar
                </Boton>
                <Boton type="button" onClick={() => setPaso(2)}>
                  Continuar
                </Boton>
              </div>
            </>
          ) : (
            <>
              <label className={styles.texto}>
                Escribe <strong>{codigo}</strong> para confirmar
                <input
                  ref={campo}
                  className={`zx-control ${styles.campo}`}
                  value={escrito}
                  onChange={(e) => setEscrito(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <div className={styles.acciones}>
                <Boton type="button" variante="secundario" onClick={cerrar} disabled={enviando}>
                  Cancelar
                </Boton>
                <Boton
                  type="button"
                  variante="peligro"
                  disabled={escrito !== codigo || enviando}
                  onClick={() => enviar(eliminarProductoAction, { codigoConfirmacion: escrito })}
                >
                  {enviando ? "Eliminando…" : "Eliminar definitivamente"}
                </Boton>
              </div>
            </>
          )}
        </ModalInventario>
      )}
    </div>
  );
}
