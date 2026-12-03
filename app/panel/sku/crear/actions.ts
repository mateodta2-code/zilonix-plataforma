"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { leerMonto, type FilaArchivo } from "@/lib/importar-archivo";
import { conAviso, enteroDe, mensajeParaPersona, usuarioYEmpresaActiva } from "@/lib/inventario/sesion";
import { crearProducto, editarProducto, esErrorDeProducto, sugerirSkuAleatorio } from "@/lib/inventario/crear-producto";
import {
  CargaMasivaInvalidaError,
  confirmarCargaMasivaProductos,
  filasDeArchivo,
  filasDeTextoPegado,
  previsualizarCargaMasivaProductos,
  type ResultadoCargaMasiva,
  type VistaPreviaCarga,
} from "@/lib/inventario/carga-masiva-productos";
import {
  archivarProducto,
  desarchivarProducto,
  eliminarProducto,
  evaluarSkus,
  parsearIdsLote,
  rutaListaSku,
  textoAvisoLote,
  type ResultadoLoteSku,
} from "@/lib/inventario/archivar-sku";
import {
  ActualizacionInvalidaError,
  confirmarActualizacionMasiva,
  previsualizarActualizacionMasiva,
  type ResultadoActualizacion,
  type VistaActualizacion,
} from "@/lib/inventario/actualizacion-masiva-productos";

// Issue #280 — «Crear producto (SKU)». Cada acción revisa su permiso
// acá (crear / crear / modificar / crear / crear; actualización masiva,
// modificar), además de la página.
// La pantalla es el módulo unificado /panel/sku (/panel/sku/crear solo
// redirige ahí); estas acciones siguen en esta carpeta.
const RUTA = "/panel/sku";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Errores de la persona → aviso; cualquier otro sube tal cual.
function avisoDeError(error: unknown): string | null {
  if (esErrorDeProducto(error) || error instanceof CargaMasivaInvalidaError || error instanceof ActualizacionInvalidaError) return error.message;
  return mensajeParaPersona(error);
}

function montoDelFormulario(valor: FormDataEntryValue | null, campo: string): { ok: true; valor: string | null } | { ok: false; mensaje: string } {
  const texto = String(valor ?? "").trim();
  const leido = leerMonto(texto ? { tipo: "texto", valor: texto } : { tipo: "vacia" });
  if (leido.tipo === "error") return { ok: false, mensaje: `${campo}: ${leido.mensaje}` };
  return { ok: true, valor: leido.tipo === "monto" ? leido.valor : null };
}

export async function crearProductoAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "crear");

  const costo = montoDelFormulario(formData.get("costo"), "Costo inicial");
  if (!costo.ok) redirect(conAviso(RUTA, "error", costo.mensaje));
  const precio = montoDelFormulario(formData.get("precioVenta"), "Precio de venta");
  if (!precio.ok) redirect(conAviso(RUTA, "error", precio.mensaje));
  const stockTexto = String(formData.get("stockInicial") ?? "").trim();
  const stockInicial = stockTexto === "" ? 0 : enteroDe(stockTexto);

  let resultado;
  let mensajeError: string | null = null;
  try {
    resultado = await crearProducto(empresaId, usuarioId, {
      codigo: String(formData.get("sku") ?? ""),
      nombre: String(formData.get("nombre") ?? ""),
      nombreBase: String(formData.get("nombreBase") ?? ""),
      costo: costo.valor,
      precioVenta: precio.valor,
      stockInicial,
      bodegaId: stockInicial > 0 ? String(formData.get("bodegaId") ?? "") : null,
      // Texto tal cual: crearProducto valida (lista fija y hosts del CSP).
      categoria: String(formData.get("categoria") ?? ""),
      fotoUrl: String(formData.get("fotoUrl") ?? ""),
      operacionId: String(formData.get("operacionId") ?? ""),
    });
  } catch (error) {
    mensajeError = avisoDeError(error);
    if (!mensajeError) throw error;
  }
  if (mensajeError || !resultado) redirect(conAviso(RUTA, "error", mensajeError ?? "No se pudo crear el producto."));
  redirect(
    conAviso(
      RUTA,
      "ok",
      resultado.yaExistia
        ? `Ese producto ya estaba creado (${resultado.codigo}).`
        : `Producto ${resultado.codigo} creado${stockInicial > 0 ? ` con ${stockInicial} unidad(es) de inventario inicial` : ""}.`
    )
  );
}

