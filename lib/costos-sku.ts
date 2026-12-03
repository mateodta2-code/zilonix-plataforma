import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, pedidoItems, pedidosFalabella, publicaciones, publicacionesFalabella, skus, terceros } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { codigosComboDeBase } from "@/lib/sku/combo";
import { esCero, validarMonto } from "@/lib/finanzas/montos";
import { TerceroNoEncontradoError } from "@/lib/terceros";
// Extraída a un módulo propio (rama feat-promociones-aprobacion) para
// que lib/ml/cliente.ts también pueda normalizar sin arrastrar
// DATABASE_URL_APP a un archivo que hoy no toca Postgres — reexportado
// acá para que nada de lo que ya importaba esto desde este archivo
// tenga que cambiar.
export { normalizarSkuCodigo, SkuCodigoInvalidoError } from "@/lib/sku-normalizar";
import { normalizarSkuCodigo } from "@/lib/sku-normalizar";

// Issue #127 (Z-FIN-05) — tabla maestra por SKU. La pantalla y la
// importación son de #128: acá no hay ruta. Cada cambio queda en
// `auditoria` con el valor anterior y el nuevo.
//
// Reglas de ceros (Sharel, 22-oct-2026), aplicadas al guardar:
// - Precio mínimo 0 = "no aplica" → se guarda vacío.
// - Empaque y envío agencia 0 = $0 real → se guarda 0.00.
// - Costo vacío = sin costo; costo 0 = costo real de $0, sin alerta.

export type FuenteCosto = "manual" | "archivo";

type Monto = string | number | null;

export type DatosCostoSku = {
  nombreProducto?: string | null;
  costo?: Monto;
  empaque?: Monto;
  envioAgencia?: Monto;
  precioMinimoUnidad?: Monto;
  precioMinimoComboX2?: Monto;
  precioMinimoComboX3?: Monto;
  precioVenta?: Monto;
  terceroId?: string | null;
  // Issue #422 — alias del SKU en Falabella. Vacío = sin alias.
  skuFalabella?: string | null;
};

// Issue #422 — otro SKU de la misma empresa ya usa ese alias de Falabella.
export class AliasFalabellaRepetidoError extends Error {
  constructor(public alias: string, public skuDueño: string | null) {
    super(
      skuDueño
        ? `El SKU Falabella ${alias} ya es el alias de ${skuDueño}. Quítalo de ese SKU primero.`
        : `El SKU Falabella ${alias} ya es el alias de otro SKU. Quítalo de ese SKU primero.`
    );
    this.name = "AliasFalabellaRepetidoError";
  }
}

// Vacío → null; si viene, normalizado igual que sku_codigo (la base lo
// exige con un CHECK).
function aliasFalabella(valor: string | null | undefined): string | null | undefined {
  if (valor === undefined) return undefined;
  return valor === null || !valor.trim() ? null : normalizarSkuCodigo(valor);
}

function precioMinimo(valor: Monto | undefined, campo: string): string | null | undefined {
  if (valor === undefined) return undefined;
  const monto = validarMonto(valor, campo);
  return monto !== null && esCero(monto) ? null : monto;
}

function monto(valor: Monto | undefined, campo: string): string | null | undefined {
  return valor === undefined ? undefined : validarMonto(valor, campo);
}

// Solo los campos que vinieron: undefined = no tocar; null = vaciar.
function normalizarDatos(datos: DatosCostoSku) {
  const salida = {
    nombreProducto: datos.nombreProducto === undefined ? undefined : datos.nombreProducto?.trim() || null,
    costo: monto(datos.costo, "Costo"),
    empaque: monto(datos.empaque, "Empaque"),
    envioAgencia: monto(datos.envioAgencia, "Envío agencia"),
    precioMinimoUnidad: precioMinimo(datos.precioMinimoUnidad, "Precio mínimo por unidad"),
    precioMinimoComboX2: precioMinimo(datos.precioMinimoComboX2, "Precio mínimo combo x2"),
    precioMinimoComboX3: precioMinimo(datos.precioMinimoComboX3, "Precio mínimo combo x3"),
    precioVenta: monto(datos.precioVenta, "Precio de venta"),
    terceroId: datos.terceroId,
    skuFalabella: aliasFalabella(datos.skuFalabella),
  };
  return Object.fromEntries(Object.entries(salida).filter(([, v]) => v !== undefined)) as Partial<
    Record<keyof typeof salida, string | null>
  >;
}

