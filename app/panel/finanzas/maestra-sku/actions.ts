"use server";

import { redirect } from "next/navigation";
import {
  AliasFalabellaRepetidoError,
  CostoSkuNoEliminableError,
  eliminarCostoSku,
  eliminarCostosSkuVarios,
  guardarCostoSku,
  leerCostoSku,
  normalizarSkuCodigo,
  SkuCodigoInvalidoError,
} from "@/lib/costos-sku";
import { conMensaje, usuarioYEmpresaActiva } from "@/lib/finanzas/contexto-accion";
import { congelarVentasPendientesPorSku, textoResumenAplicarCostos } from "@/lib/finanzas/aplicar-costos-maestra";
import { MontoInvalidoError } from "@/lib/finanzas/montos";
import { leerMonto } from "@/lib/importar-archivo";
import { requierePermiso } from "@/lib/permisos";
import { TerceroNoEncontradoError } from "@/lib/terceros";

// Issue #128 (Z-FIN-06) — editar una fila de la tabla maestra en
// pantalla. A diferencia del archivo, acá la persona ve el valor
// guardado: un campo vacío lo vacía (costo vacío = sin costo; packing
// vacío = usa el del proveedor). lib/costos-sku.ts aplica las reglas de
// ceros y deja el rastro en `auditoria`.

const CAMPOS_MONTO = [
  ["costo", "Costo"],
  ["empaque", "Packing propio"],
  ["envioAgencia", "Envío agencia"],
  ["precioMinimoUnidad", "Precio mínimo x1"],
  ["precioMinimoComboX2", "Precio mínimo x2"],
  ["precioMinimoComboX3", "Precio mínimo x3"],
  ["precioVenta", "Precio de venta"],
] as const;

// Issue #128 (JCR, dic-2026) — las ventas sin congelar de ese SKU (y sus
// combos X2/X3) toman el costo apenas se guarda la fila. Un fallo acá no
// deshace la fila, que ya quedó guardada.
async function aplicarCostosDeFila(empresaId: string, usuarioId: string, sku: string): Promise<string> {
  try {
    const resumen = await congelarVentasPendientesPorSku({ empresaId, usuarioId, skus: [sku], origen: "fila_manual" });
    const total = resumen.congeladas + resumen.sinCodigo + resumen.sinCostoEnMaestra + resumen.otrasReglas;
    const partes: string[] = [];
    if (total > 0) partes.push(`Ventas: ${textoResumenAplicarCostos(resumen)}`);
    if (resumen.congeladasConCostoDistinto > 0) {
      partes.push(`${resumen.congeladasConCostoDistinto} venta(s) ya congeladas tienen otro costo: revísalas en Finanzas → Ventas → Recalcular costo.`);
    }
    return partes.join(" ");
  } catch (error) {
    console.error("[maestra-sku] no se pudieron aplicar los costos a las ventas pendientes:", error instanceof Error ? error.message : "error desconocido");
    return "No se pudo aplicar el costo a las ventas pendientes: usa «Aplicar costos de la maestra» en Finanzas → Ventas.";
  }
}

