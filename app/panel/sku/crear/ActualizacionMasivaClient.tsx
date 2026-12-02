"use client";

import { useState } from "react";
import { BarraCarga } from "@/components/marco/BarraCarga";
import { Boton, clasesBoton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { mostrarMonto } from "@/lib/finanzas/montos";
import { etiquetaCategoria } from "@/lib/inventario/categorias-foto-producto";
import { confirmarActualizacionMasivaAction, previsualizarActualizacionMasivaAction, type EstadoActualizacionMasiva } from "./actions";
import styles from "./page.module.css";

type Props = { puedeCambiarCostos: boolean; totalVigentes: number; totalArchivados: number };

// Mismo tamaño de parte que la ruta de descarga (TAMANO_PARTE_DESCARGA).
const TAMANO_PARTE = 1000;
const LARGO_VISIBLE = 40;

// Para la columna «Cambios»: montos con $, categoría con su etiqueta y
// textos largos (la foto) acortados.
function valorVisible(campo: string, valor: string | null): string {
  if (valor === null || valor === "") return "—";
  if (campo === "costo" || campo === "precioVenta") return mostrarMonto(valor);
  if (campo === "categoria") return etiquetaCategoria(valor) ?? valor;
  return valor.length > LARGO_VISIBLE ? `${valor.slice(0, LARGO_VISIBLE)}…` : valor;
}

function enlacesDescarga(total: number, base: string): { etiqueta: string; href: string }[] {
  const partes = Math.ceil(total / TAMANO_PARTE);
  if (partes <= 1) return [{ etiqueta: "", href: base }];
  const separador = base.includes("?") ? "&" : "?";
  return Array.from({ length: partes }, (_, i) => ({ etiqueta: `Parte ${i + 1}`, href: `${base}${separador}parte=${i + 1}` }));
}

// Issue #280 — «Actualización masiva»: mismo flujo que CargaMasivaClient
// (inicial → revisar → confirmado). Al confirmar se reenvía el MISMO
// archivo: el servidor lo vuelve a leer y validar desde cero.
export function ActualizacionMasivaClient({ puedeCambiarCostos, totalVigentes, totalArchivados }: Props) {
  const [estado, setEstado] = useState<EstadoActualizacionMasiva>({ paso: "inicial" });
  const [archivo, setArchivo] = useState<File | null>(null);
  const [cargando, setCargando] = useState(false);
  const [actualizando, setActualizando] = useState(false);

  function datosDe(a: File): FormData {
    const datos = new FormData();
    datos.set("archivo", a);
    return datos;
  }

  async function alPrevisualizar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const elegido = new FormData(evento.currentTarget).get("archivo");
    if (!(elegido instanceof File) || elegido.size === 0) {
      setEstado({ paso: "error", mensaje: "Elige un archivo .csv o .xlsx." });
      return;
    }
    setArchivo(elegido);
    setActualizando(false);
    setCargando(true);
    try {
      setEstado(await previsualizarActualizacionMasivaAction(datosDe(elegido)));
    } finally {
      setCargando(false);
    }
  }

  async function alConfirmar() {
    if (estado.paso !== "revisar" || !archivo) return;
    setActualizando(true);
    setCargando(true);
    try {
      setEstado(await confirmarActualizacionMasivaAction(datosDe(archivo)));
    } finally {
      setCargando(false);
    }
  }

  const barra = (
    <BarraCarga estado={cargando ? "cargando" : "inactiva"} titulo={actualizando ? "Actualizando productos…" : "Revisando el archivo…"} avance={null} sticky={false} />
  );

  if (estado.paso === "confirmado") {
    const { actualizados, sinCambios, omitidos } = estado.resultado;
    return (
      <div className={styles.pila}>
        <p className={styles.resumen}>
          Listo: <strong>{actualizados}</strong> productos actualizados, <strong>{sinCambios}</strong> sin cambios, <strong>{omitidos}</strong> omitidos por
          error.
        </p>
        <div className={styles.acciones}>
          <Boton type="button" onClick={() => setEstado({ paso: "inicial" })}>
            Hacer otra actualización
          </Boton>
        </div>
      </div>
    );
  }

  if (estado.paso === "revisar") {
    const { lineas, resumen, columnasIgnoradas, avisos } = estado.vista;
    return (
      <div className={styles.pila}>
        <p className={styles.resumen}>
          <strong>{resumen.aCambiar}</strong> cambian · <strong>{resumen.sinCambios}</strong> sin cambios · <strong>{resumen.conError}</strong> con error
        </p>
        {avisos.map((a) => (
          <p key={a} className={styles.detalle}>
            {a}
          </p>
        ))}
        {columnasIgnoradas.length > 0 && <p className={styles.detalle}>Columnas que no se leen (se ignoran): {columnasIgnoradas.join(", ")}.</p>}
        {resumen.archivados > 0 && (
          <p className={styles.detalle}>
            {resumen.archivados === 1 ? "1 SKU está archivado" : `${resumen.archivados} SKU están archivados`}: se actualizan igual y siguen archivados.
          </p>
        )}
        <Tabla encabezados={["Línea", "SKU", "Producto", "Cambios", "Estado"]} scroll>
          {lineas.map((l) => (
            <FilaTabla key={l.numeroLinea}>
              <CeldaTabla>{l.numeroLinea}</CeldaTabla>
              <CeldaTabla>{l.sku ? <strong>{l.sku}</strong> : "—"}</CeldaTabla>
              <CeldaTabla>{l.nombreActual ?? "—"}</CeldaTabla>
              <CeldaTabla>
                {l.cambios.length === 0
                  ? "—"
                  : l.cambios.map((c) => (
                      <span key={c.campo} className={styles.lineaCambio}>
                        {c.etiqueta}: {valorVisible(c.campo, c.antes)} → {valorVisible(c.campo, c.despues)}
                      </span>
                    ))}
              </CeldaTabla>
              <CeldaTabla>
                {l.estado === "cambia" && <Chip estado="exito">Cambia</Chip>}
                {l.estado === "sin_cambios" && <Chip estado="neutro">Sin cambios</Chip>}
                {l.estado === "error" && <Chip estado="peligro">Error</Chip>}{" "}
                {l.archivado && l.estado !== "error" && (
                  <Chip estado="aviso" title="Este SKU está archivado: se actualiza igual y sigue archivado.">
                    Archivado
                  </Chip>
                )}
                {l.estado === "error" && <span className={styles.motivo}>{l.motivos.join(" ")}</span>}
              </CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
        {barra}
        {resumen.aCambiar === 0 ? (
          <>
            <EstadoVacio>No hay nada que actualizar: todas las filas están sin cambios o con error.</EstadoVacio>
            <div className={styles.acciones}>
              <Boton type="button" variante="fantasma" onClick={() => setEstado({ paso: "inicial" })}>
                Volver
              </Boton>
            </div>
          </>
        ) : (
          <>
            {resumen.conError > 0 && (
              <p className={styles.advertencia}>
                Se actualizarán {resumen.aCambiar} y se omitirán {resumen.conError} con error.
              </p>
            )}
            <div className={styles.acciones}>
              <Boton type="button" onClick={alConfirmar} disabled={cargando}>
                {cargando ? "Actualizando…" : `Confirmar y actualizar (${resumen.aCambiar})`}
              </Boton>
              <Boton type="button" variante="fantasma" onClick={() => setEstado({ paso: "inicial" })} disabled={cargando}>
                Cambiar el archivo
              </Boton>
            </div>
          </>
        )}
      </div>
    );
  }

  const descargas = enlacesDescarga(totalVigentes, "/api/sku/exportar-para-editar");
  const descargasArchivados = totalArchivados > 0 ? enlacesDescarga(totalArchivados, "/api/sku/exportar-para-editar?archivados=1") : [];
  return (
    <form onSubmit={alPrevisualizar} className={styles.pila}>
      {estado.paso === "error" && <p className={styles.error}>{estado.mensaje}</p>}
      <p className={styles.detalle}>
        Actualiza productos que ya existen desde un Excel o CSV: busca cada fila por su SKU y cambia solo las columnas que vengan llenas. Celda
        vacía = no cambia. El SKU y el stock nunca se cambian desde acá, y no se pueden borrar datos en masa (quitar una categoría o una foto se hace
        uno por uno en «Editar»).
      </p>
      <p className={styles.detalle}>
        Columnas: <code>sku</code> (obligatoria), <code>nombre</code>, <code>producto_base</code>, <code>categoria</code>, <code>costo</code>,{" "}
        <code>precio</code> y <code>foto</code>. Encabezado en la primera fila. Hasta 1000 productos por archivo. Lo más fácil: descarga tus
        productos, edítalos y vuelve a subir el mismo archivo.
      </p>
      {!puedeCambiarCostos && <p className={styles.detalle}>Tu rol no puede cambiar costo ni precio: esas columnas se ignoran.</p>}
      <Campo etiqueta="Archivo (.csv o .xlsx)">
        <input type="file" name="archivo" accept=".csv,.xlsx" className="zx-control" />
      </Campo>
      {barra}
      <div className={styles.acciones}>
        <Boton type="submit" disabled={cargando}>
          {cargando ? "Revisando…" : "Ver vista previa"}
        </Boton>
        {/* <a> normal (no Link): es una descarga, no una navegación. */}
        {descargas.map((d) => (
          <a key={d.href} href={d.href} download className={clasesBoton("secundario", true)}>
            {d.etiqueta ? `Descargar productos para editar · ${d.etiqueta}` : "Descargar productos para editar"}
          </a>
        ))}
      </div>
      {descargas.length > 1 && (
        <p className={styles.detalle}>Tienes {totalVigentes.toLocaleString("es-CO")} productos: descarga por partes de 1000.</p>
      )}
      {descargasArchivados.length > 0 && (
        <div className={styles.acciones}>
          {descargasArchivados.map((d) => (
            <a key={d.href} href={d.href} download className={styles.enlace}>
              {d.etiqueta ? `Descargar archivados · ${d.etiqueta}` : "Descargar archivados"}
            </a>
          ))}
        </div>
      )}
    </form>
  );
}
