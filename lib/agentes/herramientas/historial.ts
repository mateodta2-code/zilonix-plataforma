import { desc, isNotNull } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { consejoSesiones } from "@/db/schema";

// ver_consejo_historial — resúmenes de las sesiones anteriores.
export async function verConsejoHistorial(parametros: unknown) {
  const pedido = Number((parametros as { limite?: unknown } | null)?.limite);
  const limite = Number.isInteger(pedido) && pedido >= 1 && pedido <= 20 ? pedido : 5;
  const filas = await dbSuperadmin
    .select({ tema: consejoSesiones.tema, estado: consejoSesiones.estado, resumen: consejoSesiones.resumenFinal, fecha: consejoSesiones.creadoTs })
    .from(consejoSesiones)
    .where(isNotNull(consejoSesiones.resumenFinal))
    .orderBy(desc(consejoSesiones.creadoTs))
    .limit(limite);
  return { sesiones: filas };
}