type CamposAuditados =
  | "costo"
  | "empaque"
  | "envioAgencia"
  | "precioMinimoUnidad"
  | "precioMinimoComboX2"
  | "precioMinimoComboX3"
  | "precioVenta"
  | "terceroId"
  | "skuFalabella";

function textoAuditoria(fila: Partial<Record<CamposAuditados, string | null>>): string {
  return [
    `costo=${fila.costo ?? ""}`,
    `empaque=${fila.empaque ?? ""}`,
    `envio_agencia=${fila.envioAgencia ?? ""}`,
    `min1=${fila.precioMinimoUnidad ?? ""}`,
    `min2=${fila.precioMinimoComboX2 ?? ""}`,
    `min3=${fila.precioMinimoComboX3 ?? ""}`,
    `precio_venta=${fila.precioVenta ?? ""}`,
    `tercero=${fila.terceroId ?? ""}`,
    `sku_falabella=${fila.skuFalabella ?? ""}`,
  ].join(" ");
}

function esFkViolada(e: unknown): boolean {
  const error = e as { code?: string; cause?: { code?: string } };
  return error.code === "23503" || error.cause?.code === "23503";
}

function esAliasRepetido(e: unknown): boolean {
  const error = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const codigo = error.code ?? error.cause?.code;
  const restriccion = error.constraint ?? error.cause?.constraint;
  return codigo === "23505" && restriccion === "costos_sku_empresa_sku_falabella_unico";
}

// Crea la fila del SKU o actualiza la que ya existe. No exige que el
// SKU esté en `skus`.
export async function guardarCostoSku(entrada: {
  empresaId: string;
  usuarioId: string;
  skuCodigo: string;
  datos: DatosCostoSku;
  fuente?: FuenteCosto;
}): Promise<{ id: string }> {
  const skuCodigo = normalizarSkuCodigo(entrada.skuCodigo);
  const datos = normalizarDatos(entrada.datos);
  const fuente = entrada.fuente ?? "manual";

  try {
    return await dbComoEmpresa(entrada.empresaId, async (tx) => {
      const [previa] = await tx
        .select()
        .from(costosSku)
        .where(and(eq(costosSku.empresaId, entrada.empresaId), eq(costosSku.skuCodigo, skuCodigo)));

      if (datos.skuFalabella) {
        // Aviso claro antes que el error crudo del índice único (que igual
        // se atrapa abajo por si dos personas guardan a la vez).
        const [dueño] = await tx
          .select({ sku: costosSku.skuCodigo })
          .from(costosSku)
          .where(
            and(
              eq(costosSku.empresaId, entrada.empresaId),
              eq(costosSku.skuFalabella, datos.skuFalabella),
              ne(costosSku.skuCodigo, skuCodigo)
            )
          );
        if (dueño) throw new AliasFalabellaRepetidoError(datos.skuFalabella, dueño.sku);
      }

      let id: string;
      if (!previa) {
        const [fila] = await tx
          .insert(costosSku)
          .values({ empresaId: entrada.empresaId, skuCodigo, ...datos, fuente, actualizadoPor: entrada.usuarioId })
          .returning({ id: costosSku.id });
        id = fila.id;
      } else {
        id = previa.id;
        await tx
          .update(costosSku)
          .set({ ...datos, fuente, actualizadoTs: new Date(), actualizadoPor: entrada.usuarioId })
          .where(eq(costosSku.id, id));
      }

      await registrarAuditoria(tx, {
        empresaId: entrada.empresaId,
        usuarioId: entrada.usuarioId,
        actorTipo: "persona",
        accion: previa ? "modificar" : "crear",
        entidad: "costo_sku",
        entidadId: id,
        detalle: `${previa ? "Cambió" : "Cargó"} los costos del SKU ${skuCodigo}${fuente === "archivo" ? " (desde archivo)" : ""}.`,
        valorAnterior: previa ? textoAuditoria(previa) : undefined,
        valorNuevo: textoAuditoria({ ...(previa ?? {}), ...datos }),
      });
      return { id };
    });
  } catch (e) {
    // La FK compuesta (empresa_id, tercero_id) rechaza un tercero de
    // otra empresa aunque el id exista.
    if (esFkViolada(e)) throw new TerceroNoEncontradoError();
    if (esAliasRepetido(e)) throw new AliasFalabellaRepetidoError(String(entrada.datos.skuFalabella ?? "").trim().toUpperCase(), null);
    throw e;
  }
}

