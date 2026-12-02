import { eq } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { configuracionFinanzas } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { enmascararCorreo, enmascararWhatsapp } from "@/lib/finanzas/enmascarar";
import { MontoInvalidoError, validarMonto } from "@/lib/finanzas/montos";
import { requierePermiso } from "@/lib/permisos";

// Issue #125 — una fila por empresa. Sin fila, no hay configuración:
// esta lectura devuelve null y no rellena 19 % de IVA, ni 3 días, ni
// avisos apagados. El issue deja esos defaults de "sin fila" a decidir
// y dice explícitamente que no se asume 19 %. El 3 de
// plazo_vencimiento_dias es el default de la columna cuando la fila
// sí se inserta sin ese campo, no un valor que se invente al leer.
//
// Quién puede editarla (`requierePermiso` de configuracion) es la
// pantalla del issue #126. Acá no hay ruta.

export type DatosConfiguracionFinanzas = {
  flexValor: string | null;
  ivaPublicidad: string | null;
  plazoVencimientoDias: number;
  avisoDiasAntes: number | null;
  avisoCorreoActivo: boolean | null;
  avisoWhatsappActivo: boolean | null;
  avisoCorreoDestino: string | null;
  avisoWhatsappDestino: string | null;
};

export type ConfiguracionFinanzas = DatosConfiguracionFinanzas & {
  id: string;
  empresaId: string;
  actualizadaTs: Date;
  actualizadaPor: string | null;
};

function filaADatos(fila: {
  flexValor: string | null;
  ivaPublicidad: string | null;
  plazoVencimientoDias: number;
  avisoDiasAntes: number | null;
  avisoCorreoActivo: boolean | null;
  avisoWhatsappActivo: boolean | null;
  avisoCorreoDestino: string | null;
  avisoWhatsappDestino: string | null;
}): DatosConfiguracionFinanzas {
  return {
    flexValor: fila.flexValor,
    ivaPublicidad: fila.ivaPublicidad,
    plazoVencimientoDias: fila.plazoVencimientoDias,
    avisoDiasAntes: fila.avisoDiasAntes,
    avisoCorreoActivo: fila.avisoCorreoActivo,
    avisoWhatsappActivo: fila.avisoWhatsappActivo,
    avisoCorreoDestino: fila.avisoCorreoDestino,
    avisoWhatsappDestino: fila.avisoWhatsappDestino,
  };
}

// Lo que va a la bitácora. Correo y WhatsApp, enmascarados. El resto
// son cifras de la empresa, no secretos.
export function textoAuditoriaConfiguracion(datos: DatosConfiguracionFinanzas): string {
  const bandera = (valor: boolean | null) => (valor === null ? "" : valor ? "1" : "0");
  return [
    `flex=${datos.flexValor ?? ""}`,
    `iva=${datos.ivaPublicidad ?? ""}`,
    `plazo=${datos.plazoVencimientoDias}`,
    `aviso_dias=${datos.avisoDiasAntes ?? ""}`,
    `correo_activo=${bandera(datos.avisoCorreoActivo)}`,
    `whatsapp_activo=${bandera(datos.avisoWhatsappActivo)}`,
    `correo=${datos.avisoCorreoDestino ? enmascararCorreo(datos.avisoCorreoDestino) : ""}`,
    `whatsapp=${datos.avisoWhatsappDestino ? enmascararWhatsapp(datos.avisoWhatsappDestino) : ""}`,
  ].join(" ");
}

export async function leerConfiguracionFinanzas(empresaId: string): Promise<ConfiguracionFinanzas | null> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [fila] = await tx.select().from(configuracionFinanzas).where(eq(configuracionFinanzas.empresaId, empresaId));
    if (!fila) return null;
    return {
      id: fila.id,
      empresaId: fila.empresaId,
      actualizadaTs: fila.actualizadaTs,
      actualizadaPor: fila.actualizadaPor,
      ...filaADatos(fila),
    };
  });
}

export async function guardarConfiguracionFinanzas(
  empresaId: string,
  usuarioId: string,
  datos: DatosConfiguracionFinanzas
): Promise<{ id: string }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [previa] = await tx.select().from(configuracionFinanzas).where(eq(configuracionFinanzas.empresaId, empresaId));
    let id: string;
    const valores = {
      flexValor: datos.flexValor,
      ivaPublicidad: datos.ivaPublicidad,
      plazoVencimientoDias: datos.plazoVencimientoDias,
      avisoDiasAntes: datos.avisoDiasAntes,
      avisoCorreoActivo: datos.avisoCorreoActivo,
      avisoWhatsappActivo: datos.avisoWhatsappActivo,
      avisoCorreoDestino: datos.avisoCorreoDestino,
      avisoWhatsappDestino: datos.avisoWhatsappDestino,
      actualizadaPor: usuarioId,
      actualizadaTs: new Date(),
    };
    if (!previa) {
      const [fila] = await tx
        .insert(configuracionFinanzas)
        .values({ empresaId, ...valores })
        .returning({ id: configuracionFinanzas.id });
      id = fila.id;
    } else {
      id = previa.id;
      await tx.update(configuracionFinanzas).set(valores).where(eq(configuracionFinanzas.id, id));
    }

    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: previa ? "modificar" : "crear",
      entidad: "configuracion_finanzas",
      entidadId: id,
      detalle: previa ? "Actualizó la configuración de finanzas." : "Creó la configuración de finanzas.",
      valorAnterior: previa ? textoAuditoriaConfiguracion(filaADatos(previa)) : undefined,
      valorNuevo: textoAuditoriaConfiguracion(datos),
    });
    return { id };
  });
}

