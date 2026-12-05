import { randomUUID } from "crypto";
import { and, asc, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { kitComponentes, publicaciones, skus } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { acotarPagina, parsearPagina, patronBusquedaLike } from "@/lib/filtros-listado";

export class SkuCodigoDuplicadoError extends Error {
  constructor(codigo: string) {
    super(`Ya existe un SKU con el código "${codigo}" en esta empresa.`);
    this.name = "SkuCodigoDuplicadoError";
  }
}

// Tarea 2.6 — "variantes" se resuelven como SKUs propios agrupados
// por nombreBase (ver comentario en db/schema.ts), no con una tabla
// aparte — más simple, y cada variante queda con su propio código,
// stock e historial reales.
export async function crearSku(
  empresaId: string,
  usuarioId: string,
  datos: { codigo: string; nombre: string; nombreBase?: string }
): Promise<{ id: string }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    try {
      const [fila] = await tx
        .insert(skus)
        .values({ empresaId, codigo: datos.codigo, nombre: datos.nombre, nombreBase: datos.nombreBase })
        .returning({ id: skus.id });
      await registrarAuditoria(tx, {
        empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: "crear_sku",
        entidad: "sku",
        detalle: `Creó el SKU ${datos.codigo} (${datos.nombre}).`,
      });
      return fila;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new SkuCodigoDuplicadoError(datos.codigo);
      }
      throw error;
    }
  });
}

// Lista completa, sin paginar — la usa el <select> de "Elegir SKU…" en
// /panel/sku/sin-vincular (necesita TODO el catálogo para elegir, no
// una página de 25) y lib/panel-kpis.ts. listarSkusFiltrados() (abajo)
// es la versión con búsqueda/filtro/orden/paginación para la tabla de
// /panel/sku — nunca se reemplazó esta por esa, son dos usos distintos.
export async function listarSkus(empresaId: string) {
  // Solo vigentes: un SKU archivado no se ofrece para kits ni para enlazar publicaciones.
  return dbComoEmpresa(empresaId, (tx) =>
    tx.select().from(skus).where(and(eq(skus.empresaId, empresaId), isNull(skus.archivadoEn))).orderBy(asc(skus.codigo))
  );
}

// Issue #128 — UNA sola definición de «vinculada», compartida por el KPI
// de Inicio, /panel/sku/sin-vincular y alertasMaestra. Una publicación
// está vinculada si:
// - tiene sku_id (enlazada al inventario propio, como siempre), O
// - su sku_ml (el SKU del ítem en Mercado Libre) existe en la maestra
//   (costos_sku) de la misma empresa, tenga o no variaciones — aunque las
//   variaciones no traigan SKU propio (decisión de Sharel, 1-dic-2026), O
// - tiene variaciones y TODAS traen SKU y cada uno existe en la maestra.
// «Existe» incluye el combo de una sola base leído sobre el código ENTERO
// (BASEX2 cuenta si está BASEX2 o BASE). No exige costo cargado (eso es
// la alerta «sin costo»). No usa sku_falabella. Así un comercio de
// dropshipping (JCR), sin inventario, no ve todo su catálogo como «sin
// vincular».
//
// El primer brazo prueba el código entero como BASE × N, sin partir por
// guion (parsearComboEntero de lib/sku/combo.ts; X2 a X99 desde el
// 3-dic-2026, antes X[23]): BASE-9X25 vincula si BASE-9 está en la
// maestra. lib/ml/sku-vinculacion.test.ts cruza el SQL con el TS.
//
// Combos de varias partes o X4-X99 (Refs #128, tiendas sin inventario
// como MIT; X10-X99 desde el 3-dic-2026, p. ej. FULBEN5952X25): si el
// código tiene guion o termina en X2-X99, se parte por '-', a cada parte
// se le quita X([2-9]|[1-9][0-9])$ y cuenta si TODAS las bases están
// en la maestra de la misma empresa. Es el mismo parser que
// parsearComboMulti (lib/sku/combo.ts): una parte vacía invalida todo.
// Un código con guion sin ningún sufijo X cuenta solo si todas sus
// partes existen. SQL fijo: el código es siempre una columna o un
// parámetro, nunca texto pegado.
export function skuEnMaestraSql(empresaId: string, codigo: SQL): SQL {
  return sql`(exists (
    select 1 from costos_sku cm
    where cm.empresa_id = ${empresaId}
      and (cm.sku_codigo = ${codigo}
        or (${codigo} ~ '^.+X([2-9]|[1-9][0-9])$' and cm.sku_codigo = regexp_replace(${codigo}, '^(.+)X([2-9]|[1-9][0-9])$', '\\1')))
  ) or (coalesce(${codigo} ~ '(-|X([2-9]|[1-9][0-9])$)', false) and not exists (
    select 1 from unnest(string_to_array(${codigo}, '-')) as parte(p)
    where parte.p = '' or not exists (
      select 1 from costos_sku cb
      where cb.empresa_id = ${empresaId} and cb.sku_codigo = regexp_replace(parte.p, '^(.+)X([2-9]|[1-9][0-9])$', '\\1')
    )
  )))`;
}