export async function leerCostoSku(empresaId: string, skuCodigo: string) {
  const codigo = normalizarSkuCodigo(skuCodigo);
  const [fila] = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ costo: costosSku, empaqueProveedor: terceros.empaque })
      .from(costosSku)
      .leftJoin(terceros, and(eq(terceros.id, costosSku.terceroId), eq(terceros.empresaId, costosSku.empresaId)))
      .where(and(eq(costosSku.empresaId, empresaId), eq(costosSku.skuCodigo, codigo)))
  );
  return fila ? { ...fila.costo, empaqueProveedor: fila.empaqueProveedor } : null;
}

export type PackingEfectivo =
  | { valor: string; origen: "sku" | "proveedor"; sinDato: false }
  // Ni el SKU ni su proveedor tienen packing: el motor pone $0 y avisa
  // empaque_sin_dato (#152).
  | { valor: "0.00"; origen: "sin_dato"; sinDato: true };

// Packing efectivo = el propio del SKU; si está vacío, el de su
// proveedor; si los dos están vacíos (o no hay proveedor), sin dato.
// Un 0 en cualquiera de los dos es un $0 real, no "sin dato".
export function packingEfectivo(empaqueSku: string | null, empaqueProveedor: string | null): PackingEfectivo {
  if (empaqueSku !== null) return { valor: empaqueSku, origen: "sku", sinDato: false };
  if (empaqueProveedor !== null) return { valor: empaqueProveedor, origen: "proveedor", sinDato: false };
  return { valor: "0.00", origen: "sin_dato", sinDato: true };
}

export type CostosParaUtilidad =
  // Sin fila en la maestra o con costo vacío: la venta queda fuera de
  // la utilidad y se alerta. Un costo 0.00 NO cae acá.
  | { sinCosto: true; packing: PackingEfectivo }
  | { sinCosto: false; costo: string; envioAgencia: string | null; packing: PackingEfectivo };

// Lo que necesita el motor de utilidad de un SKU. Sin cálculo de
// utilidad acá (#129/#130 congelan la foto de cada venta).
export async function costosParaUtilidad(empresaId: string, skuCodigo: string): Promise<CostosParaUtilidad> {
  const fila = await leerCostoSku(empresaId, skuCodigo);
  if (!fila) return { sinCosto: true, packing: packingEfectivo(null, null) };
  const packing = packingEfectivo(fila.empaque, fila.empaqueProveedor);
  if (fila.costo === null) return { sinCosto: true, packing };
  return { sinCosto: false, costo: fila.costo, envioAgencia: fila.envioAgencia, packing };
}

// ---------------------------------------------------------------------
// Eliminar una fila de la maestra (rama sharel/maestra-eliminar-sku,
// Refs #127). Borrado físico SOLO si el SKU no se usa en ningún lado;
// si se usa, no se borra y se explica por qué. No hay "archivar" acá:
// la fila no tiene historia propia (la auditoría y las ventas
// congeladas guardan lo suyo). No confundir con el catálogo de
// Inventario (`skus`, lib/inventario/archivar-sku.ts): otra tabla y
// otra regla.

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

export class CostoSkuNoEliminableError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "CostoSkuNoEliminableError";
  }
}

