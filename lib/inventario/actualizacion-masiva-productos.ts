import { randomUUID } from "crypto";
import { and, asc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, skus } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { patronBusquedaLike } from "@/lib/filtros-listado";
import { leerMonto, textoDeCelda, type Celda, type FilaArchivo } from "@/lib/importar-archivo";
import { normalizarSkuCodigo } from "@/lib/sku-normalizar";
import { ALIAS, MAXIMO_PRODUCTOS_CARGA_MASIVA, normalizarEncabezado } from "@/lib/inventario/carga-masiva-productos";
import { validarNombreBase, validarNombreProducto } from "@/lib/inventario/crear-producto";
import { etiquetaCategoria, validarCategoria, validarFotoUrl } from "@/lib/inventario/categorias-foto-producto";

// Issue #280 — «Actualización masiva» de /panel/sku: subir un .xlsx o
// .csv con la columna sku y las columnas a cambiar, y actualizar
// productos que YA existen (caso «no tenía la categoría al crearlos»).
// Reglas: celda vacía = no cambia (nunca borra), SKU que no existe =
// error de la fila (nunca crea), el código del SKU nunca cambia y el
// stock NUNCA se toca: este módulo no importa nada del kardex ni de
// saldos por bodega (un test lo revisa). Sin migración: solo skus y
// costos_sku.

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

// Orden de la descarga «para editar» y de la ayuda de la pantalla.
export const COLUMNAS_ACTUALIZACION = ["sku", "nombre", "producto_base", "categoria", "costo", "precio", "foto"] as const;
export type ColumnaActualizacion = (typeof COLUMNAS_ACTUALIZACION)[number];

const TAMANO_LOTE_CONSULTA = 1000;
export const TAMANO_PARTE_DESCARGA = 1000;

export const AVISO_STOCK_IGNORADO = "El stock no se cambia desde acá: solo se mueve con el kardex (ingresos, salidas, ajustes).";
export const AVISO_SIN_PERMISO_COSTOS = "Tu rol no puede cambiar costo ni precio: esas columnas se ignoran.";

export class ActualizacionInvalidaError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ActualizacionInvalidaError";
  }
}

// Los mismos alias de la carga masiva (sku/codigo, precio_venta, foto_url…)
// más los de producto base. Los que en la carga masiva son stock acá se
// marcan "stock": se ignoran con un aviso propio.
const ALIAS_ACTUALIZACION: Record<string, ColumnaActualizacion | "stock"> = {
  ...Object.fromEntries(Object.entries(ALIAS).map(([alias, columna]) => [alias, columna === "stock" ? "stock" : columna])),
  producto_base: "producto_base",
  nombre_base: "producto_base",
};

// ---------- Parser puro ----------

export type CambiosLeidos = {
  nombre?: string;
  nombreBase?: string;
  categoria?: string; // valor de la lista (sin tilde)
  fotoUrl?: string;
  costo?: string; // monto ya leído, ej. "2500.5"
  precio?: string;
};

export type LineaActualizacion = {
  numeroLinea: number;
  sku: string; // normalizado (o el texto original si no se pudo leer)
  cambios: CambiosLeidos; // solo las celdas LLENAS y válidas
  motivos: string[];
};

export type ResultadoParseoActualizacion = {
  lineas: LineaActualizacion[];
  columnasIgnoradas: string[];
  avisos: string[];
  rechazo: string | null;
};

const VACIA: Celda = { tipo: "vacia" };

function filaVacia(fila: FilaArchivo): boolean {
  return fila.celdas.every((c) => textoDeCelda(c) === "");
}

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : "Valor inválido.";
}