export type SugerenciaSku = { ok: true; codigo: string } | { ok: false; mensaje: string };

// Solo lectura: no escribe nada, solo propone el siguiente código libre.
export async function sugerirSkuAleatorioAction(nombre: string): Promise<SugerenciaSku> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  try {
    await requierePermiso(usuarioId, empresaId, "inventario", "crear");
  } catch (error) {
    if (error instanceof SinPermisoError) return { ok: false, mensaje: "Tu rol no puede crear SKU." };
    throw error;
  }
  const texto = String(nombre ?? "").trim().slice(0, 200);
  if (!texto) return { ok: false, mensaje: "Escribe primero el nombre del producto." };
  try {
    return { ok: true, codigo: await sugerirSkuAleatorio(empresaId, texto) };
  } catch (error) {
    const mensaje = avisoDeError(error);
    if (!mensaje) throw error;
    return { ok: false, mensaje };
  }
}

export async function editarProductoAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "modificar");

  const skuId = String(formData.get("skuId") ?? "");
  const rutaEdicion = UUID_RE.test(skuId) ? `${RUTA}?editar=${skuId}` : RUTA;
  const codigo = formData.get("codigo");
  // Campo ausente = no se toca (undefined); vacío = se borra.
  const categoria = formData.get("categoria");
  const fotoUrl = formData.get("fotoUrl");
  const nombreBase = formData.get("nombreBase");
  let resultado;
  let mensajeError: string | null = null;
  try {
    resultado = await editarProducto(empresaId, usuarioId, {
      skuId,
      nombre: String(formData.get("nombre") ?? ""),
      codigo: codigo === null ? null : String(codigo),
      categoria: categoria === null ? undefined : String(categoria),
      fotoUrl: fotoUrl === null ? undefined : String(fotoUrl),
      nombreBase: nombreBase === null ? undefined : String(nombreBase),
    });
  } catch (error) {
    mensajeError = avisoDeError(error);
    if (!mensajeError) throw error;
  }
  if (mensajeError || !resultado) redirect(conAviso(rutaEdicion, "error", mensajeError ?? "No se pudo guardar."));
  redirect(conAviso(RUTA, "ok", `Producto ${resultado.codigo} actualizado.`));
}

export type EstadoCargaMasiva =
  | { paso: "inicial" }
  | { paso: "error"; mensaje: string }
  | { paso: "revisar"; vista: VistaPreviaCarga; cargaId: string }
  | { paso: "confirmado"; resultado: ResultadoCargaMasiva };

// El texto pegado o el archivo llegan tal cual: el servidor los vuelve
// a leer siempre (en la vista previa y otra vez al confirmar).
async function filasDeLaCarga(formData: FormData): Promise<{ ok: true; filas: FilaArchivo[] } | { ok: false; mensaje: string }> {
  const archivo = formData.get("archivo");
  if (archivo instanceof File && archivo.size > 0) {
    return filasDeArchivo(archivo.name, Buffer.from(await archivo.arrayBuffer()));
  }
  const texto = String(formData.get("texto") ?? "");
  if (!texto.trim()) return { ok: false, mensaje: "Pega las líneas de productos o elige un archivo .csv o .xlsx." };
  return filasDeTextoPegado(texto);
}

export async function previsualizarCargaMasivaAction(formData: FormData): Promise<EstadoCargaMasiva> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  try {
    await requierePermiso(usuarioId, empresaId, "inventario", "crear");
    const leidas = await filasDeLaCarga(formData);
    if (!leidas.ok) return { paso: "error", mensaje: leidas.mensaje };
    const vista = await previsualizarCargaMasivaProductos(empresaId, usuarioId, leidas.filas, String(formData.get("bodegaId") ?? ""));
    if (vista.rechazo) return { paso: "error", mensaje: vista.rechazo };
    return { paso: "revisar", vista, cargaId: randomUUID() };
  } catch (error) {
    if (error instanceof SinPermisoError) return { paso: "error", mensaje: "Tu rol no puede crear SKU." };
    const mensaje = avisoDeError(error);
    if (!mensaje) throw error;
    return { paso: "error", mensaje };
  }
}

