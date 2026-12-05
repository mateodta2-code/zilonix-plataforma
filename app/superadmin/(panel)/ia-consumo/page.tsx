import { NOMBRE_PROVEEDOR, PROVEEDORES, type Proveedor } from "@/lib/ia/adaptadores";
import { listarPrecios, resumenConsumoMes } from "@/lib/ia/consumo";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Chip } from "@/components/marco/Chip";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { CeldaTabla, FilaTabla, Tabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { guardarPrecioAction } from "./actions";

const usd = (n: number) => `USD ${n.toFixed(2)}`;
const nombre = (p: string) => NOMBRE_PROVEEDOR[p as Proveedor] ?? p;

export default async function IaConsumoPage({ searchParams }: { searchParams: { error?: string; ok?: string } }) {
  await requiereSesionSuperadmin();
  const [r, precios] = await Promise.all([resumenConsumoMes(), listarPrecios()]);
  const porcentaje = r.tope ? Math.min(100, Math.round((r.gastoEmpresa / r.tope) * 100)) : null;
  const agotado = r.tope !== null && r.gastoEmpresa >= r.tope;

  return (
    <>
      <EncabezadoPagina titulo="Consumo de IA" descripcion="Cuánto se gasta este mes en IA por agente, proveedor y clave. El tope solo cuenta las claves de la empresa: cada persona paga la suya." />
      {searchParams.error && <p role="alert">{searchParams.error}</p>}
      {searchParams.ok && <p role="status">{searchParams.ok}</p>}

      <Tarjeta>
        <h2 style={{ marginTop: 0 }}>Gasto del mes</h2>
        <p style={{ fontSize: 28, margin: "4px 0" }}>{usd(r.gastoEmpresa)} <span style={{ fontSize: 14, opacity: 0.7 }}>de la empresa</span></p>
        {r.tope === null ? (
          <p style={{ opacity: 0.75 }}>No hay tope: configura IA_PRESUPUESTO_MENSUAL_USD en Railway para pausar el Consejo al llegar a un monto.</p>
        ) : (
          <>
            <div style={{ height: 10, borderRadius: 6, background: "rgba(127,127,127,0.25)", overflow: "hidden", maxWidth: 420 }} aria-hidden>
              <div style={{ width: `${porcentaje}%`, height: "100%", background: agotado ? "#dc2626" : "#16a34a" }} />
            </div>
            <p>
              Tope {usd(r.tope)} · {porcentaje}% {agotado && <Chip estado="peligro">Consejo en pausa</Chip>}
            </p>
          </>
        )}
        <p style={{ opacity: 0.7, margin: 0 }}>Total del mes con todas las claves (empresa y personales): {usd(r.gastoTotal)}.</p>
      </Tarjeta>

      {r.modelosSinPrecio.length > 0 && (
        <p role="alert">
          Estos modelos no tienen precio y su costo sale en 0: {r.modelosSinPrecio.map((m) => `${nombre(m.proveedor)} · ${m.modelo}`).join(", ")}. Cárgalos abajo.
        </p>
      )}

      <h2>Por agente</h2>
      <Tabla encabezados={["Agente", "IA", "Clave", "Llamadas", "Tokens", "Costo"]}>
        {r.porAgente.map((f, i) => (
          <FilaTabla key={`${f.nombre}-${f.proveedor}-${f.origen}-${i}`}>
            <CeldaTabla>{f.nombre}</CeldaTabla>
            <CeldaTabla>{nombre(f.proveedor)}</CeldaTabla>
            <CeldaTabla>{f.origen === "personal" ? "Personal" : "Empresa"}</CeldaTabla>
            <CeldaTabla>{f.llamadas}</CeldaTabla>
            <CeldaTabla>{f.tokens.toLocaleString("es-CO")}</CeldaTabla>
            <CeldaTabla>{usd(f.costo)}</CeldaTabla>
          </FilaTabla>
        ))}
      </Tabla>

      <h2>Por proveedor</h2>
      <Tabla encabezados={["IA", "Llamadas", "Costo"]}>
        {r.porProveedor.map((f) => (
          <FilaTabla key={f.proveedor}>
            <CeldaTabla>{nombre(f.proveedor)}</CeldaTabla>
            <CeldaTabla>{f.llamadas}</CeldaTabla>
            <CeldaTabla>{usd(f.costo)}</CeldaTabla>
          </FilaTabla>
        ))}
      </Tabla>

      <h2>Por clave guardada</h2>
      <Tabla encabezados={["Clave", "IA", "Termina en", "Llamadas", "Costo"]}>
        {r.porClave.map((f) => (
          <FilaTabla key={`${f.alias}-${f.ultimos4}`}>
            <CeldaTabla>{f.alias}</CeldaTabla>
            <CeldaTabla>{nombre(f.proveedor)}</CeldaTabla>
            <CeldaTabla>…{f.ultimos4}</CeldaTabla>
            <CeldaTabla>{f.llamadas}</CeldaTabla>
            <CeldaTabla>{usd(f.costo)}</CeldaTabla>
          </FilaTabla>
        ))}
      </Tabla>
      <p style={{ opacity: 0.7 }}>Las llamadas con la clave de Railway (variables de entorno) se ven en «Por agente» como clave de la empresa.</p>

      <h2>Precios por modelo</h2>
      <Tarjeta>
        <form action={guardarPrecioAction} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <Campo etiqueta="Proveedor">
            <select name="proveedor" className="zx-control" defaultValue="anthropic">
              {PROVEEDORES.map((p) => (
                <option key={p} value={p}>
                  {NOMBRE_PROVEEDOR[p]}
                </option>
              ))}
            </select>
          </Campo>
          <Campo etiqueta="Modelo (igual que en el agente)">
            <input name="modelo" required className="zx-control" defaultValue={r.modelosSinPrecio[0]?.modelo} />
          </Campo>
          <Campo etiqueta="USD por millón de tokens de entrada">
            <input name="entrada" required inputMode="decimal" className="zx-control" />
          </Campo>
          <Campo etiqueta="USD por millón de tokens de salida">
            <input name="salida" required inputMode="decimal" className="zx-control" />
          </Campo>
          <Boton type="submit">Guardar precio</Boton>
        </form>
      </Tarjeta>
      {precios.length > 0 && (
        <Tabla encabezados={["IA", "Modelo", "Entrada (USD/M)", "Salida (USD/M)"]}>
          {precios.map((p) => (
            <FilaTabla key={p.id}>
              <CeldaTabla>{nombre(p.proveedor)}</CeldaTabla>
              <CeldaTabla>{p.modelo}</CeldaTabla>
              <CeldaTabla>{Number(p.usdEntradaMillon)}</CeldaTabla>
              <CeldaTabla>{Number(p.usdSalidaMillon)}</CeldaTabla>
            </FilaTabla>
          ))}
        </Tabla>
      )}
    </>
  );
}
