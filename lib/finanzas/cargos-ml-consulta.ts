import { asc, eq } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasMl } from "@/db/schema";
import { clasificarCargosMl, type CargosMlClasificados } from "@/lib/finanzas/cargos-ml-no-contados";
import {
  CandadoDeRenovacionError,
  CuentaDesconectadaError,
  obtenerAccessTokenVigente,
  RenovacionTokenFallidaError,
} from "@/lib/ml/cuentas";
import { FacturacionMlError, leerFacturacionMl, type CargoMl } from "@/lib/ml/facturacion";
import { requierePermiso } from "@/lib/permisos";

// Fase 1 de "Cargos de Mercado Libre" en Gastos: solo lectura. No escribe
// en gastos ni en ninguna tabla de Finanzas; lo único que puede tocar la
// base es la renovación del token de la cuenta (obtenerAccessTokenVigente),
// igual que cualquier otra lectura a Mercado Libre.

export type CuentaCargosMl = { id: string; apodo: string; moneda: string };

export type ResultadoCuentaCargosMl = {
  cuentaId: string;
  apodo: string;
  estado: "completa" | "incompleta" | "error";
  avisos: string[];
};

export type ConsultaCargosMl = {
  cuentas: ResultadoCuentaCargosMl[];
  clasificados: CargosMlClasificados;
};

// Solo id, apodo y moneda: el token y el id externo no salen de acá.
export async function listarCuentasCargosMl(empresaId: string): Promise<CuentaCargosMl[]> {
  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ id: cuentasMl.id, apodo: cuentasMl.nickname, moneda: cuentasMl.moneda })
      .from(cuentasMl)
      // Filtro explícito además de RLS (regla del repo): defensa en profundidad.
      .where(eq(cuentasMl.empresaId, empresaId))
      .orderBy(asc(cuentasMl.nickname), asc(cuentasMl.id))
  );
  return filas.map((f) => ({ id: f.id, apodo: f.apodo, moneda: f.moneda }));
}

// Solo errores esperados, con texto fijo. Cualquier otro sube tal cual.
function mensajeDeError(error: unknown): string | null {
  if (error instanceof FacturacionMlError) return error.message;
  if (error instanceof CuentaDesconectadaError) return "La cuenta está desconectada; reconéctala en Seller.";
  if (error instanceof RenovacionTokenFallidaError) return "No se pudo renovar la conexión de la cuenta; reconéctala en Seller.";
  if (error instanceof CandadoDeRenovacionError) return "La conexión de la cuenta se está renovando; vuelve a consultar en un momento.";
  return null;
}

// Una cuenta tras otra (la doc de ML pide consumo secuencial). Si una
// cuenta falla, las demás se siguen leyendo; si ML limita (429), se para
// ahí mismo: insistir con la siguiente cuenta solo alarga el bloqueo.
export async function consultarCargosMl(
  usuarioId: string,
  empresaId: string,
  cuentas: readonly CuentaCargosMl[],
  periodo: string
): Promise<ConsultaCargosMl> {
  await requierePermiso(usuarioId, empresaId, "finanzas", "consultar");
  const resultados: ResultadoCuentaCargosMl[] = [];
  const porCuenta: { cuentaId: string; monedaPorDefecto: string; cargos: CargoMl[] }[] = [];
  let limitado = false;
  for (const cuenta of cuentas) {
    if (limitado) {
      resultados.push({ cuentaId: cuenta.id, apodo: cuenta.apodo, estado: "error", avisos: ["No se consultó: Mercado Libre limitó las consultas."] });
      continue;
    }
    try {
      const token = await obtenerAccessTokenVigente(empresaId, cuenta.id);
      const lectura = await leerFacturacionMl(token, periodo);
      resultados.push({ cuentaId: cuenta.id, apodo: cuenta.apodo, estado: lectura.estado, avisos: lectura.avisos });
      porCuenta.push({ cuentaId: cuenta.id, monedaPorDefecto: cuenta.moneda, cargos: lectura.cargos });
    } catch (error) {
      const mensaje = mensajeDeError(error);
      if (mensaje === null) throw error;
      if (error instanceof FacturacionMlError && error.motivo === "limite") limitado = true;
      resultados.push({ cuentaId: cuenta.id, apodo: cuenta.apodo, estado: "error", avisos: [mensaje] });
    }
  }
  return { cuentas: resultados, clasificados: clasificarCargosMl(porCuenta) };
}