function tieneVariacionesSql(): SQL {
  return sql`exists (select 1 from publicaciones_variaciones pv where pv.empresa_id = ${publicaciones.empresaId} and pv.publicacion_id = ${publicaciones.id})`;
}

// Vinculada por la maestra (sin mirar sku_id). Nunca da null: cada rama
// es un exists o un "is not null" explícito, así el NOT de abajo es seguro.
export function vinculadaPorMaestraSql(empresaId: string): SQL {
  return sql`(
    (${publicaciones.skuMl} is not null and ${skuEnMaestraSql(empresaId, sql`${publicaciones.skuMl}`)})
    or (${tieneVariacionesSql()} and not exists (
      select 1 from publicaciones_variaciones pv
      where pv.empresa_id = ${publicaciones.empresaId} and pv.publicacion_id = ${publicaciones.id}
        and (pv.sku is null or not ${skuEnMaestraSql(empresaId, sql`pv.sku`)})
    ))
  )`;
}

// WHERE de «sin vincular»: la negación exacta de la regla de arriba.
export function sinVincularSql(empresaId: string): SQL {
  return and(eq(publicaciones.empresaId, empresaId), isNull(publicaciones.skuId), sql`not ${vinculadaPorMaestraSql(empresaId)}`)!;
}

// Columnas para explicar POR QUÉ una publicación sigue sin vincular.
function columnasMotivo(empresaId: string) {
  const dePublicacion = sql`pv.empresa_id = ${publicaciones.empresaId} and pv.publicacion_id = ${publicaciones.id}`;
  const fuera = sql`pv.sku is not null and not ${skuEnMaestraSql(empresaId, sql`pv.sku`)}`;
  return {
    skuMl: publicaciones.skuMl,
    skuMlSincronizadoTs: publicaciones.skuMlSincronizadoTs,
    ultimoErrorSkuMl: publicaciones.ultimoErrorSkuMl,
    totalVariaciones: sql<number>`(select count(*) from publicaciones_variaciones pv where ${dePublicacion})`.mapWith(Number),
    variacionesSinSku: sql<number>`(select count(*) from publicaciones_variaciones pv where ${dePublicacion} and pv.sku is null)`.mapWith(Number),
    variacionFueraId: sql<string | null>`(select pv.variation_id_externo from publicaciones_variaciones pv where ${dePublicacion} and ${fuera} order by pv.variation_id_externo limit 1)`,
    variacionFueraSku: sql<string | null>`(select pv.sku from publicaciones_variaciones pv where ${dePublicacion} and ${fuera} order by pv.variation_id_externo limit 1)`,
  };
}

export type DatosMotivoSinVincular = {
  skuMl: string | null;
  skuMlSincronizadoTs: Date | null;
  ultimoErrorSkuMl: string | null;
  totalVariaciones: number;
  variacionesSinSku: number;
  variacionFueraId: string | null;
  variacionFueraSku: string | null;
};

// Texto del motivo, en el orden en que se revisa la regla. Función pura.
export function motivoSinVincular(d: DatosMotivoSinVincular): string {
  if (!d.skuMlSincronizadoTs) {
    return d.ultimoErrorSkuMl ? `No se pudo leer el SKU de Mercado Libre (${d.ultimoErrorSkuMl})` : "SKU sin leer de Mercado Libre todavía";
  }
  if (d.totalVariaciones === 0) {
    return d.skuMl ? `SKU ${d.skuMl} no está en la maestra` : "Sin SKU en Mercado Libre";
  }
  if (d.variacionesSinSku > 0) {
    const sinSku = d.variacionesSinSku === 1 ? "1 variación sin SKU en ML" : `${d.variacionesSinSku} variaciones sin SKU en ML`;
    // Con variaciones, el SKU del ítem también vincula: si existe, tampoco está en la maestra.
    if (d.skuMl) return `SKU ${d.skuMl} no está en la maestra y ${sinSku}`;
    return d.variacionesSinSku === 1 ? "1 variación sin SKU en ML" : `${d.variacionesSinSku} variaciones sin SKU en ML`;
  }
  if (d.variacionFueraId && d.variacionFueraSku) {
    return `Variación ${d.variacionFueraId}: SKU ${d.variacionFueraSku} no está en la maestra`;
  }
  return "Sin SKU en Mercado Libre";
}