export type UsosCostoSku = {
  // pedido_items con el código o con su alias de Falabella.
  ventas: boolean;
  // publicaciones de ML enlazadas a un SKU del catálogo con este código,
  // o cuyo SKU en ML (sku_ml o el de una variación) es este (issue #128:
  // con él cuentan como vinculadas y se costean).
  publicacionMl: boolean;
  // El código existe VIGENTE en el catálogo de Inventario (`skus`),
  // aunque no tenga publicación. Uno archivado (Refs #280) ya salió de
  // listas y selectores: no bloquea por sí solo.
  catalogoInventario: boolean;
  publicacionFalabella: boolean;
  ventasFalabella: boolean;
  // Combos (BASEX2 … BASEX99) que se costean con esta fila: tienen su
  // propia fila en la maestra o ventas registradas.
  basesDeCombo: string[];
};

// Mismo criterio que la confirmación de Inventario (codigoConfirmado):
// vacío nunca confirma; mayúsculas y espacios de los bordes no cuentan.
function confirmacionCoincide(escrito: string | null | undefined, sku: string): boolean {
  const texto = String(escrito ?? "").trim();
  if (!texto) return false;
  try {
    return normalizarSkuCodigo(texto) === sku;
  } catch {
    return false;
  }
}

// Comparación normalizada: skus.codigo y los SKU de Falabella pueden
// traer espacios o minúsculas (" ful-1"), igual que en alertasMaestra.
function enLista(columna: SQL | typeof skus.codigo | typeof publicacionesFalabella.sku, codigos: string[]): SQL {
  return sql`upper(btrim(${columna})) in (${sql.join(
    codigos.map((c) => sql`${c}`),
    sql`, `
  )})`;
}

async function ventasFalabellaCon(tx: Tx, empresaId: string, codigos: string[]): Promise<Set<string>> {
  // CASE: jsonb_array_elements falla si items no es arreglo (mismo
  // cuidado que lib/pedidos/listado.ts).
  const filas = (await tx.execute(sql`
    select distinct upper(btrim(e->>'Sku')) as sku
    from ${pedidosFalabella} p,
      lateral jsonb_array_elements(case when jsonb_typeof(p.items) = 'array' then p.items else '[]'::jsonb end) e
    where p.empresa_id = ${empresaId}
      and ${enLista(sql`e->>'Sku'`, codigos)}
  `)) as unknown as { sku: string }[];
  return new Set(filas.map((f) => f.sku));
}

