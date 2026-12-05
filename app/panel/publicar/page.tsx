import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { desc, eq } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { productosMl } from "@/db/schema";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerMiMembresia } from "@/lib/membresias";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { listarCuentasConectadas } from "@/lib/ml/cuentas";
import { listarCuentasConectadas as listarCuentasFalabella } from "@/lib/falabella/cuentas";
import { listarPublicaciones as listarPublicacionesFalabella } from "@/lib/falabella/publicaciones";
import { marcarPublicacionesColgadas } from "@/lib/ml/publicar";
import { linkHttpSeguro } from "@/lib/ml/listadoCliente";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { PaginaPublicar } from "./PaginaPublicar";
import type { ProductoHistorial } from "./HistorialPublicaciones";
import { importarItemCompleto } from "./importadores/importar-item";
import type { ItemImportado } from "./formulario-logica";
import { cloudinaryConfigurado } from "@/lib/cloudinary";
import { esStaging } from "@/lib/entorno";

// Parte 2 (página única, estructura de Zilonix OS) — reemplaza las 4
// pantallas sueltas de la Parte 1 (/panel/publicar historial,
// /nuevo, /[id], /clip) por UNA sola, de arriba a abajo. Esta página
// (Server Component) solo resuelve sesión/empresa/permiso, trae las
// cuentas conectadas y el historial (últimos 50), y lee el único juego
// de query params que todavía puede llegar de afuera: el prefill de
// Investigación (titulo/precio/foto, reenviado por el redirect de
// /nuevo — ver ese page.tsx). El módulo de Clip se retiró por completo
// (pedido de Mateo); /clip solo redirige acá para no romper links
// viejos. Todo el estado INTERACTIVO (qué cuenta está marcada, qué
// producto se cargó para reintentar...) vive en PaginaPublicar.tsx
// ("use client"), porque "Cargar/Reintentar" y "Duplicar" necesitan
// repoblar el formulario de arriba SIN navegar — no hay forma de hacer
// eso con una Server Action sola.
export default async function PublicarPage({
  searchParams,
}: {
  searchParams: {
    titulo?: string;
    precio?: string;
    foto?: string;
    importarItemId?: string;
    importarCuentaId?: string;
    importarOrigen?: string;
    importarSkuNoEncontrado?: string;
    canva?: string;
    codigo?: string;
  };
}) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) redirect("/crear-empresa");

  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    const miMembresia = await obtenerMiMembresia(usuario.id, empresa.id);
    return <SinAcceso mensaje={`Tu rol (${miMembresia?.rolNombre ?? "sin rol"}) no tiene acceso a esta pantalla.`} />;
  }

  const cuentas = (await listarCuentasConectadas(empresa.id)).filter((c) => !c.desconectadaTs);

  // Filas «Publicando…» de hace más de 10 min nunca van a terminar: se
  // cierran como con_errores ANTES de leer el historial.
  await marcarPublicacionesColgadas(empresa.id).catch((error) => console.error("No se pudieron cerrar las publicaciones colgadas:", error instanceof Error ? error.message : error));

  const cuentasFalabella = (await listarCuentasFalabella(empresa.id)).filter((c) => !c.desconectadaTs);
  const nombreCuentaFalabella = new Map(cuentasFalabella.map((c) => [c.id, c.nickname]));
  const historialFalabella = (await listarPublicacionesFalabella(empresa.id)).map((p) => ({
    id: p.id,
    cuenta: nombreCuentaFalabella.get(p.cuentaFalabellaId) ?? "Falabella",
    cuentaId: p.cuentaFalabellaId,
    sku: p.sku,
    titulo: p.titulo,
    estado: p.estado,
    borrador: p.borrador,
    errores: p.errores,
    creadoTs: p.creadoTs.toISOString(),
  }));

  const filasHistorial = await dbComoEmpresa(empresa.id, (tx) =>
    tx.select().from(productosMl).where(eq(productosMl.empresaId, empresa.id)).orderBy(desc(productosMl.creadoTs)).limit(50)
  );
  // Punto 8 del pedido — "Paginar o limitar a los últimos 50" (arriba,
  // .limit(50)); acá solo se adapta la forma de la fila (jsonb ya
  // viene tipado por db/schema.ts, timestamp pasa a ISO string al
  // cruzar a un componente cliente) — nunca una consulta nueva.
  const historial: ProductoHistorial[] = filasHistorial.map((p) => ({
    id: p.id,
    titulo: p.titulo,
    estado: p.estado,
    creadoTs: p.creadoTs.toISOString(),
    precio: p.precio,
    stock: p.stock,
    condicion: p.condicion,
    envioGratis: p.envioGratis,
    sku: p.sku,
    dimensiones: p.dimensiones,
    imagenes: p.imagenes,
    atributosExtra: p.atributosExtra,
    categoriasOverride: p.categoriasOverride,
    variantes: p.variantes,
    porCuenta: p.porCuenta,
    cuentasSeleccionadas: p.cuentasSeleccionadas,
    resultado: p.resultado,
    modoPrueba: p.modoPrueba,
  }));

  // Punto 8 del pedido original (Investigación → Publicar, ya
  // vigente desde la Parte 1) — título/precio van directo a un
  // <input> de React (nunca innerHTML); la foto se sanea con
  // linkHttpSeguro (mismo helper de siempre) antes de usarla.
  const prefillNuevo = {
    titulo: (searchParams.titulo ?? "").slice(0, 60),
    precio: searchParams.precio && Number.isFinite(Number(searchParams.precio)) ? searchParams.precio : "",
    foto: linkHttpSeguro(searchParams.foto ?? null) ?? "",
  };

  // Parte 3, punto A — importarItemId/importarCuentaId llegan de
  // importadores/actions.ts (por SKU, ver importarOrigen).
  // El lookup real (importarItemCompleto) sigue siendo SOLO del
  // servidor (token de la cuenta).
  // null = Mercado Libre no deja traer ese ítem por la API (403/404,
  // típico de una publicación ajena) — nunca se reintenta scrapeando.
  let itemImportado: ItemImportado | null = null;
  let errorImportacion: string | undefined;
  const cuentaImportar = cuentas.find((c) => c.id === searchParams.importarCuentaId);
  if (cuentaImportar && searchParams.importarItemId) {
    // La página nunca debe lanzar por esto (401/429/cuenta desconectada).
    try {
      itemImportado = await importarItemCompleto(empresa.id, cuentaImportar.id, searchParams.importarItemId);
    } catch (error) {
      console.error("[publicar] no se pudo traer la publicación importada:", error instanceof Error ? error.message.slice(0, 300) : "error desconocido");
      errorImportacion = "No se pudo traer la publicación importada (Mercado Libre no respondió o la cuenta necesita reconectarse).";
    }
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Publicar en Mercado Libre y Falabella"
        descripcion="Elige las cuentas destino — cada una tiene su propio título, descripción y foto de portada. Precio, stock, SKU y el resto de fotos son iguales para todas. Publicación tipo Premium con garantía del vendedor de 30 días, siempre."
      />
      <PaginaPublicar
        empresaId={empresa.id}
        cuentas={cuentas.map((c) => ({ id: c.id, nickname: c.nickname, siteId: c.siteId, moneda: c.moneda, idioma: c.idioma }))}
        cuentasFalabella={cuentasFalabella.map((c) => ({ id: c.id, nickname: c.nickname, siteId: "FACO", moneda: "COP", idioma: "es" }))}
        historialFalabella={historialFalabella}
        historial={historial}
        prefillNuevo={prefillNuevo}
        itemImportado={itemImportado}
        importarOrigen={searchParams.importarOrigen ?? ""}
        importarSkuNoEncontrado={searchParams.importarSkuNoEncontrado ?? ""}
        errorImportacion={errorImportacion}
        cloudinaryConfigurado={cloudinaryConfigurado()}
        canva={searchParams.canva ?? ""}
        canvaCodigo={searchParams.codigo ?? ""}
        modoPruebaPorDefecto={esStaging()}
      />
    </>
  );
}
