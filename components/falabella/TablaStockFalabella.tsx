"use client";

import { useMemo, useState } from "react";
import type { FilaPanelStockFalabella } from "@/lib/falabella/panel-stock";
import type { EstadoStock, ViaCruce } from "@/lib/falabella/cruce";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { FotoConZoom } from "@/components/marco/FotoConZoom";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip, type EstadoChip } from "@/components/marco/Chip";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import styles from "@/app/panel/inventario/inventario.module.css";

// Panel «Publicado vs stock» de Falabella (2-dic-2026, Refs #847). Filtros
// en el cliente sobre las filas que ya trajo el loader, con el mismo patrón
// que TablaStockConvenio. Solo lectura: no hay ningún botón que envíe stock
// a Falabella.

export const CUENTA_TODAS = "todas";
export const ESTADO_TODOS = "todos";

// Lista blanca de estados que se pueden elegir en el filtro.
export const OPCIONES_ESTADO: { valor: string; etiqueta: string }[] = [
  { valor: ESTADO_TODOS, etiqueta: "Todos" },
  { valor: "sin_stock", etiqueta: "Sin stock" },
  { valor: "bajo", etiqueta: "Bajo el mínimo" },
  { valor: "sin_cruce", etiqueta: "Sin cruce" },
  { valor: "desfase", etiqueta: "Desfase" },
  { valor: "ok", etiqueta: "OK" },
];

const ESTADO_STOCK: Record<EstadoStock, { etiqueta: string; chip: EstadoChip }> = {
  sin_stock: { etiqueta: "Sin stock", chip: "peligro" },
  bajo: { etiqueta: "Bajo el mínimo", chip: "advertencia" },
  sin_cruce: { etiqueta: "Sin cruce", chip: "aviso" },
  desfase: { etiqueta: "Desfase", chip: "advertencia" },
  ok: { etiqueta: "OK", chip: "exito" },
  inactivo: { etiqueta: "Inactivo", chip: "neutro" },
};

const ESTADO_FALABELLA: Record<string, { etiqueta: string; chip: EstadoChip }> = {
  active: { etiqueta: "Activo", chip: "exito" },
  inactive: { etiqueta: "Inactivo", chip: "neutro" },
  deleted: { etiqueta: "Eliminado", chip: "neutro" },
  desconocido: { etiqueta: "Desconocido", chip: "aviso" },
};

const VIA: Record<ViaCruce, string> = {
  exacto: "código exacto",
  alias: "alias de Falabella",
  combo: "combo",
  inventario: "inventario",
  sin_cruce: "",
};

export type FiltroStockFalabella = { texto: string; cuentaId: string; estado: string; soloActivos: boolean };

