import { categoriasItemsMl, leerCategoriaMl, PATRON_ID_CATEGORIA } from "@/lib/ml/cliente";
import { obtenerAccessTokenVigente } from "@/lib/ml/cuentas";

// En vivo · ranking «Por categoría» (4-dic, pedido del usuario: «el dato
// de categoría se puede sacar de ML, no del SKU?»). La categoría de cada
// venta de Mercado Libre sale de la publicación misma: GET /items
// (multiget, attributes=id,category_id, ya usado en Optimización ·
// Rendimiento) → GET /categories/{id} (público) → el PRIMER nodo de
// path_from_root, la categoría principal del árbol de ML (p. ej. «Hogar,
// Muebles y Jardín»). Así el vendedor no tiene que llenar nada.
//
// En vivo refresca cada 20 s: las dos respuestas se guardan en memoria
// del proceso (la categoría de una publicación casi nunca cambia y el
// árbol de ML tampoco). No es dato de ninguna empresa: un id de
// publicación y su categoría son públicos en ML, así que el caché es
// compartido. Una falla (cuenta por reconectar, ML caído) nunca tumba En
// vivo: esas ventas salen «sin categoría» y se reintenta más tarde.

const MAX_ITEMS = 20_000;
const MAX_CATEGORIAS = 5_000;
// Tras una falla, no se vuelve a pedir lo mismo antes de esto.
const ESPERA_TRAS_FALLA_MS = 10 * 60 * 1000;
// Lo que En vivo espera como máximo en un refresco; lo que no alcance
// sigue en segundo plano y aparece en el refresco siguiente.
const PRESUPUESTO_MS = 3_000;
const CATEGORIAS_A_LA_VEZ = 5;

const categoriaDeItem = new Map<string, string>(); // itemId → categoryId
const raizDeCategoria = new Map<string, string>(); // categoryId → nombre de la categoría principal
const fallas = new Map<string, number>(); // clave → momento de la falla
const enCurso = new Map<string, Promise<void>>(); // clave → trabajo pendiente (sin duplicar)

function guardar<K, V>(mapa: Map<K, V>, clave: K, valor: V, maximo: number): void {
  if (mapa.size >= maximo && !mapa.has(clave)) {
    const primera = mapa.keys().next();
    if (!primera.done) mapa.delete(primera.value);
  }
  mapa.set(clave, valor);
}

function fallaReciente(clave: string, ahora: number): boolean {
  const t = fallas.get(clave);
  return t !== undefined && ahora - t < ESPERA_TRAS_FALLA_MS;
}

const avisados = new Set<string>();
function avisar(motivo: string, error: unknown): void {
  const nombre = error instanceof Error ? error.name : "desconocido";
  const clave = `${motivo}:${nombre}`;
  if (avisados.has(clave) || avisados.size > 50) return;
  avisados.add(clave);
  console.warn(`[categoria-raiz] ${motivo} (${nombre}); esas ventas salen sin categoría`);
}

async function resolverItemsDeCuenta(empresaId: string, cuentaId: string, itemIds: string[]): Promise<void> {
  const clave = `cuenta:${cuentaId}`;
  try {
    const token = await obtenerAccessTokenVigente(empresaId, cuentaId);
    const mapa = await categoriasItemsMl(itemIds, token);
    for (const [item, categoria] of mapa) guardar(categoriaDeItem, item, categoria, MAX_ITEMS);
    // Las que ML no devolvió (publicación borrada, de otra cuenta): no se
    // insiste en cada refresco.
    const ahora = Date.now();
    for (const item of itemIds) if (!mapa.has(item)) fallas.set(`item:${item}`, ahora);
  } catch (error) {
    fallas.set(clave, Date.now());
    avisar("no se pudo leer la categoría de las publicaciones", error);
  }
}

async function resolverCategoria(categoryId: string): Promise<void> {
  try {
    const detalle = await leerCategoriaMl(categoryId);
    const raiz = detalle.pathFromRoot[0]?.name ?? detalle.categoryName;
    guardar(raizDeCategoria, categoryId, raiz, MAX_CATEGORIAS);
  } catch (error) {
    fallas.set(`cat:${categoryId}`, Date.now());
    avisar("no se pudo leer una categoría de ML", error);
  }
}

function unaVez(clave: string, trabajo: () => Promise<void>): Promise<void> {
  const previo = enCurso.get(clave);
  if (previo) return previo;
  const p = trabajo().finally(() => enCurso.delete(clave));
  enCurso.set(clave, p);
  return p;
}

async function resolver(empresaId: string, porCuenta: Map<string, string[]>): Promise<void> {
  const ahora = Date.now();
  await Promise.all(
    [...porCuenta.entries()].map(([cuentaId, items]) => {
      const faltan = items.filter((i) => !categoriaDeItem.has(i) && !fallaReciente(`item:${i}`, ahora));
      if (faltan.length === 0 || fallaReciente(`cuenta:${cuentaId}`, ahora)) return Promise.resolve();
      return unaVez(`cuenta:${cuentaId}`, () => resolverItemsDeCuenta(empresaId, cuentaId, faltan));
    })
  );
  const categorias = new Set<string>();
  for (const items of porCuenta.values())
    for (const i of items) {
      const c = categoriaDeItem.get(i);
      if (c && PATRON_ID_CATEGORIA.test(c) && !raizDeCategoria.has(c) && !fallaReciente(`cat:${c}`, Date.now())) categorias.add(c);
    }
  const lista = [...categorias];
  for (let i = 0; i < lista.length; i += CATEGORIAS_A_LA_VEZ) {
    await Promise.all(lista.slice(i, i + CATEGORIAS_A_LA_VEZ).map((c) => unaVez(`cat:${c}`, () => resolverCategoria(c))));
  }
}

// Categoría principal de ML de cada publicación, por cuenta de ML (cada
// cuenta lee sus publicaciones con su propio token). Devuelve solo las que
// ya se conocen; las demás no están en el mapa (el llamador las cuenta
// como «sin categoría»).
export async function categoriasRaizDeItems(empresaId: string, porCuenta: Map<string, string[]>): Promise<Map<string, string>> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<void>((r) => {
    reloj = setTimeout(r, PRESUPUESTO_MS);
  });
  // Lo que no termine a tiempo sigue solo y llena el caché para el
  // próximo refresco; sus errores ya se atrapan adentro.
  await Promise.race([resolver(empresaId, porCuenta), limite]);
  if (reloj) clearTimeout(reloj);

  const resultado = new Map<string, string>();
  for (const items of porCuenta.values())
    for (const i of items) {
      const c = categoriaDeItem.get(i);
      const raiz = c ? raizDeCategoria.get(c) : undefined;
      if (raiz) resultado.set(i, raiz);
    }
  return resultado;
}

// Solo para pruebas: deja el caché vacío entre casos.
export function vaciarCacheCategoriasRaiz(): void {
  categoriaDeItem.clear();
  raizDeCategoria.clear();
  fallas.clear();
  enCurso.clear();
}
