"use client";

import { useState } from "react";
import { Boton } from "@/components/marco/Boton";
import estilos from "./page.module.css";

type SkuOpcion = { id: string; codigo: string; nombre: string };

// Líneas de «Definir kit» (pedido de Franky, 28-nov): cada componente en
// UNA línea (SKU + cantidad angosta + quitar) y «Agregar componente»
// debajo, para que la tarjeta mida lo mismo que «Crear producto» y
// «Carga masiva». Solo cambia el diseño: los campos siguen llamándose
// sku_N / cantidad_N y definirKitAction los valida igual que antes.
export function ComponentesKit({ simples, maximo }: { simples: SkuOpcion[]; maximo: number }) {
  const [lineas, setLineas] = useState<number[]>([0]);
  const [siguiente, setSiguiente] = useState(1);

  function agregar() {
    if (lineas.length >= maximo) return;
    setLineas([...lineas, siguiente]);
    setSiguiente(siguiente + 1);
  }

  return (
    <div className={estilos.lineasKit}>
      <div className={estilos.encabezadoKit} aria-hidden="true">
        <span>Componente</span>
        <span className={estilos.cantidadKit}>Cant.</span>
      </div>
      {lineas.map((clave, i) => (
        <div key={clave} className={estilos.lineaKit}>
          <select name={`sku_${i}`} required={i === 0} className="zx-control" defaultValue="" aria-label={`Componente ${i + 1}`}>
            <option value="">— Elige un SKU —</option>
            {simples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.codigo} — {s.nombre}
              </option>
            ))}
          </select>
          <input
            name={`cantidad_${i}`}
            type="number"
            min={1}
            step={1}
            required={i === 0}
            defaultValue={1}
            className={`zx-control ${estilos.cantidadKit}`}
            aria-label={`Cantidad del componente ${i + 1}`}
          />
          <Boton
            type="button"
            variante="fantasma"
            chico
            disabled={lineas.length === 1}
            onClick={() => setLineas(lineas.filter((c) => c !== clave))}
            aria-label={`Quitar componente ${i + 1}`}
          >
            Quitar
          </Boton>
        </div>
      ))}
      {lineas.length < maximo && (
        <Boton type="button" variante="secundario" chico onClick={agregar} className={estilos.agregarKit}>
          Agregar componente
        </Boton>
      )}
    </div>
  );
}
