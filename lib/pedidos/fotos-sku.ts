import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { db } from "@/db";
import { skus } from "@/db/schema";
import { normalizarSkuCodigo } from "@/lib/sku-normalizar";
import { motivoFotoUrlInvalida } from "@/lib/inventario/categorias-foto-producto";

type Tx = typeof db;

// skus.codigo se guarda como upper(btrim); Falabella manda códigos mixtos
// (p. ej. «FULPer6261»). El mapa se indexa por el código normalizado y quien
// consulta debe usar claveSkuFoto(sku) para leerlo.
export function claveSkuFoto(codigo: string | null | undefined): string | null {
  if (typeof codigo !== "string") return null;
  const n = codigo.trim().toUpperCase();
  return n === "" ? null : normalizarSkuCodigo(n);
}

// Issue #805 — respaldo cuando una línea de pedido no trae foto: la foto
// propia del SKU (skus.foto_url, ya validada como https y de un host que
// deja el CSP). Una consulta parametrizada con inArray, dentro de la
// transacción RLS de quien llama. Código → URL; los SKU sin foto no salen.
export async function fotosPorCodigoSku(tx: Tx, empresaId: string, codigos: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(codigos.map(claveSkuFoto).filter((c): c is string => c !== null))];
  const mapa = new Map<string, string>();
  if (unicos.length === 0) return mapa;
  const filas = await tx
    .select({ codigo: skus.codigo, fotoUrl: skus.fotoUrl })
    .from(skus)
    .where(and(eq(skus.empresaId, empresaId), inArray(skus.codigo, unicos), isNotNull(skus.fotoUrl)));
  for (const f of filas) if (f.fotoUrl && motivoFotoUrlInvalida(f.fotoUrl) === null) mapa.set(f.codigo, f.fotoUrl);
  return mapa;
}

// Foto de Falabella (MainImage guardado en el item) solo si el CSP la deja
// mostrar; si no, no se usa (cae a la foto del SKU o al respaldo de marca).
export function fotoMostrable(url: unknown): string | null {
  return typeof url === "string" && url !== "" && motivoFotoUrlInvalida(url) === null ? url : null;
}
