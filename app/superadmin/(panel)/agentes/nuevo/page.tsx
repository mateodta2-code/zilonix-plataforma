import { listarClaves } from "@/lib/ia/claves";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { crearAgenteAction } from "../actions";
import { FormularioAgente } from "../FormularioAgente";

export default async function NuevoAgentePage({ searchParams }: { searchParams: { error?: string } }) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const misClaves = (await listarClaves()).filter((c) => c.usuarioId === usuarioId);
  return (
    <>
      <EncabezadoPagina titulo="Nuevo agente" descripcion="Define quién es, qué IA usa y qué puede mirar. Empieza siempre en solo lectura." />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}
      <Tarjeta>
        <FormularioAgente action={crearAgenteAction} misClaves={misClaves} textoBoton="Crear agente" />
      </Tarjeta>
    </>
  );
}