// Tarea 2.6 — "pantalla publicaciones sin SKU". Lista completa, sin
// paginar — la usa el aviso de /panel/sku ("3 publicación(es) sin SKU
// todavía"). listarPublicacionesSinSkuFiltradas() (abajo) es la versión
// paginada para la tabla de /panel/sku/sin-vincular. Mismo WHERE que el
// conteo (sinVincularSql).
export async function listarPublicacionesSinSku(empresaId: string) {
  return dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ id: publicaciones.id, titulo: publicaciones.titulo, precio: publicaciones.precio, stock: publicaciones.stock })
      .from(publicaciones)
      .where(sinVincularSql(empresaId))
  );
}

// count(*) con EXACTAMENTE el mismo WHERE que las listas, para el KPI de
// Inicio (lib/panel-kpis.ts) y alertasMaestra. lib/ml/sku.test.ts prueba
// que coincide con el largo de la lista.
export async function contarPublicacionesSinSku(empresaId: string): Promise<number> {
  const [{ total }] = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(publicaciones)
      .where(sinVincularSql(empresaId))
  );
  return total;
}

// Issue #128 — aviso secundario (NO entra al KPI de Inicio): publicaciones
// que ya cuentan como vinculadas por la maestra pero no están enlazadas al
// inventario propio (sku_id null). Solo aplica si la empresa lleva
// inventario: sin SKU vigentes devuelve 0.
export async function contarEnMaestraSinInventario(empresaId: string): Promise<number> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [vigente] = await tx
      .select({ id: skus.id })
      .from(skus)
      .where(and(eq(skus.empresaId, empresaId), isNull(skus.archivadoEn)))
      .limit(1);
    if (!vigente) return 0;
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(publicaciones)
      .where(and(eq(publicaciones.empresaId, empresaId), isNull(publicaciones.skuId), vinculadaPorMaestraSql(empresaId)));
    return total;
  });
}

// Issue "tabla completa de SKU" — mismo criterio de lib/filtros-listado.ts
// que ya usan Pedidos/Despachos (búsqueda recortada y con % _ \
// escapados, página entera segura y acotada al total real). Búsqueda
// por código O nombre — los dos únicos campos de texto libre real en
// skus (nunca se inventa un campo que no existe). "Estado" acá es el
// único categórico real de la tabla: esKit (Kit/Simple), no un status
// de Mercado Libre — se expone con el mismo nombre de parámetro
// (?estado=) que las demás tablas por consistencia de URL.
export const TIPOS_SKU_FILTRO = [
  { valor: "kit", etiqueta: "Kit" },
  { valor: "simple", etiqueta: "Simple" },
] as const;

export const ORDENES_SKU_FILTRO = ["codigo_asc", "codigo_desc", "nombre_asc", "nombre_desc"] as const;
export type OrdenSkus = (typeof ORDENES_SKU_FILTRO)[number];

export type FiltroSkus = {
  busqueda?: string; // código o nombre
  estado?: string; // "kit" | "simple"
  orden?: string;
  pagina?: number | string;
};

export type ResultadoSkus = {
  skus: (typeof skus.$inferSelect)[];
  total: number;
  pagina: number;
  totalPaginas: number;
};

const TAMANO_PAGINA_SKU = 25;