export function parsearActualizacionMasiva(entrada: FilaArchivo[], opciones: { puedeCambiarCostos: boolean }): ResultadoParseoActualizacion {
  const vacio: ResultadoParseoActualizacion = { lineas: [], columnasIgnoradas: [], avisos: [], rechazo: null };
  const conDatos = entrada.filter((f) => !filaVacia(f));
  if (conDatos.length === 0) return { ...vacio, rechazo: "No hay ninguna línea para actualizar." };

  // Encabezado OBLIGATORIO: la primera línea con datos.
  const posiciones = new Map<ColumnaActualizacion, number>();
  const columnasIgnoradas: string[] = [];
  let traeStock = false;
  conDatos[0].celdas.forEach((c, i) => {
    const texto = textoDeCelda(c);
    if (!texto) return;
    const columna = ALIAS_ACTUALIZACION[normalizarEncabezado(texto)];
    if (columna === "stock") traeStock = true;
    else if (columna && !posiciones.has(columna)) posiciones.set(columna, i);
    else columnasIgnoradas.push(texto);
  });

  const avisos: string[] = [];
  if (traeStock) avisos.push(AVISO_STOCK_IGNORADO);
  const traeCostos = posiciones.has("costo") || posiciones.has("precio");
  if (traeCostos && !opciones.puedeCambiarCostos) {
    avisos.push(AVISO_SIN_PERMISO_COSTOS);
    posiciones.delete("costo");
    posiciones.delete("precio");
  }

  if (!posiciones.has("sku")) return { ...vacio, columnasIgnoradas, avisos, rechazo: "Falta la columna sku." };
  const editables = [...posiciones.keys()].filter((c) => c !== "sku");
  if (editables.length === 0) {
    return {
      ...vacio,
      columnasIgnoradas,
      avisos,
      rechazo:
        traeCostos && !opciones.puedeCambiarCostos
          ? "Tu rol no puede cambiar costo ni precio, y el archivo no trae otra columna para actualizar (nombre, producto_base, categoria o foto)."
          : "El archivo no trae ninguna columna para actualizar (nombre, producto_base, categoria, foto, costo o precio).",
    };
  }

  const datos = conDatos.slice(1);
  if (datos.length === 0) return { ...vacio, columnasIgnoradas, avisos, rechazo: "Solo llegó el encabezado: no hay productos para actualizar." };
  if (datos.length > MAXIMO_PRODUCTOS_CARGA_MASIVA) {
    return {
      ...vacio,
      columnasIgnoradas,
      avisos,
      rechazo: `La carga tiene ${datos.length} productos y el máximo es ${MAXIMO_PRODUCTOS_CARGA_MASIVA} por carga: pártela en varias.`,
    };
  }

  const celda = (f: FilaArchivo, columna: ColumnaActualizacion): Celda => {
    const i = posiciones.get(columna);
    return i === undefined ? VACIA : (f.celdas[i] ?? VACIA);
  };

  const vistos = new Set<string>();
  const lineas: LineaActualizacion[] = [];
  for (const f of datos) {
    const motivos: string[] = [];
    const cambios: CambiosLeidos = {};

    const skuTexto = textoDeCelda(celda(f, "sku"));
    let sku = skuTexto;
    if (!skuTexto) {
      motivos.push("Falta el SKU.");
    } else {
      // normalizarSkuCodigo (no validarCodigoManual): un SKU viejo
      // importado de Mercado Libre puede traer caracteres que el alta
      // manual ya no acepta, y aun así tiene que poder actualizarse.
      sku = normalizarSkuCodigo(skuTexto);
      if (vistos.has(sku)) motivos.push(`El SKU "${sku}" está repetido en este archivo.`);
      vistos.add(sku);
    }

    // Celda vacía = no cambia: solo se lee lo que viene lleno.
    const nombreTexto = textoDeCelda(celda(f, "nombre"));
    if (nombreTexto) {
      try {
        cambios.nombre = validarNombreProducto(nombreTexto);
      } catch (e) {
        motivos.push(mensajeDe(e));
      }
    }
    const baseTexto = textoDeCelda(celda(f, "producto_base"));
    if (baseTexto) {
      try {
        const base = validarNombreBase(baseTexto);
        if (base) cambios.nombreBase = base;
      } catch (e) {
        motivos.push(mensajeDe(e));
      }
    }
    const categoriaTexto = textoDeCelda(celda(f, "categoria"));
    if (categoriaTexto) {
      try {
        const categoria = validarCategoria(categoriaTexto);
        if (categoria) cambios.categoria = categoria;
      } catch (e) {
        motivos.push(mensajeDe(e));
      }
    }
    const fotoTexto = textoDeCelda(celda(f, "foto"));
    if (fotoTexto) {
      try {
        const foto = validarFotoUrl(fotoTexto);
        if (foto) cambios.fotoUrl = foto;
      } catch (e) {
        motivos.push(`Foto: ${mensajeDe(e)}`);
      }
    }
    for (const columna of ["costo", "precio"] as const) {
      const leido = leerMonto(celda(f, columna));
      if (leido.tipo === "error") motivos.push(`${columna === "costo" ? "Costo" : "Precio"}: ${leido.mensaje}`);
      else if (leido.tipo === "monto") cambios[columna] = leido.valor;
    }

    lineas.push({ numeroLinea: f.numeroFila, sku, cambios, motivos });
  }
  return { lineas, columnasIgnoradas, avisos, rechazo: null };
}