// Issue #126 (slice urgente, Sharel 30-oct) — solo el valor Flex, desde
// /panel/finanzas/configuracion. Sin él, las ventas Flex no se congelan
// (alerta flex_sin_valor en congelar.ts). Guarda SOLO flex_valor: el
// resto de la fila (IVA, plazo, avisos) queda como estaba. Sin fila, se
// crea con el plazo por defecto de la columna (3) y lo demás vacío, igual
// que un insert sin esos campos. Pide finanzas.modificar acá también
// (no solo en la acción). No toca ventas ya congeladas: el valor aplica
// a las que se congelen desde ahora.
export async function guardarValorFlex(empresaId: string, usuarioId: string, flexValor: string): Promise<{ id: string }> {
  await requierePermiso(usuarioId, empresaId, "finanzas", "modificar");
  const valor = validarMonto(flexValor, "Valor Flex");
  if (valor === null) throw new MontoInvalidoError("Valor Flex");
  const previa = await leerConfiguracionFinanzas(empresaId);
  const base: DatosConfiguracionFinanzas = previa
    ? filaADatos(previa)
    : {
        flexValor: null,
        ivaPublicidad: null,
        plazoVencimientoDias: 3,
        avisoDiasAntes: null,
        avisoCorreoActivo: null,
        avisoWhatsappActivo: null,
        avisoCorreoDestino: null,
        avisoWhatsappDestino: null,
      };
  return guardarConfiguracionFinanzas(empresaId, usuarioId, { ...base, flexValor: valor });
}

// Issue #126 / #143 — IVA de publicidad (%) desde Finanzas → Configuración.
// La columna iva_publicidad es numeric(5,2) con check 0–100 (migración
// 0012), nullable y sin default: el issue #125 pide no asumir 19 %.
// Se valida como texto, sin pasar por float, para que «19,00» y «19.00»
// guarden exactamente lo mismo. No se usa leerMonto/validarMonto: esos
// leen montos en pesos («10.000» = diez mil), y acá el punto o la coma
// son el separador decimal de un porcentaje.
export class IvaPublicidadInvalidoError extends Error {
  constructor() {
    super("IVA de publicidad: tiene que ser un porcentaje entre 0 y 100, con hasta 2 decimales.");
    this.name = "IvaPublicidadInvalidoError";
  }
}

// «19», «19.0», «19.00» o «19,00» → "19.00". Vacío (o solo espacios) →
// null: es la forma de volver a «sin configurar». Lanza
// IvaPublicidadInvalidoError si es negativo, tiene más de 2 decimales o
// pasa de 100.
export function normalizarIvaPublicidad(texto: string): string | null {
  const recortado = texto.trim();
  if (recortado === "") return null;
  const coincidencia = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(recortado);
  if (!coincidencia) throw new IvaPublicidadInvalidoError();
  const entero = BigInt(coincidencia[1]);
  const decimales = (coincidencia[2] ?? "").padEnd(2, "0");
  const centesimas = entero * BigInt(100) + BigInt(decimales);
  if (centesimas > BigInt(10000)) throw new IvaPublicidadInvalidoError();
  return `${entero.toString()}.${decimales}`;
}

// Guarda SOLO iva_publicidad: Flex, plazo y avisos quedan como estaban.
// Sin fila, se crea con los mismos defaults que guardarValorFlex (Flex
// vacío, plazo 3). Vacío → null: con fila, deja iva_publicidad en null sin
// tocar el resto; sin fila, no crea nada (sigue «sin configurar»). Pide
// finanzas.modificar acá también, antes de validar o leer nada. Lo usan Inicio (Inv. con IVA, ROI) y la utilidad después
// de publicidad vía leerConfiguracionFinanzas; esas fórmulas no cambian.
export async function guardarIvaPublicidad(empresaId: string, usuarioId: string, iva: string): Promise<{ id: string | null; ivaPublicidad: string | null }> {
  await requierePermiso(usuarioId, empresaId, "finanzas", "modificar");
  const ivaPublicidad = normalizarIvaPublicidad(iva);
  const previa = await leerConfiguracionFinanzas(empresaId);
  if (!previa && ivaPublicidad === null) return { id: null, ivaPublicidad: null };
  const base: DatosConfiguracionFinanzas = previa
    ? filaADatos(previa)
    : {
        flexValor: null,
        ivaPublicidad: null,
        plazoVencimientoDias: 3,
        avisoDiasAntes: null,
        avisoCorreoActivo: null,
        avisoWhatsappActivo: null,
        avisoCorreoDestino: null,
        avisoWhatsappDestino: null,
      };
  const { id } = await guardarConfiguracionFinanzas(empresaId, usuarioId, { ...base, ivaPublicidad });
  return { id, ivaPublicidad };
}