export async function listarSkusFiltrados(empresaId: string, filtro: FiltroSkus = {}): Promise<ResultadoSkus> {
  const condiciones = [eq(skus.empresaId, empresaId), isNull(skus.archivadoEn)];

  const patron = patronBusquedaLike(filtro.busqueda);
  const condicionBusqueda = patron ? or(ilike(skus.codigo, patron), ilike(skus.nombre, patron)) : undefined;
  if (condicionBusqueda) condiciones.push(condicionBusqueda);

  if (filtro.estado === "kit") condiciones.push(eq(skus.esKit, true));
  if (filtro.estado === "simple") condiciones.push(eq(skus.esKit, false));

  const ordenValido: OrdenSkus =
    filtro.orden && (ORDENES_SKU_FILTRO as readonly string[]).includes(filtro.orden) ? (filtro.orden as OrdenSkus) : "codigo_asc";
  // Desempate por id en la MISMA dirección que la columna principal —
  // mismo criterio que lib/ml/pedidos.ts y lib/ml/despachos.ts.
  const descendente = ordenValido.endsWith("_desc");
  const ordenId = descendente ? desc(skus.id) : asc(skus.id);
  const columnaOrden = ordenValido.startsWith("nombre")
    ? descendente
      ? desc(skus.nombre)
      : asc(skus.nombre)
    : descendente
      ? desc(skus.codigo)
      : asc(skus.codigo);

  const paginaPedida = parsearPagina(filtro.pagina);

  return dbComoEmpresa(empresaId, async (tx) => {
    const condicion = and(...condiciones);

    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(skus)
      .where(condicion);
    const totalPaginas = Math.max(1, Math.ceil(total / TAMANO_PAGINA_SKU));
    const pagina = acotarPagina(paginaPedida, totalPaginas);

    const filas = await tx
      .select()
      .from(skus)
      .where(condicion)
      .orderBy(columnaOrden, ordenId)
      .limit(TAMANO_PAGINA_SKU)
      .offset((pagina - 1) * TAMANO_PAGINA_SKU);

    return { skus: filas, total, pagina, totalPaginas };
  });
}

// Issue "tabla completa de SKU" — misma validación compartida, ahora
// sobre publicaciones sin SKU (el alcance de siempre: empresaId +
// skuId IS NULL, igual que listarPublicacionesSinSku). Búsqueda por
// título O por el id de publicación de Mercado Libre
// (publicacionIdExterno) — "comprador" no existe en esta tabla, igual
// que en pedidos. Sin filtro de "estado": no hay ningún campo
// categórico real en publicaciones aparte de skuId (que acá siempre es
// null por definición de la pantalla) — se documenta la ausencia en
// vez de inventar uno.
export const ORDENES_SIN_VINCULAR_FILTRO = ["importado_desc", "importado_asc", "titulo_asc", "titulo_desc"] as const;
export type OrdenSinVincular = (typeof ORDENES_SIN_VINCULAR_FILTRO)[number];

export type FiltroSinVincular = {
  busqueda?: string; // título o id de publicación de ML
  orden?: string;
  pagina?: number | string;
};

export type PublicacionSinSku = { id: string; titulo: string; precio: string; stock: number; publicacionIdExterno: string; motivo: string };

export type ResultadoSinVincular = {
  publicaciones: PublicacionSinSku[];
  total: number;
  pagina: number;
  totalPaginas: number;
};

const TAMANO_PAGINA_SIN_VINCULAR = 25;

export async function listarPublicacionesSinSkuFiltradas(empresaId: string, filtro: FiltroSinVincular = {}): Promise<ResultadoSinVincular> {
  const condiciones: SQL[] = [sinVincularSql(empresaId)];

  const patron = patronBusquedaLike(filtro.busqueda);
  const condicionBusqueda = patron ? or(ilike(publicaciones.titulo, patron), ilike(publicaciones.publicacionIdExterno, patron)) : undefined;
  if (condicionBusqueda) condiciones.push(condicionBusqueda);

  const ordenValido: OrdenSinVincular =
    filtro.orden && (ORDENES_SIN_VINCULAR_FILTRO as readonly string[]).includes(filtro.orden) ? (filtro.orden as OrdenSinVincular) : "importado_desc";
  const descendente = ordenValido.endsWith("_desc");
  const ordenId = descendente ? desc(publicaciones.id) : asc(publicaciones.id);
  const columnaOrden = ordenValido.startsWith("titulo")
    ? descendente
      ? desc(publicaciones.titulo)
      : asc(publicaciones.titulo)
    : descendente
      ? desc(publicaciones.importadoTs)
      : asc(publicaciones.importadoTs);

  const paginaPedida = parsearPagina(filtro.pagina);

  return dbComoEmpresa(empresaId, async (tx) => {
    const condicion = and(...condiciones);

    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(publicaciones)
      .where(condicion);
    const totalPaginas = Math.max(1, Math.ceil(total / TAMANO_PAGINA_SIN_VINCULAR));
    const pagina = acotarPagina(paginaPedida, totalPaginas);

    const filas = await tx
      .select({
        id: publicaciones.id,
        titulo: publicaciones.titulo,
        precio: publicaciones.precio,
        stock: publicaciones.stock,
        publicacionIdExterno: publicaciones.publicacionIdExterno,
        ...columnasMotivo(empresaId),
      })
      .from(publicaciones)
      .where(condicion)
      .orderBy(columnaOrden, ordenId)
      .limit(TAMANO_PAGINA_SIN_VINCULAR)
      .offset((pagina - 1) * TAMANO_PAGINA_SIN_VINCULAR);

    return {
      publicaciones: filas.map(({ id, titulo, precio, stock, publicacionIdExterno, ...datos }) => ({
        id,
        titulo,
        precio,
        stock,
        publicacionIdExterno,
        motivo: motivoSinVincular(datos),
      })),
      total,
      pagina,
      totalPaginas,
    };
  });
}