export async function confirmarCargaMasivaAction(formData: FormData): Promise<EstadoCargaMasiva> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  try {
    await requierePermiso(usuarioId, empresaId, "inventario", "crear");
    const leidas = await filasDeLaCarga(formData);
    if (!leidas.ok) return { paso: "error", mensaje: leidas.mensaje };
    const resultado = await confirmarCargaMasivaProductos(
      empresaId,
      usuarioId,
      leidas.filas,
      String(formData.get("bodegaId") ?? ""),
      String(formData.get("cargaId") ?? "")
    );
    return { paso: "confirmado", resultado };
  } catch (error) {
    if (error instanceof SinPermisoError) return { paso: "error", mensaje: "Tu rol no puede crear SKU." };
    const mensaje = avisoDeError(error);
    if (!mensaje) throw error;
    return { paso: "error", mensaje };
  }
}

// Refs #280 — «Actualización masiva»: actualiza productos que ya existen
// desde un .csv/.xlsx (inventario.modificar; costo y precio, además
// finanzas.modificar, que revisa lib). Solo archivo, nunca texto pegado:
// el navegador reenvía el MISMO archivo al confirmar y el servidor lo
// vuelve a leer y planificar desde cero.
export type EstadoActualizacionMasiva =
  | { paso: "inicial" }
  | { paso: "error"; mensaje: string }
  | { paso: "revisar"; vista: VistaActualizacion }
  | { paso: "confirmado"; resultado: ResultadoActualizacion };

async function filasDeLaActualizacion(formData: FormData): Promise<{ ok: true; filas: FilaArchivo[] } | { ok: false; mensaje: string }> {
  const archivo = formData.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) return { ok: false, mensaje: "Elige un archivo .csv o .xlsx." };
  return filasDeArchivo(archivo.name, Buffer.from(await archivo.arrayBuffer()));
}

export async function previsualizarActualizacionMasivaAction(formData: FormData): Promise<EstadoActualizacionMasiva> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  try {
    await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
    const leidas = await filasDeLaActualizacion(formData);
    if (!leidas.ok) return { paso: "error", mensaje: leidas.mensaje };
    const vista = await previsualizarActualizacionMasiva(empresaId, usuarioId, leidas.filas);
    if (vista.rechazo) return { paso: "error", mensaje: vista.rechazo };
    return { paso: "revisar", vista };
  } catch (error) {
    if (error instanceof SinPermisoError) return { paso: "error", mensaje: "Tu rol no puede modificar SKU." };
    const mensaje = avisoDeError(error);
    if (!mensaje) throw error;
    return { paso: "error", mensaje };
  }
}

export async function confirmarActualizacionMasivaAction(formData: FormData): Promise<EstadoActualizacionMasiva> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  let resultado: ResultadoActualizacion;
  try {
    await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
    const leidas = await filasDeLaActualizacion(formData);
    if (!leidas.ok) return { paso: "error", mensaje: leidas.mensaje };
    resultado = await confirmarActualizacionMasiva(empresaId, usuarioId, leidas.filas);
  } catch (error) {
    if (error instanceof SinPermisoError) return { paso: "error", mensaje: "Tu rol no puede modificar SKU." };
    const mensaje = avisoDeError(error);
    if (!mensaje) throw error;
    return { paso: "error", mensaje };
  }
  // La lista de /panel/sku queda al día sin recargar a mano.
  revalidatePath(RUTA);
  return { paso: "confirmado", resultado };
}

// Refs #280 — Archivar / Desarchivar (reversible: inventario.modificar) y
// Eliminar (destructivo: inventario.anular). Cada acción vuelve a revisar
// permiso, empresa y, al eliminar, el código escrito y evaluarSku.
// Al volver se conservan la pestaña y los filtros (q, tipo, orden,
// pagina): antes se iban a Vigentes sin filtros.
function rutaDeVista(formData: FormData): string {
  return rutaListaSku({
    q: formData.get("q"),
    tipo: formData.get("tipo"),
    orden: formData.get("orden"),
    pagina: formData.get("pagina"),
    archivados: formData.get("vista") === "archivados" ? "1" : "",
  });
}

