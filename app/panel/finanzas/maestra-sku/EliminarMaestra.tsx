"use client";

import { useEffect, useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { ConfirmacionDoble } from "@/components/marco/ConfirmacionDoble";
import { eliminarFilaMaestraAction, eliminarVariasFilasMaestraAction } from "./actions";
import styles from "../finanzas.module.css";

// Rama sharel/maestra-eliminar-sku (Refs #127) — mismo patrón que
// AccionesSku de Inventario: nada llega al servidor hasta escribir el
// código exacto. El servidor vuelve a evaluar los usos antes de borrar.

const DESCRIPCION =
  "Se quita el SKU de la tabla maestra de forma permanente. Solo se puede si no tiene ventas, publicaciones en Mercado Libre o Falabella, no está en el catálogo de inventario ni es la base de un combo (X2/X3). Las ventas ya registradas no cambian. Ojo: las publicaciones de Mercado Libre sin SKU enlazado (comercios de dropshipping) todavía no se detectan; no borres en masa esos SKU por ahora.";

export function EliminarFilaMaestra({ sku, volver }: { sku: string; volver: string }) {
  const [enviando, setEnviando] = useState(false);

  async function confirmar() {
    const datos = new FormData();
    datos.set("sku", sku);
    datos.set("codigoConfirmacion", sku);
    datos.set("volver", volver);
    setEnviando(true);
    try {
      await eliminarFilaMaestraAction(datos);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <ConfirmacionDoble
      textoDisparador="Eliminar"
      titulo={`¿Eliminar ${sku} de la tabla maestra?`}
      descripcion={DESCRIPCION}
      nombreEsperado={sku}
      textoConfirmar="Eliminar definitivamente"
      deshabilitado={enviando}
      onConfirmar={confirmar}
    />
  );
}

// Casilla de cada fila: la lee BarraEliminarVarios por el atributo.
export function CasillaSeleccionMaestra({ sku }: { sku: string }) {
  return <input type="checkbox" data-seleccion-maestra value={sku} aria-label={`Seleccionar ${sku}`} />;
}

function casillas(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>("input[data-seleccion-maestra]"));
}

// Selección múltiple de la página actual. El servidor evalúa uno por uno,
// borra solo los libres y lista los bloqueados con su motivo.
export function BarraEliminarVarios({ volver, confirmacion }: { volver: string; confirmacion: string }) {
  const [seleccionados, setSeleccionados] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    const leer = () => setSeleccionados(casillas().filter((c) => c.checked).map((c) => c.value));
    document.addEventListener("change", leer);
    leer();
    return () => document.removeEventListener("change", leer);
  }, []);

  function marcarTodos(marcar: boolean) {
    for (const c of casillas()) c.checked = marcar;
    setSeleccionados(marcar ? casillas().map((c) => c.value) : []);
  }

  async function confirmar() {
    const datos = new FormData();
    for (const sku of seleccionados) datos.append("skus", sku);
    datos.set("confirmacion", confirmacion);
    datos.set("volver", volver);
    setEnviando(true);
    try {
      await eliminarVariasFilasMaestraAction(datos);
    } finally {
      setEnviando(false);
    }
  }

  const total = seleccionados.length;
  return (
    <div className={styles.accionesFiltro}>
      <Boton type="button" variante="fantasma" chico onClick={() => marcarTodos(total === 0)}>
        {total === 0 ? "Seleccionar la página" : "Quitar selección"}
      </Boton>
      {total > 0 && (
        <ConfirmacionDoble
          textoDisparador={`Eliminar ${total} seleccionado${total === 1 ? "" : "s"}`}
          titulo={`¿Eliminar ${total} SKU de la tabla maestra?`}
          descripcion={`${DESCRIPCION} Cada SKU se revisa por separado: los que tengan usos no se borran y te decimos por qué.`}
          nombreEsperado={confirmacion}
          textoConfirmar="Eliminar los que se puedan"
          deshabilitado={enviando}
          onConfirmar={confirmar}
        />
      )}
    </div>
  );
}