// ---------- Plan (puro): qué cambia en cada fila ----------

export type SkuActual = {
  id: string;
  codigo: string;
  nombre: string;
  nombreBase: string | null;
  categoria: string | null;
  fotoUrl: string | null;
  costo: string | null; // texto de Postgres (numeric), nunca Number
  precioVenta: string | null;
  archivado: boolean;
  esKit: boolean;
};

export type CampoActualizable = "nombre" | "nombreBase" | "categoria" | "fotoUrl" | "costo" | "precioVenta";

export const ETIQUETAS_CAMPO: Record<CampoActualizable, string> = {
  nombre: "Nombre",
  nombreBase: "Producto base",
  categoria: "Categoría",
  fotoUrl: "Foto",
  costo: "Costo",
  precioVenta: "Precio",
};

export type CambioCampo = { campo: CampoActualizable; etiqueta: string; antes: string | null; despues: string };

export type LineaPlan = {
  numeroLinea: number;
  sku: string;
  skuId: string | null;
  nombreActual: string | null;
  estado: "cambia" | "sin_cambios" | "error";
  cambios: CambioCampo[];
  motivos: string[];
  archivado: boolean;
};

export type ResumenPlan = { aCambiar: number; sinCambios: number; conError: number; archivados: number };

// "2500.50" (Postgres) y "2500.5" (el parser) son el mismo monto.
export function normalizarMontoTexto(monto: string | null): string | null {
  if (monto === null) return null;
  const texto = monto.trim();
  if (!texto.includes(".")) return texto.replace(/^0+(?=\d)/, "");
  const [entero, fraccion] = texto.split(".");
  const limpia = fraccion.replace(/0+$/, "");
  const enteroLimpio = entero.replace(/^0+(?=\d)/, "");
  return limpia ? `${enteroLimpio}.${limpia}` : enteroLimpio;
}