export async function archivarProductoAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
  const ruta = rutaDeVista(formData);
  let resultado;
  let mensajeError: string | null = null;
  try {
    resultado = await archivarProducto(empresaId, usuarioId, String(formData.get("skuId") ?? ""));
  } catch (error) {
    mensajeError = avisoDeError(error);
    if (!mensajeError) throw error;
  }
  if (mensajeError || !resultado) redirect(conAviso(ruta, "error", mensajeError ?? "No se pudo archivar."));
  redirect(
    conAviso(
      ruta,
      "ok",
      resultado.yaEstaba ? `${resultado.codigo} ya estaba archivado.` : `${resultado.codigo} archivado. Lo ves en la pestaña «Archivados»; su stock y su historial se conservan.`
    )
  );
}

export async function desarchivarProductoAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
  // Se queda en Archivados (con sus filtros) para seguir trabajando ahí.
  const ruta = rutaDeVista(formData);
  let resultado;
  let mensajeError: string | null = null;
  try {
    resultado = await desarchivarProducto(empresaId, usuarioId, String(formData.get("skuId") ?? ""));
  } catch (error) {
    mensajeError = avisoDeError(error);
    if (!mensajeError) throw error;
  }
  if (mensajeError || !resultado) redirect(conAviso(ruta, "error", mensajeError ?? "No se pudo desarchivar."));
  redirect(conAviso(ruta, "ok", `${resultado.codigo} desarchivado: vuelve a salir en las listas.`));
}

// Refs #280 — archivar o desarchivar varios SKU de la selección de
// /panel/sku (inventario.modificar). Hasta 25 (la página); cada uno pasa
// por archivarProducto / desarchivarProducto, UNO POR UNO: misma regla,
// mismo bloqueo del componente de kit vigente y una fila de auditoría
// por SKU. Éxito parcial permitido: el aviso lista los que no se
// pudieron. Devuelve la URL (misma pestaña y filtros, con el aviso) y el
// navegador navega sin subir al encabezado.
export async function archivarSkusEnLoteAction(formData: FormData): Promise<{ ruta: string }> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  const ruta = rutaDeVista(formData);
  try {
    await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
  } catch (error) {
    if (error instanceof SinPermisoError) return { ruta: conAviso(ruta, "error", "Tu rol no puede archivar ni desarchivar SKU.") };
    throw error;
  }
  const accionPedida = formData.get("accion");
  if (accionPedida !== "archivar" && accionPedida !== "desarchivar") return { ruta: conAviso(ruta, "error", "Acción no válida.") };
  const { ids, excedente } = parsearIdsLote(formData.getAll("skuId"));

  // Solo para nombrar en el aviso los que fallen (la regla la vuelve a
  // aplicar cada función adentro).
  const evaluaciones = await evaluarSkus(empresaId, ids);
  const resultado: ResultadoLoteSku = { accion: accionPedida, hechos: [], yaEstaban: [], fallidos: [], excedente };
  for (const id of ids) {
    const codigoConocido = evaluaciones.get(id)?.codigo ?? "SKU desconocido";
    try {
      if (accionPedida === "archivar") {
        const r = await archivarProducto(empresaId, usuarioId, id);
        (r.yaEstaba ? resultado.yaEstaban : resultado.hechos).push(r.codigo);
      } else {
        const r = await desarchivarProducto(empresaId, usuarioId, id);
        resultado.hechos.push(r.codigo);
      }
    } catch (error) {
      const motivo = avisoDeError(error);
      if (!motivo) throw error;
      resultado.fallidos.push({ codigo: codigoConocido, motivo });
    }
  }
  const aviso = textoAvisoLote(resultado);
  revalidatePath(RUTA);
  return { ruta: conAviso(ruta, aviso.clave, aviso.mensaje) };
}

export async function eliminarProductoAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "anular");
  const ruta = rutaDeVista(formData);
  let resultado;
  let mensajeError: string | null = null;
  try {
    resultado = await eliminarProducto(empresaId, usuarioId, String(formData.get("skuId") ?? ""), String(formData.get("codigoConfirmacion") ?? ""));
  } catch (error) {
    mensajeError = avisoDeError(error);
    if (!mensajeError) throw error;
  }
  if (mensajeError || !resultado) redirect(conAviso(ruta, "error", mensajeError ?? "No se pudo eliminar."));
  redirect(conAviso(ruta, "ok", `Producto ${resultado.codigo} eliminado.`));
}