export async function guardarFilaMaestraAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "finanzas", "modificar");

  const skuTexto = String(formData.get("sku") ?? "");
  const esNueva = formData.get("nueva") === "1";
  const volverAlFormulario = `/panel/finanzas/maestra-sku/editar${esNueva ? "" : `?sku=${encodeURIComponent(skuTexto)}`}`;

  let destino: string;
  try {
    const sku = normalizarSkuCodigo(skuTexto);
    if (esNueva && (await leerCostoSku(empresaId, sku))) {
      redirect(conMensaje(volverAlFormulario, "error", `El SKU ${sku} ya está en la tabla maestra: edítalo desde la lista.`));
    }

    const datos: Record<string, string | null> = {};
    for (const [campo, etiqueta] of CAMPOS_MONTO) {
      const leido = leerMonto({ tipo: "texto", valor: String(formData.get(campo) ?? "") });
      if (leido.tipo === "error") throw new MontoInvalidoError(etiqueta);
      datos[campo] = leido.tipo === "monto" ? leido.valor : null;
    }
    const nombreProducto = String(formData.get("nombreProducto") ?? "").trim().slice(0, 300) || null;
    const terceroId = String(formData.get("terceroId") ?? "") || null;
    // Vacío limpia el alias (lib/costos-sku.ts lo normaliza).
    const skuFalabella = String(formData.get("skuFalabella") ?? "").slice(0, 120);

    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: sku, datos: { ...datos, nombreProducto, terceroId, skuFalabella }, fuente: "manual" });
    destino = conMensaje("/panel/finanzas/maestra-sku", "ok", `SKU ${sku} guardado. ${await aplicarCostosDeFila(empresaId, usuarioId, sku)}`.trim());
  } catch (error) {
    if (
      error instanceof MontoInvalidoError ||
      error instanceof SkuCodigoInvalidoError ||
      error instanceof TerceroNoEncontradoError ||
      error instanceof AliasFalabellaRepetidoError
    ) {
      destino = conMensaje(volverAlFormulario, "error", error.message);
    } else {
      throw error;
    }
  }
  redirect(destino);
}

// Solo se vuelve a una ruta de la maestra (nunca a una URL que mande la
// petición): la lista con sus filtros o el formulario de edición.
function rutaDeVuelta(formData: FormData): string {
  const volver = String(formData.get("volver") ?? "");
  return volver.startsWith("/panel/finanzas/maestra-sku") && !volver.startsWith("//") ? volver : "/panel/finanzas/maestra-sku";
}

// Rama sharel/maestra-eliminar-sku (Refs #127) — borra una fila de la
// maestra solo si no tiene usos; lib/costos-sku.ts evalúa y audita.
export async function eliminarFilaMaestraAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "finanzas", "modificar");

  const skuTexto = String(formData.get("sku") ?? "");
  let destino: string;
  try {
    const { sku } = await eliminarCostoSku({
      empresaId,
      usuarioId,
      skuCodigo: skuTexto,
      codigoConfirmacion: String(formData.get("codigoConfirmacion") ?? ""),
    });
    destino = conMensaje("/panel/finanzas/maestra-sku", "ok", `SKU ${sku} eliminado de la tabla maestra.`);
  } catch (error) {
    if (error instanceof CostoSkuNoEliminableError || error instanceof SkuCodigoInvalidoError) {
      destino = conMensaje(rutaDeVuelta(formData), "error", error.message);
    } else {
      throw error;
    }
  }
  redirect(destino);
}

// Varios seleccionados en la página actual: uno por uno, borra solo los
// libres y lista los bloqueados con su motivo.
export async function eliminarVariasFilasMaestraAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "finanzas", "modificar");

  const volver = rutaDeVuelta(formData);
  let destino: string;
  try {
    const { eliminados, bloqueados } = await eliminarCostosSkuVarios({
      empresaId,
      usuarioId,
      skuCodigos: formData.getAll("skus").map(String),
      confirmacion: String(formData.get("confirmacion") ?? ""),
    });
    // Con algo borrado, la página actual puede quedar vacía: se vuelve al
    // inicio de la lista. Sin nada borrado, a donde estaba.
    let ruta = eliminados.length ? "/panel/finanzas/maestra-sku" : volver;
    if (eliminados.length) ruta = conMensaje(ruta, "ok", `${eliminados.length} SKU eliminados de la tabla maestra.`);
    if (bloqueados.length) {
      // conMensaje corta a 200 caracteres: se listan los primeros y se
      // dice cuántos más quedaron.
      const primeros = bloqueados.slice(0, 3).map((b) => `${b.sku}: ${b.resumen}`).join("; ");
      const resto = bloqueados.length > 3 ? ` y ${bloqueados.length - 3} más` : "";
      ruta = conMensaje(ruta, "error", `${bloqueados.length} no se eliminaron (${primeros}${resto}).`);
    }
    destino = ruta;
  } catch (error) {
    if (error instanceof CostoSkuNoEliminableError || error instanceof SkuCodigoInvalidoError) {
      destino = conMensaje(volver, "error", error.message);
    } else {
      throw error;
    }
  }
  redirect(destino);
}