export function planificarActualizacion(lineas: LineaActualizacion[], actuales: Map<string, SkuActual>): { lineas: LineaPlan[]; resumen: ResumenPlan } {
  const plan = lineas.map((l): LineaPlan => {
    const actual = l.sku ? actuales.get(l.sku) : undefined;
    const base = { numeroLinea: l.numeroLinea, sku: l.sku, skuId: actual?.id ?? null, nombreActual: actual?.nombre ?? null, archivado: actual?.archivado ?? false };
    if (l.motivos.length > 0) return { ...base, estado: "error", cambios: [], motivos: l.motivos };
    if (!actual) {
      return {
        ...base,
        estado: "error",
        cambios: [],
        motivos: [`No existe un SKU con el código "${l.sku}" en tu empresa. Esta pantalla no crea productos; usa «Crear producto» o la carga masiva.`],
      };
    }

    const cambios: CambioCampo[] = [];
    const comparar = (campo: CampoActualizable, antes: string | null, despues: string | undefined, igual: (a: string | null, d: string) => boolean) => {
      if (despues === undefined || igual(antes, despues)) return;
      cambios.push({ campo, etiqueta: ETIQUETAS_CAMPO[campo], antes, despues });
    };
    const mismoTexto = (a: string | null, d: string) => a === d;
    const mismoMonto = (a: string | null, d: string) => normalizarMontoTexto(a) === normalizarMontoTexto(d);
    comparar("nombre", actual.nombre, l.cambios.nombre, mismoTexto);
    comparar("nombreBase", actual.nombreBase, l.cambios.nombreBase, mismoTexto);
    comparar("categoria", actual.categoria, l.cambios.categoria, mismoTexto);
    comparar("fotoUrl", actual.fotoUrl, l.cambios.fotoUrl, mismoTexto);
    comparar("costo", actual.costo, l.cambios.costo, mismoMonto);
    comparar("precioVenta", actual.precioVenta, l.cambios.precio, mismoMonto);
    return { ...base, estado: cambios.length > 0 ? "cambia" : "sin_cambios", cambios, motivos: [] };
  });

  return {
    lineas: plan,
    resumen: {
      aCambiar: plan.filter((l) => l.estado === "cambia").length,
      sinCambios: plan.filter((l) => l.estado === "sin_cambios").length,
      conError: plan.filter((l) => l.estado === "error").length,
      archivados: plan.filter((l) => l.estado !== "error" && l.archivado).length,
    },
  };
}

// ---------- Con base ----------

type SkuActualConBase = SkuActual & { clave: string; tieneFilaCostos: boolean };

// Una consulta por lote de 1000 códigos; incluye archivados. El cruce
// con costos_sku es el mismo de listarSkusCreados (upper(btrim)).
export async function leerSkusActualesTx(tx: Tx, empresaId: string, codigosNormalizados: string[]): Promise<Map<string, SkuActualConBase>> {
  const unicos = [...new Set(codigosNormalizados.filter(Boolean))];
  const mapa = new Map<string, SkuActualConBase>();
  for (let i = 0; i < unicos.length; i += TAMANO_LOTE_CONSULTA) {
    const lote = unicos.slice(i, i + TAMANO_LOTE_CONSULTA);
    const filas = await tx
      .select({
        id: skus.id,
        codigo: skus.codigo,
        clave: sql<string>`upper(btrim(${skus.codigo}))`,
        nombre: skus.nombre,
        nombreBase: skus.nombreBase,
        categoria: skus.categoria,
        fotoUrl: skus.fotoUrl,
        archivadoEn: skus.archivadoEn,
        esKit: skus.esKit,
        costoId: costosSku.id,
        costo: costosSku.costo,
        precioVenta: costosSku.precioVenta,
      })
      .from(skus)
      .leftJoin(costosSku, and(eq(costosSku.empresaId, skus.empresaId), sql`${costosSku.skuCodigo} = upper(btrim(${skus.codigo}))`))
      .where(and(eq(skus.empresaId, empresaId), inArray(sql`upper(btrim(${skus.codigo}))`, lote)));
    for (const f of filas) {
      mapa.set(f.clave, {
        id: f.id,
        codigo: f.codigo,
        clave: f.clave,
        nombre: f.nombre,
        nombreBase: f.nombreBase,
        categoria: f.categoria,
        fotoUrl: f.fotoUrl,
        costo: f.costo,
        precioVenta: f.precioVenta,
        archivado: f.archivadoEn !== null,
        esKit: f.esKit,
        tieneFilaCostos: f.costoId !== null,
      });
    }
  }
  return mapa;
}

