import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { RejillaKpi } from "@/components/marco/RejillaKpi";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { TarjetaKpi } from "@/components/marco/TarjetaKpi";
import { TablaStockFalabella } from "@/components/falabella/TablaStockFalabella";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { cargarPanelStockFalabella } from "@/lib/falabella/panel-stock";
import { obtenerMiMembresia } from "@/lib/membresias";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { actualizarListadosFalabella } from "./actions";
import { FormularioActualizarListados } from "./FormularioActualizarListados";
import styles from "@/app/panel/inventario/inventario.module.css";

// Panel «Publicado vs stock» de Falabella (Fase A1, 2-dic-2026, Refs #847).
// SOLO LECTURA: compara lo publicado en Falabella con el stock real de
// Seller. Nada en esta pantalla escribe en Falabella.

export const dynamic = "force-dynamic";

async function tienePermiso(...args: Parameters<typeof requierePermiso>): Promise<boolean> {
  try {
    await requierePermiso(...args);
    return true;
  } catch (error) {
    if (error instanceof SinPermisoError) return false;
    throw error;
  }
}

export default async function PaginaStockFalabella() {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");
  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) redirect("/crear-empresa");

  const titulo = "Falabella: publicado vs stock";
  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    const miMembresia = await obtenerMiMembresia(usuario.id, empresa.id);
    return (
      <>
        <EncabezadoPagina titulo={titulo} />
        <SinAcceso mensaje={`Tu rol (${miMembresia?.rolNombre ?? "sin rol"}) no tiene acceso a esta pantalla.`} />
      </>
    );
  }

  const datos = await cargarPanelStockFalabella(usuario.id, empresa.id);
  const puedeActualizar = await tienePermiso(usuario.id, empresa.id, "inventario", "modificar");
  const hayCuentas = datos.cuentas.length > 0;

  return (
    <>
      <EncabezadoPagina
        titulo={titulo}
        descripcion="Lo que tienes publicado en Falabella frente al stock real en Seller. Solo lectura: esta pantalla no cambia nada en Falabella."
        accion={hayCuentas && puedeActualizar ? <FormularioActualizarListados accion={actualizarListadosFalabella} empresaId={empresa.id} /> : undefined}
      />

      {!hayCuentas ? (
        <EstadoVacio>
          No tienes ninguna cuenta de Falabella conectada. <Link href="/panel/conectar-ml">Conecta tu cuenta de Falabella</Link>.
        </EstadoVacio>
      ) : datos.filas.length === 0 ? (
        <EstadoVacio>Todavía no hay listados importados. Pulsa «Actualizar desde Falabella».</EstadoVacio>
      ) : (
        <>
          <RejillaKpi>
            <TarjetaKpi titulo="Activos sin stock" valor={datos.conteos.sinStock} />
            <TarjetaKpi titulo="Bajo el mínimo" valor={datos.conteos.bajo} detalle={[`Mínimo: ${datos.minimo} unidades`]} />
            <TarjetaKpi titulo="Sin cruce" valor={datos.conteos.sinCruce} />
            <TarjetaKpi titulo="Desfasados" valor={datos.conteos.desfase} detalle={["Falabella muestra más de lo que hay"]} />
          </RejillaKpi>

          {datos.hayConvenioProveedor && <p className={styles.avisoSinVincular}>Convenio de proveedor: ese stock no se controla en Seller.</p>}

          <Tarjeta>
            <TablaStockFalabella filas={datos.filas} cuentas={datos.cuentas} ahora={Date.now()} />
          </Tarjeta>
        </>
      )}
    </>
  );
}