// Todos los usos, dentro de la misma transacción del DELETE y con
// empresa_id explícito además de RLS.
export async function evaluarUsosCostoSku(tx: Tx, empresaId: string, sku: string, alias: string | null): Promise<UsosCostoSku> {
  const propios = alias ? [sku, alias] : [sku];
  // BASEX2 … BASEX99 apuntan a esta base: el costeo lee primero el SKU
  // ENTERO (parsearComboEntero), sin partir por guion, así BASE-9X25 es
  // BASE-9 × 25. 3-dic-2026: antes solo X2/X3. Ojo: NO filtrar con
  // parsearComboMulti, que parte por guion y lee BASE-9X2 como BASE + 9 × 2
  // (rompió el CI de #892 al dejar borrar BASE-9 con BASE-9X2 publicado).
  // Van como parámetros, nunca como patrón SQL. Los combos de varias
  // partes (A-BASEX2) no entran acá: harían falta búsquedas por texto
  // parcial.
  const combos = codigosComboDeBase(sku);

  // pedido_items.sku_codigo ya viene normalizado (CHECK
  // pedido_items_sku_normalizado): comparación directa, usa el índice.
  const ventasMl = await tx
    .selectDistinct({ sku: pedidoItems.skuCodigo })
    .from(pedidoItems)
    .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.skuCodigo, [...propios, ...combos])));
  const publicacionMl = await tx
    .select({ id: publicaciones.id })
    .from(publicaciones)
    .innerJoin(skus, and(eq(skus.id, publicaciones.skuId), eq(skus.empresaId, publicaciones.empresaId)))
    .where(and(eq(publicaciones.empresaId, empresaId), enLista(skus.codigo, [sku])))
    .limit(1);
  // Issue #128 — el SKU que la publicación tiene en ML (padre o variación),
  // ya normalizado por CHECK. Incluye los combos: BASE protege a una
  // publicación BASEX2 … BASEX99 que se vincula y costea por esta fila.
  const codigosEnMl = [sku, ...combos];
  const enPublicacionesMl = (await tx.execute(sql`
    select ${publicaciones.skuMl} as sku from ${publicaciones}
    where ${publicaciones.empresaId} = ${empresaId} and ${inArray(publicaciones.skuMl, codigosEnMl)}
    union
    select pv.sku from publicaciones_variaciones pv
    where pv.empresa_id = ${empresaId} and pv.sku in (${sql.join(
      codigosEnMl.map((c) => sql`${c}`),
      sql`, `
    )})
  `)) as unknown as { sku: string }[];
  const codigosPublicadosMl = new Set(enPublicacionesMl.map((f) => f.sku));
  const enCatalogo = await tx
    .select({ id: skus.id })
    .from(skus)
    .where(and(eq(skus.empresaId, empresaId), isNull(skus.archivadoEn), enLista(skus.codigo, [sku])))
    .limit(1);
  const publicacionFala = await tx
    .select({ id: publicacionesFalabella.id })
    .from(publicacionesFalabella)
    .where(and(eq(publicacionesFalabella.empresaId, empresaId), enLista(publicacionesFalabella.sku, propios)))
    .limit(1);
  const ventasFala = await ventasFalabellaCon(tx, empresaId, [...propios, ...combos]);
  const filasCombo = combos.length
    ? await tx
        .select({ sku: costosSku.skuCodigo })
        .from(costosSku)
        .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, combos)))
    : [];

  const codigosVentaMl = new Set(ventasMl.map((v) => v.sku ?? ""));
  return {
    ventas: propios.some((c) => codigosVentaMl.has(c)),
    publicacionMl: publicacionMl.length > 0 || codigosPublicadosMl.has(sku),
    catalogoInventario: enCatalogo.length > 0,
    publicacionFalabella: publicacionFala.length > 0,
    ventasFalabella: propios.some((c) => ventasFala.has(c)),
    basesDeCombo: combos.filter((c) => filasCombo.some((f) => f.sku === c) || codigosVentaMl.has(c) || ventasFala.has(c) || codigosPublicadosMl.has(c)),
  };
}