export type VistaActualizacion = {
  lineas: LineaPlan[];
  resumen: ResumenPlan;
  columnasIgnoradas: string[];
  avisos: string[];
  rechazo: string | null;
};

export type ResultadoActualizacion = { actualizados: number; sinCambios: number; omitidos: number };

async function permisosDeActualizacion(usuarioId: string, empresaId: string): Promise<{ puedeCambiarCostos: boolean }> {
  await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
  // Costo y precio piden además finanzas.modificar (misma regla que
  // «Modificar» de /panel/inventario y la maestra de Finanzas).
  try {
    await requierePermiso(usuarioId, empresaId, "finanzas", "modificar");
    return { puedeCambiarCostos: true };
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return { puedeCambiarCostos: false };
  }
}

const RESUMEN_VACIO: ResumenPlan = { aCambiar: 0, sinCambios: 0, conError: 0, archivados: 0 };

// Vista previa: SOLO lectura.
export async function previsualizarActualizacionMasiva(empresaId: string, usuarioId: string, entrada: FilaArchivo[]): Promise<VistaActualizacion> {
  const { puedeCambiarCostos } = await permisosDeActualizacion(usuarioId, empresaId);
  const parseo = parsearActualizacionMasiva(entrada, { puedeCambiarCostos });
  if (parseo.rechazo) return { lineas: [], resumen: RESUMEN_VACIO, columnasIgnoradas: parseo.columnasIgnoradas, avisos: parseo.avisos, rechazo: parseo.rechazo };
  const actuales = await dbComoEmpresa(empresaId, (tx) => leerSkusActualesTx(tx, empresaId, parseo.lineas.map((l) => l.sku)));
  const plan = planificarActualizacion(parseo.lineas, actuales);
  return { ...plan, columnasIgnoradas: parseo.columnasIgnoradas, avisos: parseo.avisos, rechazo: null };
}

