import Link from "next/link";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { catalogoBodegaPublica, listarBodegasPublicas } from "@/lib/convenios/bodegas";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { SkuCopiable } from "@/components/marco/SkuCopiable";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { PestanasConfiguracion } from "@/components/convenios/PestanasConfiguracion";

// Productos de una bodega pública, para decidir si pedir convenio. Solo SKU,
// nombre y disponible: nunca costos ni ventas de la dueña.
export default async function CatalogoBodegaPublicaPage({ params }: { params: { bodegaId: string } }) {
  const { usuario, activa, rolNombre } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, activa.id, "configuracion", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no tiene acceso a esta pantalla.`} />;
  }
  const [publicas, productos] = await Promise.all([listarBodegasPublicas(activa.id), catalogoBodegaPublica(activa.id, params.bodegaId)]);
  const bodega = publicas.find((b) => b.bodegaId === params.bodegaId);
  return (
    <>
      <EncabezadoPagina
        titulo={bodega ? `${bodega.nombre} · ${bodega.duenaNombre}` : "Bodega no disponible"}
        descripcion="Productos que podrías vender si te aprueban el convenio."
      />
      <PestanasConfiguracion activa="convenios" />
      <p>
        <Link href="/panel/configuracion/convenios">← Volver a Convenios</Link>
      </p>
      {!bodega || productos.length === 0 ? (
        <EstadoVacio>Esta bodega no existe, ya no es pública o no tiene productos con stock.</EstadoVacio>
      ) : (
        <Tabla encabezados={["SKU", "Producto", "Disponible"]}>
          {productos.map((p) => (
            <FilaTabla key={p.sku}>
              <CeldaTabla>
                <SkuCopiable sku={p.sku} />
              </CeldaTabla>
              <CeldaTabla>{p.nombre}</CeldaTabla>
              <CeldaTabla numerica>{p.disponible}</CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}
    </>
  );
}
