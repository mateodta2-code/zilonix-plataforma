import { redirect } from "next/navigation";

// Pedido de Franky (28-nov, Refs #280) — «Crear producto (SKU)» es un
// solo módulo en /panel/sku. Esta ruta queda como redirect (reenviando
// la query: q, editar, pagina…) para no romper bookmarks ni enlaces
// viejos. No lee ni escribe nada: el permiso real se revisa en
// /panel/sku. Por eso está en RUTAS_EXENTAS (scripts/verificar-permisos.test.ts).
// Las acciones, BotonSkuAleatorio, CargaMasivaClient y el CSS siguen en
// esta carpeta y los importa /panel/sku.
export default function CrearProductoPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const params = new URLSearchParams();
  for (const [clave, valor] of Object.entries(searchParams)) {
    if (typeof valor === "string" && valor) params.set(clave, valor);
  }
  const query = params.toString();
  redirect(`/panel/sku${query ? `?${query}` : ""}`);
}