function listaLegible(partes: string[]): string {
  if (partes.length <= 1) return partes.join("");
  return `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

// Mismo estilo de texto que la auditoría de lib/costos-sku.ts.
function textoCostos(costo: string | null, precioVenta: string | null): string {
  return `costo=${costo ?? ""} precio_venta=${precioVenta ?? ""}`;
}

// Confirmar: vuelve a parsear y planificar TODO desde cero (nunca confía
// en lo que vio el navegador: por eso reenvía el mismo archivo) y
// escribe en UNA transacción; si algo falla, no queda nada a medias.
export async function confirmarActualizacionMasiva(empresaId: string, usuarioId: string, entrada: FilaArchivo[]): Promise<ResultadoActualizacion> {
  const { puedeCambiarCostos } = await permisosDeActualizacion(usuarioId, empresaId);
  const parseo = parsearActualizacionMasiva(entrada, { puedeCambiarCostos });
  if (parseo.rechazo) throw new ActualizacionInvalidaError(parseo.rechazo);

  return dbComoEmpresa(empresaId, async (tx) => {
    // Dos confirmaciones a la vez de la misma empresa van en fila: la
    // segunda ve lo que escribió la primera y queda «sin cambios».
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`actualizacion-productos:${empresaId}`}))`);
    const actuales = await leerSkusActualesTx(tx, empresaId, parseo.lineas.map((l) => l.sku));
    const { lineas, resumen } = planificarActualizacion(parseo.lineas, actuales);
    if (resumen.aCambiar === 0) throw new ActualizacionInvalidaError("No hay nada que actualizar: todas las filas están sin cambios o con error.");

    const ahora = new Date();
    for (const linea of lineas) {
      if (linea.estado !== "cambia") continue;
      const actual = actuales.get(linea.sku)!;
      const nuevo = (campo: CampoActualizable) => linea.cambios.find((c) => c.campo === campo)?.despues;

      // Lista blanca FIJA de columnas de skus: ninguna clave sale del archivo.
      const cambiosSku: { nombre?: string; nombreBase?: string; categoria?: string; fotoUrl?: string } = {};
      const nombre = nuevo("nombre");
      const nombreBase = nuevo("nombreBase");
      const categoria = nuevo("categoria");
      const fotoUrl = nuevo("fotoUrl");
      if (nombre !== undefined) cambiosSku.nombre = nombre;
      if (nombreBase !== undefined) cambiosSku.nombreBase = nombreBase;
      if (categoria !== undefined) cambiosSku.categoria = categoria;
      if (fotoUrl !== undefined) cambiosSku.fotoUrl = fotoUrl;
      if (Object.keys(cambiosSku).length > 0) {
        await tx.update(skus).set(cambiosSku).where(and(eq(skus.empresaId, empresaId), eq(skus.id, actual.id)));
      }

      const nombreFinal = nombre ?? actual.nombre;
      const costo = nuevo("costo");
      const precioVenta = nuevo("precioVenta");
      if (costo !== undefined || precioVenta !== undefined) {
        // Upsert en la maestra con SOLO lo que vino lleno: no pisa
        // empaque, envío, mínimos, proveedor ni alias de Falabella.
        const cambiosCostos = {
          nombreProducto: nombreFinal,
          fuente: "manual" as const,
          actualizadoTs: ahora,
          actualizadoPor: usuarioId,
          ...(costo !== undefined ? { costo } : {}),
          ...(precioVenta !== undefined ? { precioVenta } : {}),
        };
        const [fila] = await tx
          .insert(costosSku)
          .values({ empresaId, skuCodigo: actual.clave, ...cambiosCostos })
          .onConflictDoUpdate({ target: [costosSku.empresaId, costosSku.skuCodigo], set: cambiosCostos })
          .returning({ id: costosSku.id });
        await registrarAuditoria(tx, {
          empresaId,
          usuarioId,
          actorTipo: "persona",
          accion: actual.tieneFilaCostos ? "modificar" : "crear",
          entidad: "costo_sku",
          entidadId: fila.id,
          detalle: `${actual.tieneFilaCostos ? "Cambió" : "Cargó"} los costos del SKU ${actual.clave} (actualización masiva).`,
          valorAnterior: actual.tieneFilaCostos ? textoCostos(actual.costo, actual.precioVenta) : undefined,
          valorNuevo: textoCostos(costo ?? actual.costo, precioVenta ?? actual.precioVenta),
        });
      } else if (nombre !== undefined && actual.tieneFilaCostos) {
        // Igual que editarProducto: el nombre de la maestra sigue al del SKU.
        await tx
          .update(costosSku)
          .set({ nombreProducto: nombreFinal })
          .where(and(eq(costosSku.empresaId, empresaId), eq(costosSku.skuCodigo, actual.clave)));
      }

      const antes = Object.fromEntries(linea.cambios.map((c) => [c.campo, c.antes]));
      const despues = Object.fromEntries(linea.cambios.map((c) => [c.campo, c.despues]));
      await registrarAuditoria(tx, {
        empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: "modificar_sku",
        entidad: "sku",
        entidadId: actual.id,
        detalle: `Actualización masiva: modificó ${listaLegible(linea.cambios.map((c) => c.etiqueta.toLowerCase()))} del producto ${actual.codigo}.`,
        valorAnterior: JSON.stringify(antes),
        valorNuevo: JSON.stringify(despues),
      });
    }

    const resultado: ResultadoActualizacion = { actualizados: resumen.aCambiar, sinCambios: resumen.sinCambios, omitidos: resumen.conError };
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "actualizacion_masiva_productos",
      entidad: "actualizacion_productos",
      entidadId: randomUUID(),
      // Nunca el contenido del archivo: solo el resumen.
      detalle: `Actualización masiva de productos: ${resultado.actualizados} modificado(s), ${resultado.sinCambios} sin cambios, ${resultado.omitidos} omitido(s) por error.`,
      valorNuevo: JSON.stringify(resultado),
    });
    return resultado;
  });
}

