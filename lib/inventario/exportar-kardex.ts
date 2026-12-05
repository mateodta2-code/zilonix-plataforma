import type { EstadoChip } from "@/components/marco/Chip";
import type { FilaTrazabilidad } from "@/lib/inventario/trazabilidad";
import { fechaArchivoBogota, type ValorCsv } from "@/lib/csv-exportar";

// Issue #280 — la descarga (CSV y Excel) de «Trazabilidad de
// inventario», armada con funciones PURAS (sin base ni request): la ruta
// no arma columnas a mano. Las etiquetas viven acá y las importa también
// la pantalla, así la descarga dice lo mismo que la tabla.

export const ETIQUETA_TIPO: Record<string, { texto: string; estado: EstadoChip }> = {
  entrada: { texto: "Entrada", estado: "exito" },
  salida: { texto: "Salida", estado: "peligro" },
  ajuste: { texto: "Ajuste", estado: "aviso" },
  traslado: { texto: "Traslado", estado: "neutro" },
  reserva: { texto: "Reserva", estado: "aviso" },
  liberacion: { texto: "Liberación", estado: "neutro" },
  confirmacion: { texto: "Confirmación", estado: "peligro" },
};

export const ETIQUETA_ORIGEN: Record<string, string> = {
  manual: "Manual",
  recepcion: "Recepción",
  pedido_ml: "Pedido ML",
  traslado: "Traslado",
  devolucion: "Devolución",
  convenio: "Convenio",
};

// Un valor que no esté en la tabla cae al crudo (igual que la pantalla).
export function etiquetaTipo(tipo: string): string {
  return ETIQUETA_TIPO[tipo]?.texto ?? tipo;
}
export function etiquetaOrigen(origen: string): string {
  return ETIQUETA_ORIGEN[origen] ?? origen;
}

// Pedido de Johnny (5-dic): «Pedido ML», «Guía ML» y «Despachado por»
// van antes de Nota, así el responsable sigue al final.
// Pedido de Franky: 13 columnas en español, el producto después del SKU
// y el responsable al final. Sin delta_*, sin referencia (era un UUID
// interno: Origen + Nota ya dicen de dónde viene) y sin correo.
// «Disponible antes/después» (3-dic) van justo después de los saldos
// físicos: una reserva aparta unidades sin moverlas (el saldo no cambia
// pero el disponible sí) y la confirmación baja el saldo sin tocar el
// disponible, que ya se había restado en la reserva.
export const ENCABEZADOS_KARDEX = [
  "Fecha",
  "Tipo",
  "Origen",
  "SKU",
  "Producto",
  "Bodega",
  "Cantidad",
  "Saldo antes",
  "Saldo después",
  "Disponible antes",
  "Disponible después",
  "Pedido ML",
  "Guía ML",
  "Despachado por",
  "Nota",
  "Responsable",
] as const;

export type FilaParaExportar = Pick<
  FilaTrazabilidad,
  "ts" | "tipo" | "origen" | "skuCodigo" | "productoNombre" | "bodegaNombre" | "cantidad" | "saldoAntes" | "saldoDespues" | "saldoDisponible" | "deltaDisponible" | "nota" | "actorTipo" | "responsableNombre" | "pedidoNumero" | "guiaMl" | "despachadoPorNombre"
>;

// Mismo criterio que la pantalla: «Sistema», el nombre o «Persona»
// (usuario borrado). Nunca el correo.
export function responsableParaExportar(f: Pick<FilaTrazabilidad, "actorTipo" | "responsableNombre">): string {
  if (f.actorTipo === "sistema") return "Sistema";
  const nombre = f.responsableNombre?.trim();
  return nombre ? nombre : "Persona";
}

// Cantidad y saldos salen como number: el .xlsx los escribe como celda
// numérica real y el CSV como "-5" / "12345", sin punto de miles (nunca
// toLocaleString: en es-CO el punto es de miles y Excel lo leería mal).
// La fecha es solo el día en Bogotá (fechaArchivoBogota), sin hora.
// saldoDisponible es el disponible DESPUÉS del movimiento: el de antes
// es ese menos deltaDisponible.
export function filaKardexParaExportar(f: FilaParaExportar): ValorCsv[] {
  return [
    fechaArchivoBogota(f.ts),
    etiquetaTipo(f.tipo),
    etiquetaOrigen(f.origen),
    f.skuCodigo,
    f.productoNombre,
    f.bodegaNombre,
    f.cantidad,
    f.saldoAntes,
    f.saldoDespues,
    f.saldoDisponible - f.deltaDisponible,
    f.saldoDisponible,
    f.pedidoNumero ?? "",
    f.guiaMl ?? "",
    f.despachadoPorNombre?.trim() ?? "",
    f.nota ?? "",
    responsableParaExportar(f),
  ];
}

// Encabezados + cuerpo listos para armarCsv / armarXlsx. Si la consulta
// se recortó, el aviso va como una fila extra de texto (igual que antes).
export function armarDescargaKardex(
  filas: FilaParaExportar[],
  recorte: { recortado: boolean; tope: number }
): { encabezados: string[]; cuerpo: ValorCsv[][] } {
  const cuerpo = filas.map(filaKardexParaExportar);
  if (recorte.recortado) cuerpo.push([`Archivo recortado a ${recorte.tope} filas: filtra por SKU, bodega o fechas para ver el resto`]);
  return { encabezados: [...ENCABEZADOS_KARDEX], cuerpo };
}