// Sin mayúsculas ni tildes: «laser» encuentra «Láser».
function normalizar(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

export function filtrarStockFalabella(filas: FilaPanelStockFalabella[], f: FiltroStockFalabella): FilaPanelStockFalabella[] {
  const texto = normalizar(f.texto);
  return filas.filter(
    (fila) =>
      (f.cuentaId === CUENTA_TODAS || fila.cuentaId === f.cuentaId) &&
      (f.estado === ESTADO_TODOS || fila.estado === f.estado) &&
      (!f.soloActivos || fila.estadoVenta === "active") &&
      (texto === "" ||
        normalizar(fila.skuVendedor).includes(texto) ||
        normalizar(fila.nombre ?? "").includes(texto) ||
        normalizar(fila.codigoMaestra ?? "").includes(texto))
  );
}

export function haceCuanto(iso: string, ahora: number): string {
  const min = Math.max(0, Math.floor((ahora - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const horas = Math.floor(min / 60);
  if (horas < 24) return `hace ${horas} h`;
  return `hace ${Math.floor(horas / 24)} d`;
}

const numero = (n: number | null) => (n === null ? "—" : n.toLocaleString("es-CO"));

export function TablaStockFalabella({
  filas,
  cuentas,
  ahora,
}: {
  filas: FilaPanelStockFalabella[];
  cuentas: { id: string; nickname: string }[];
  // Viene del servidor: así «visto hace» no cambia entre el render del
  // servidor y el del navegador.
  ahora: number;
}) {
  const [texto, setTexto] = useState("");
  const [cuentaId, setCuentaId] = useState(CUENTA_TODAS);
  const [estado, setEstado] = useState(ESTADO_TODOS);
  const [soloActivos, setSoloActivos] = useState(true);

  const visibles = useMemo(() => filtrarStockFalabella(filas, { texto, cuentaId, estado, soloActivos }), [filas, texto, cuentaId, estado, soloActivos]);
  const nombreCuenta = useMemo(() => new Map(cuentas.map((c) => [c.id, c.nickname])), [cuentas]);

  return (
    <>
      <div className={styles.filtros} role="search" aria-label="Filtrar publicado vs stock de Falabella">
        <Campo etiqueta="Buscar">
          <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="SKU o nombre" maxLength={80} className={`zx-control ${styles.campoBusqueda}`} />
        </Campo>
        {cuentas.length > 1 && (
          <Campo etiqueta="Cuenta">
            <select value={cuentaId} onChange={(e) => setCuentaId(e.target.value)} className="zx-control">
              <option value={CUENTA_TODAS}>Todas</option>
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nickname}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <Campo etiqueta="Estado">
          <select
            value={estado}
            onChange={(e) => setEstado(OPCIONES_ESTADO.some((o) => o.valor === e.target.value) ? e.target.value : ESTADO_TODOS)}
            className="zx-control"
          >
            {OPCIONES_ESTADO.map((o) => (
              <option key={o.valor} value={o.valor}>
                {o.etiqueta}
              </option>
            ))}
          </select>
        </Campo>
        <div className={styles.accionesFiltro}>
          <Boton type="button" variante={soloActivos ? "primario" : "secundario"} aria-pressed={soloActivos} onClick={() => setSoloActivos((v) => !v)}>
            Solo activos
          </Boton>{" "}
          <span className={styles.detalle} aria-live="polite">
            {visibles.length} de {filas.length} SKU
          </span>
        </div>
      </div>

      {visibles.length === 0 ? (
        <EstadoVacio>Ningún SKU coincide con el filtro.</EstadoVacio>
      ) : (
        <Tabla
          scroll
          encabezados={[
            "Foto",
            "SKU de Falabella",
            "Producto",
            "SKU de la maestra",
            "En Falabella",
            { clave: "stock-falabella", contenido: "Stock Falabella", numerica: true },
            { clave: "stock-propio", contenido: "Stock propio", numerica: true },
            { clave: "stock-convenio", contenido: "Stock convenio", numerica: true },
            { clave: "diferencia", contenido: "Diferencia", numerica: true },
            "Estado",
            "Visto",
          ]}
        >
          {visibles.map((f) => {
            const ef = ESTADO_FALABELLA[f.estadoVenta] ?? ESTADO_FALABELLA.desconocido;
            const es = ESTADO_STOCK[f.estado];
            return (
              <FilaTabla key={f.id}>
                <CeldaTabla>
                  {f.imagenUrl ? (
                    <FotoConZoom src={f.imagenUrl} alt={f.nombre ?? f.skuVendedor} claseMiniatura={styles.miniatura} />
                  ) : (
                    <div className={`${styles.miniatura} ${styles.miniaturaVacia} ${styles.detalle}`}>Sin foto</div>
                  )}
                </CeldaTabla>
                <CeldaTabla>
                  <SkuCopiable sku={f.skuVendedor} />
                  {cuentas.length > 1 && <span className={styles.detalle}> · {nombreCuenta.get(f.cuentaId) ?? ""}</span>}
                </CeldaTabla>
                <CeldaTabla>{f.nombre ?? <span className={styles.detalle}>Sin nombre</span>}</CeldaTabla>
                <CeldaTabla>
                  {f.codigoMaestra ? (
                    <>
                      {f.codigoMaestra}
                      <span className={styles.detalle}>
                        {" "}
                        · {VIA[f.via]}
                        {f.multiplicador > 1 ? ` X${f.multiplicador}` : ""}
                      </span>
                    </>
                  ) : (
                    <span className={styles.detalle}>Sin cruce</span>
                  )}
                </CeldaTabla>
                <CeldaTabla>
                  <Chip estado={ef.chip}>{ef.etiqueta}</Chip>
                </CeldaTabla>
                <CeldaTabla numerica>{numero(f.stockFalabella)}</CeldaTabla>
                <CeldaTabla numerica>{numero(f.stockPropio)}</CeldaTabla>
                <CeldaTabla numerica>{numero(f.stockConvenio)}</CeldaTabla>
                <CeldaTabla numerica>{f.diferencia === null ? "—" : f.diferencia > 0 ? `+${numero(f.diferencia)}` : numero(f.diferencia)}</CeldaTabla>
                <CeldaTabla>
                  <Chip estado={es.chip}>{es.etiqueta}</Chip>
                </CeldaTabla>
                <CeldaTabla>
                  <span className={styles.detalle}>{haceCuanto(f.vistoTs, ahora)}</span>
                </CeldaTabla>
              </FilaTabla>
            );
          })}
        </Tabla>
      )}
    </>
  );
}
