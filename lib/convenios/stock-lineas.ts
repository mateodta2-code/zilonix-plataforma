import { sql } from "drizzle-orm";
import type { dbComoEmpresa } from "@/db/empresa-context";

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

// Disponible HOY de los SKU de un pedido en la bodega de UN convenio de
// bodega, leído por la VENDEDORA con stock_convenio_para_lineas() (Refs #855,
// orden 2000019998006962 de Mango, SKU FULFAR6020). El SKU se busca directo en
// los skus de la dueña, NO en la maestra de la vendedora: antes, un SKU que la
// dueña sí tenía pero que no estaba en la maestra quedaba invisible y la
// tarjeta decía «el SKU no está en el convenio». La clave del mapa es el
// código en mayúscula y sin espacios; un SKU que la dueña no tiene no aparece.
// La función de base valida que el convenio sea de la sesión, activo y de
// bodega: si no, devuelve vacío.
export async function stockConvenioParaLineas(tx: Tx, convenioId: string, skus: string[]): Promise<Map<string, number>> {
  const codigos = [...new Set(skus.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const salida = new Map<string, number>();
  // La función de base acepta hasta 200 códigos por llamada.
  for (let i = 0; i < codigos.length; i += 200) {
    const arreglo = sql`ARRAY[${sql.join(
      codigos.slice(i, i + 200).map((c) => sql`${c}`),
      sql`, `
    )}]::text[]`;
    const filas = (await tx.execute(sql`select sku, disponible from stock_convenio_para_lineas(${convenioId}::uuid, ${arreglo})`)) as unknown as {
      sku: string;
      disponible: number | string;
    }[];
    for (const f of filas) salida.set(f.sku.trim().toUpperCase(), Number(f.disponible));
  }
  return salida;
}