// ---------- Descarga «para editar» ----------

export type ProductoParaEditar = {
  codigo: string;
  nombre: string;
  nombreBase: string | null;
  categoria: string | null;
  fotoUrl: string | null; // solo la foto PROPIA (skus.foto_url)
  costo: string | null;
  precioVenta: string | null;
};

export type FiltroDescargaParaEditar = { q?: string; archivados?: boolean; parte?: number };

// Mismos filtros que listarSkusCreados (vigentes por defecto; q por
// código o nombre), por partes de 1000 ordenadas por código.
export async function listarProductosParaEditar(
  empresaId: string,
  filtro: FiltroDescargaParaEditar = {}
): Promise<{ filas: ProductoParaEditar[]; total: number; partes: number }> {
  const condiciones = [eq(skus.empresaId, empresaId)];
  const patron = patronBusquedaLike(filtro.q);
  const busqueda = patron ? or(ilike(skus.codigo, patron), ilike(skus.nombre, patron)) : undefined;
  if (busqueda) condiciones.push(busqueda);
  condiciones.push(filtro.archivados ? isNotNull(skus.archivadoEn) : isNull(skus.archivadoEn));
  const donde = and(...condiciones);
  const parte = filtro.parte && Number.isSafeInteger(filtro.parte) && filtro.parte >= 1 ? filtro.parte : 1;

  return dbComoEmpresa(empresaId, async (tx) => {
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(skus).where(donde);
    const filas = await tx
      .select({
        codigo: skus.codigo,
        nombre: skus.nombre,
        nombreBase: skus.nombreBase,
        categoria: skus.categoria,
        fotoUrl: skus.fotoUrl,
        costo: costosSku.costo,
        precioVenta: costosSku.precioVenta,
      })
      .from(skus)
      .leftJoin(costosSku, and(eq(costosSku.empresaId, skus.empresaId), sql`${costosSku.skuCodigo} = upper(btrim(${skus.codigo}))`))
      .where(donde)
      .orderBy(asc(skus.codigo), asc(skus.id))
      .limit(TAMANO_PARTE_DESCARGA)
      .offset((parte - 1) * TAMANO_PARTE_DESCARGA);
    return { filas, total: Number(total), partes: Math.max(1, Math.ceil(Number(total) / TAMANO_PARTE_DESCARGA)) };
  });
}

// Texto de Postgres (numeric) → number finito, igual que numeroDePrecio
// de app/api/inventario/exportar/route.ts; vacío o no numérico → vacío.
function numeroDeMonto(valor: string | null): number | null {
  if (valor == null || valor.trim() === "") return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

// Mismas columnas y orden que se suben (COLUMNAS_ACTUALIZACION), así el
// archivo descargado se puede volver a subir tal cual. Sin finanzas, sin
// costo ni precio.
export function armarDescargaParaEditar(
  filas: ProductoParaEditar[],
  opciones: { incluirFinanzas: boolean }
): { encabezados: string[]; cuerpo: Array<Array<string | number | null>> } {
  const encabezados = COLUMNAS_ACTUALIZACION.filter((c) => opciones.incluirFinanzas || (c !== "costo" && c !== "precio"));
  const cuerpo = filas.map((f) =>
    encabezados.map((c): string | number | null => {
      switch (c) {
        case "sku":
          return f.codigo;
        case "nombre":
          return f.nombre;
        case "producto_base":
          return f.nombreBase;
        case "categoria":
          return etiquetaCategoria(f.categoria);
        case "costo":
          return numeroDeMonto(f.costo);
        case "precio":
          return numeroDeMonto(f.precioVenta);
        case "foto":
          return f.fotoUrl;
      }
    })
  );
  return { encabezados: [...encabezados], cuerpo };
}