function unirConY(partes: string[]): string {
  return partes.length <= 1 ? (partes[0] ?? "") : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

// Los usos en una frase ("tiene ventas y es la base del combo BASEX2");
// null = no tiene usos y se puede eliminar.
export function resumenUsos(usos: UsosCostoSku): string | null {
  const partes: string[] = [];
  if (usos.ventas) partes.push("tiene ventas");
  if (usos.publicacionMl) partes.push("tiene publicaciones en Mercado Libre");
  if (usos.catalogoInventario) partes.push("está en el catálogo de inventario");
  if (usos.publicacionFalabella) partes.push("tiene publicaciones en Falabella");
  if (usos.ventasFalabella) partes.push("tiene ventas en Falabella");
  if (usos.basesDeCombo.length) partes.push(`es la base del combo ${usos.basesDeCombo.join(" y ")}`);
  return partes.length ? unirConY(partes) : null;
}

export function motivoNoEliminable(usos: UsosCostoSku): string | null {
  const resumen = resumenUsos(usos);
  return resumen ? `No se puede eliminar: ${resumen}. Las ventas ya registradas no cambian.` : null;
}

type ResultadoEliminar = { eliminado: true } | { eliminado: false; motivo: string; resumen: string };

async function eliminarSiLibreTx(tx: Tx, empresaId: string, usuarioId: string, sku: string): Promise<ResultadoEliminar> {
  const [fila] = await tx
    .select()
    .from(costosSku)
    .where(and(eq(costosSku.empresaId, empresaId), eq(costosSku.skuCodigo, sku)));
  if (!fila) return { eliminado: false, motivo: `El SKU ${sku} no está en la tabla maestra.`, resumen: "no está en la tabla maestra" };

  const usos = await evaluarUsosCostoSku(tx, empresaId, sku, fila.skuFalabella);
  const resumen = resumenUsos(usos);
  if (resumen) return { eliminado: false, motivo: motivoNoEliminable(usos) ?? resumen, resumen };

  // Solo esta fila: ventas, catálogo (`skus`) y auditoría previa no se tocan.
  await tx.delete(costosSku).where(and(eq(costosSku.empresaId, empresaId), eq(costosSku.id, fila.id)));
  await registrarAuditoria(tx, {
    empresaId,
    usuarioId,
    actorTipo: "persona",
    accion: "eliminar",
    entidad: "costo_sku",
    entidadId: fila.id,
    detalle: `Eliminó el SKU ${sku} de la tabla maestra.`,
    valorAnterior: `sku=${sku} producto=${fila.nombreProducto ?? ""} ${textoAuditoria(fila)}`,
  });
  return { eliminado: true };
}

// Borra la fila SOLO si el código escrito coincide y no tiene usos.
export async function eliminarCostoSku(entrada: {
  empresaId: string;
  usuarioId: string;
  skuCodigo: string;
  codigoConfirmacion: string;
}): Promise<{ sku: string }> {
  const sku = normalizarSkuCodigo(entrada.skuCodigo);
  if (!confirmacionCoincide(entrada.codigoConfirmacion, sku)) {
    throw new CostoSkuNoEliminableError(`El código escrito no coincide con ${sku}: no se eliminó nada.`);
  }
  const resultado = await dbComoEmpresa(entrada.empresaId, (tx) => eliminarSiLibreTx(tx, entrada.empresaId, entrada.usuarioId, sku));
  if (!resultado.eliminado) throw new CostoSkuNoEliminableError(resultado.motivo);
  return { sku };
}

// Texto que la persona escribe para confirmar un borrado de varios.
export const CONFIRMACION_ELIMINAR_VARIOS = "ELIMINAR";
export const MAXIMO_ELIMINAR_VARIOS = 200;

// Varios a la vez: cada SKU se evalúa por separado (nunca un DELETE
// masivo sin mirar) y en su propia transacción, para que uno bloqueado
// no frene a los libres.
export async function eliminarCostosSkuVarios(entrada: {
  empresaId: string;
  usuarioId: string;
  skuCodigos: string[];
  confirmacion: string;
}): Promise<{ eliminados: string[]; bloqueados: { sku: string; motivo: string; resumen: string }[] }> {
  if (String(entrada.confirmacion ?? "").trim().toUpperCase() !== CONFIRMACION_ELIMINAR_VARIOS) {
    throw new CostoSkuNoEliminableError(`Escribe ${CONFIRMACION_ELIMINAR_VARIOS} para confirmar: no se eliminó nada.`);
  }
  const codigos = [...new Set(entrada.skuCodigos.map((c) => normalizarSkuCodigo(c)))];
  if (!codigos.length) throw new CostoSkuNoEliminableError("No seleccionaste ningún SKU.");
  if (codigos.length > MAXIMO_ELIMINAR_VARIOS) {
    throw new CostoSkuNoEliminableError(`Máximo ${MAXIMO_ELIMINAR_VARIOS} SKU por vez: no se eliminó nada.`);
  }

  const eliminados: string[] = [];
  const bloqueados: { sku: string; motivo: string; resumen: string }[] = [];
  for (const sku of codigos) {
    const r = await dbComoEmpresa(entrada.empresaId, (tx) => eliminarSiLibreTx(tx, entrada.empresaId, entrada.usuarioId, sku));
    if (r.eliminado) eliminados.push(sku);
    else bloqueados.push({ sku, motivo: r.motivo, resumen: r.resumen });
  }
  return { eliminados, bloqueados };
}
