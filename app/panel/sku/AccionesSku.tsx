"use client";

import { useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { ConfirmacionDoble } from "@/components/marco/ConfirmacionDoble";
import { archivarProductoAction, desarchivarProductoAction, eliminarProductoAction } from "./crear/actions";
import styles from "./AccionesSku.module.css";

type Props = {
  skuId: string;
  codigo: string;
  archivado: boolean;
  vista: "vigentes" | "archivados";
  puedeModificar: boolean;
  puedeAnular: boolean;
  // Texto de por qué no se puede (null = sí se puede). Lo calcula el
  // servidor (evaluarSku); al ejecutar se vuelve a comprobar allá.
  bloqueoArchivar: string | null;
  bloqueoEliminar: string | null;
};

// Refs #280 — Archivar (reversible, confirmación simple), Desarchivar y
// Eliminar (ConfirmacionDoble: escribir el código exacto). Nada llega al
// servidor hasta confirmar.
export function AccionesSku({ skuId, codigo, archivado, vista, puedeModificar, puedeAnular, bloqueoArchivar, bloqueoEliminar }: Props) {
  const [panel, setPanel] = useState<"ninguno" | "archivar" | "motivosArchivar" | "motivosEliminar">("ninguno");
  const [enviando, setEnviando] = useState(false);

  async function enviar(accion: (formData: FormData) => Promise<void>, extra: Record<string, string> = {}) {
    const datos = new FormData();
    datos.set("skuId", skuId);
    datos.set("vista", vista);
    for (const [clave, valor] of Object.entries(extra)) datos.set(clave, valor);
    setEnviando(true);
    try {
      await accion(datos);
    } finally {
      setEnviando(false);
    }
  }

  const puedeArchivarAhora = puedeModificar && !archivado && !bloqueoArchivar;

  return (
    <div className={styles.contenedor}>
      <div className={styles.botones}>
        {puedeModificar && archivado && (
          <Boton type="button" variante="secundario" chico disabled={enviando} onClick={() => enviar(desarchivarProductoAction)}>
            Desarchivar
          </Boton>
        )}
        {puedeModificar && !archivado && (
          <Boton
            type="button"
            variante="fantasma"
            chico
            disabled={enviando}
            onClick={() => setPanel(bloqueoArchivar ? "motivosArchivar" : "archivar")}
            aria-expanded={panel === "archivar" || panel === "motivosArchivar"}
          >
            Archivar
          </Boton>
        )}
        {puedeAnular &&
          (bloqueoEliminar ? (
            <Boton type="button" variante="peligro" chico onClick={() => setPanel("motivosEliminar")} aria-expanded={panel === "motivosEliminar"}>
              Eliminar
            </Boton>
          ) : (
            <ConfirmacionDoble
              textoDisparador="Eliminar"
              titulo={`¿Eliminar el producto ${codigo}?`}
              descripcion="Esta acción no se puede deshacer. Se elimina el producto de forma permanente. El historial de inventario (Trazabilidad) no se borra nunca: si este SKU tuviera movimientos, ventas u otras referencias, no se puede eliminar y hay que archivarlo."
              nombreEsperado={codigo}
              textoConfirmar="Eliminar definitivamente"
              deshabilitado={enviando}
              onConfirmar={() => enviar(eliminarProductoAction, { codigoConfirmacion: codigo })}
            />
          ))}
      </div>

      {panel === "archivar" && (
        <div className={styles.panel} role="group" aria-label={`Archivar ${codigo}`}>
          <p className={styles.texto}>
            ¿Archivar {codigo}? Sale de las listas y selectores; su historial se conserva y puedes desarchivarlo cuando quieras.
          </p>
          <div className={styles.botones}>
            <Boton type="button" chico disabled={enviando} onClick={() => enviar(archivarProductoAction)}>
              Sí, archivar
            </Boton>
            <Boton type="button" variante="fantasma" chico onClick={() => setPanel("ninguno")}>
              Cancelar
            </Boton>
          </div>
        </div>
      )}

      {panel === "motivosArchivar" && bloqueoArchivar && (
        <div className={styles.panel} role="status">
          <p className={styles.texto}>{bloqueoArchivar}</p>
          <Boton type="button" variante="fantasma" chico onClick={() => setPanel("ninguno")}>
            Entendido
          </Boton>
        </div>
      )}

      {panel === "motivosEliminar" && bloqueoEliminar && (
        <div className={styles.panel} role="status">
          <p className={styles.texto}>{bloqueoEliminar}</p>
          {!puedeArchivarAhora && !archivado && bloqueoArchivar && <p className={styles.texto}>{bloqueoArchivar}</p>}
          <div className={styles.botones}>
            {puedeArchivarAhora && (
              <Boton type="button" chico disabled={enviando} onClick={() => enviar(archivarProductoAction)}>
                Archivar en su lugar
              </Boton>
            )}
            <Boton type="button" variante="fantasma" chico onClick={() => setPanel("ninguno")}>
              Cerrar
            </Boton>
          </div>
        </div>
      )}
    </div>
  );
}