// Enlaza una publicación a un SKU ya existente de esta empresa (RLS
// garantiza que nunca se pueda enlazar un SKU de otra empresa, aunque
// alguien manipule el formulario). Reenlazar una publicación que ya
// tenía SKU queda registrado en auditoría — es el "historial de
// cambios" que pide la tarea, reusando el mecanismo ya construido en
// la tarea 1.9 en vez de una tabla aparte solo para esto.
export async function vincularPublicacionASku(empresaId: string, usuarioId: string, publicacionId: string, skuId: string): Promise<void> {
  await dbComoEmpresa(empresaId, (tx) => vincularPublicacionASkuEnTx(tx, empresaId, usuarioId, publicacionId, skuId));
}

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

// Issue #128 — el cuerpo de vincularPublicacionASku dentro de una
// transacción ya abierta: «Vincular combos» (lib/ml/sku-combo.ts) crea
// el kit y enlaza en la MISMA transacción. Misma regla y misma auditoría.
export async function vincularPublicacionASkuEnTx(tx: Tx, empresaId: string, usuarioId: string, publicacionId: string, skuId: string): Promise<void> {
  const [sku] = await tx.select({ codigo: skus.codigo }).from(skus).where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuId)));
  if (!sku) throw new Error("Ese SKU no existe en esta empresa.");

  await tx.update(publicaciones).set({ skuId }).where(and(eq(publicaciones.empresaId, empresaId), eq(publicaciones.id, publicacionId)));
  await registrarAuditoria(tx, {
    empresaId,
    usuarioId,
    actorTipo: "persona",
    accion: "vincular_sku",
    entidad: "publicacion",
    detalle: `Enlazó la publicación con el SKU ${sku.codigo}.`,
  });
}

export class KitSeContieneASiMismoError extends Error {
  constructor() {
    super("Un kit no puede contener su propio SKU como componente.");
    this.name = "KitSeContieneASiMismoError";
  }
}

// Tarea 2.6 — "kits". Convierte un SKU existente en kit y le define
// sus componentes de una vez (reemplaza los que tuviera antes, si
// los tenía — más simple que ir agregando/quitando uno por uno).
export async function definirKit(
  empresaId: string,
  usuarioId: string,
  skuKitId: string,
  componentes: { skuComponenteId: string; cantidad: number }[]
): Promise<void> {
  if (componentes.some((c) => c.skuComponenteId === skuKitId)) {
    throw new KitSeContieneASiMismoError();
  }

  await dbComoEmpresa(empresaId, (tx) => definirKitEnTx(tx, empresaId, usuarioId, skuKitId, componentes));
}

// Issue #128 — el cuerpo de definirKit dentro de una transacción ya
// abierta (lo usa «Vincular combos»). Repite la validación para que
// quien llame directo no se la salte.
export async function definirKitEnTx(
  tx: Tx,
  empresaId: string,
  usuarioId: string,
  skuKitId: string,
  componentes: { skuComponenteId: string; cantidad: number }[]
): Promise<void> {
  if (componentes.some((c) => c.skuComponenteId === skuKitId)) {
    throw new KitSeContieneASiMismoError();
  }
  await tx.update(skus).set({ esKit: true }).where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuKitId)));
  await tx.delete(kitComponentes).where(and(eq(kitComponentes.empresaId, empresaId), eq(kitComponentes.skuKitId, skuKitId)));
  if (componentes.length > 0) {
    await tx.insert(kitComponentes).values(
      componentes.map((c) => ({ id: randomUUID(), empresaId, skuKitId, skuComponenteId: c.skuComponenteId, cantidad: c.cantidad }))
    );
  }
  await registrarAuditoria(tx, {
    empresaId,
    usuarioId,
    actorTipo: "persona",
    accion: "definir_kit",
    entidad: "sku",
    detalle: `Definió un kit con ${componentes.length} componente(s).`,
  });
}
