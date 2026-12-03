"use client";

import { useRouter } from "next/navigation";
import { Boton, BotonLink } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import styles from "./crear/page.module.css";

type Opcion = { valor: string; etiqueta: string };

// Refs #280 — filtros de «SKUs creados». Antes era un GET nativo: el
// navegador recargaba /panel/sku?q=… y la página saltaba al encabezado.
// Ahora arma la MISMA query (q, tipo, orden, archivados=1; sin pagina =
// página 1) y navega con { scroll: false }: la URL se puede compartir
// igual que antes y la persona se queda en la zona del filtro.
export function FiltrosSku({
  ruta,
  q,
  tipo,
  orden,
  ordenPorDefecto,
  archivados,
  tipos,
  ordenes,
  largoMaximo,
  rutaLimpiar,
  hayFiltros,
}: {
  ruta: string;
  q: string;
  tipo: string;
  orden: string;
  ordenPorDefecto: string;
  archivados: boolean;
  tipos: Opcion[];
  ordenes: Opcion[];
  largoMaximo: number;
  rutaLimpiar: string;
  hayFiltros: boolean;
}) {
  const router = useRouter();

  function alFiltrar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const datos = new FormData(evento.currentTarget);
    const parametros = new URLSearchParams();
    const texto = String(datos.get("q") ?? "").trim();
    if (texto) parametros.set("q", texto);
    const tipoElegido = String(datos.get("tipo") ?? "");
    if (tipoElegido) parametros.set("tipo", tipoElegido);
    const ordenElegido = String(datos.get("orden") ?? "");
    if (ordenElegido && ordenElegido !== ordenPorDefecto) parametros.set("orden", ordenElegido);
    if (archivados) parametros.set("archivados", "1");
    const consulta = parametros.toString();
    router.push(consulta ? `${ruta}?${consulta}` : ruta, { scroll: false });
  }

  return (
    // action/method quedan por si el JavaScript aún no cargó: el GET de siempre.
    <form method="get" action={ruta} className={styles.filtros} onSubmit={alFiltrar}>
      {archivados && <input type="hidden" name="archivados" value="1" />}
      <Campo etiqueta="Buscar por código o nombre">
        <input type="search" name="q" defaultValue={q} maxLength={largoMaximo} className="zx-control" />
      </Campo>
      <Campo etiqueta="Tipo">
        <select name="tipo" defaultValue={tipo} className="zx-control">
          <option value="">Todos</option>
          {tipos.map((t) => (
            <option key={t.valor} value={t.valor}>
              {t.etiqueta}
            </option>
          ))}
        </select>
      </Campo>
      <Campo etiqueta="Ordenar por">
        <select name="orden" defaultValue={orden} className="zx-control">
          {ordenes.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </select>
      </Campo>
      <div className={styles.accionesFiltro}>
        <Boton type="submit" variante="secundario">
          Filtrar
        </Boton>
        {hayFiltros && (
          <BotonLink href={rutaLimpiar} variante="fantasma" scroll={false}>
            Limpiar
          </BotonLink>
        )}
      </div>
    </form>
  );
}
