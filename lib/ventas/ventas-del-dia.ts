import { sql, type SQL } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { ESTADOS_QUE_NO_SON_VENTA } from "@/lib/estados-venta";
import { aCentavos, desdeCentavos } from "@/lib/finanzas/utilidad-venta";
import { requierePermiso } from "@/lib/permisos";

// ÚNICA definición de «venta de hoy» (issue #804). Antes «Vendido hoy»
// (En vivo), la tarjeta «Hoy» (Finanzas) y «Ventas de hoy» (panel) daban 19,
// 17 y 20 porque cada una filtraba por su cuenta (fecha de creación, pago
// pendiente, reembolsos…). Ahora todas leen de acá.
//
// Venta de Mercado Libre = orden (por pedido) con al menos un pago aprobado
// (pedidos_finanzas.fecha_pago_aprobado no nulo y valor_venta > 0), estado
// fuera de ESTADOS_QUE_NO_SON_VENTA, no cancelada/reembolsada del todo
// (pedidos_finanzas.cancelada = false), y cuya fecha de venta
// coalesce(fecha_pago_aprobado, pedidos.fecha) cae en el tramo. Monto =
// valor_venta. Las órdenes con pago pendiente NO son venta: salen aparte
// como «pendientes de pago».
// Falabella va como desglose aparte (sus estados, su fecha) y el total
// ML + Falabella se entrega explícito.

// Para usar el índice de pedidos.fecha: una orden pagada hoy se creó, como
// mucho, unos días antes.
const MARGEN_CREACION_MS = 3 * 24 * 60 * 60 * 1000;

// Estados de Falabella que no son venta (misma lista que
// lib/finanzas/utilidad-falabella-consulta.ts). Fija del código.
const ESTADOS_FALABELLA_QUE_NO_SON_VENTA = ["canceled", "failed"];

export type TramoVentas = { inicio: Date; finExclusivo: Date };
export type MontoMoneda = { moneda: string; total: string; cantidad: number };
export type VentasHora = { hora: number; moneda: string; total: string };

export type VentasDelTramo = {
  ml: { cantidad: number; montos: MontoMoneda[] };
  falabella: { cantidad: number; montos: MontoMoneda[] };
  // ML + Falabella, por moneda.
  total: { cantidad: number; montos: MontoMoneda[] };
  porHora: VentasHora[];
  porCuentaMl: { nickname: string; cantidad: number }[];
  pendientesPago: { cantidad: number; montos: MontoMoneda[] };
};

function lista(valores: string[]): SQL {
  return sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `
  );
}

// Ventas de ML del tramo. Columnas: id, fecha (de venta), total (valor_venta),
// moneda, cuenta_id, departamento, items (siempre null). La ÚNICA consulta que
// aplica la regla; En vivo y el resto la reutilizan.
export function ventasMlSql(empresaId: string, tramo: TramoVentas): SQL {
  const desde = tramo.inicio.toISOString();
  const hasta = tramo.finExclusivo.toISOString();
  const creadaDesde = new Date(tramo.inicio.getTime() - MARGEN_CREACION_MS).toISOString();
  return sql`
    select p.id::text as id, coalesce(pf.fecha_pago_aprobado, p.fecha) as fecha, pf.valor_venta::numeric as total,
           p.moneda, p.cuenta_ml_id::text as cuenta_id, p.envio_departamento as departamento, null::jsonb as items
      from pedidos p
      join pedidos_finanzas pf on pf.empresa_id = p.empresa_id and pf.pedido_id = p.id
     where p.empresa_id = ${empresaId}::uuid
       and p.fecha >= ${creadaDesde}::timestamptz and p.fecha < ${hasta}::timestamptz
       and pf.fecha_pago_aprobado is not null and pf.valor_venta > 0
       and pf.cancelada = false
       and p.estado not in (${lista(ESTADOS_QUE_NO_SON_VENTA)})
       and coalesce(pf.fecha_pago_aprobado, p.fecha) >= ${desde}::timestamptz
       and coalesce(pf.fecha_pago_aprobado, p.fecha) < ${hasta}::timestamptz`;
}

// Ventas de Falabella del tramo (mismas columnas que ventasMlSql).
export function ventasFalabellaSql(empresaId: string, tramo: TramoVentas): SQL {
  return sql`
    select f.id::text as id, f.fecha, f.total::numeric as total, f.moneda, f.cuenta_falabella_id::text as cuenta_id,
           f.envio_departamento as departamento, f.items::jsonb as items
      from pedidos_falabella f
     where f.empresa_id = ${empresaId}::uuid
       and f.fecha >= ${tramo.inicio.toISOString()}::timestamptz and f.fecha < ${tramo.finExclusivo.toISOString()}::timestamptz
       and f.estado not in (${lista(ESTADOS_FALABELLA_QUE_NO_SON_VENTA)})`;
}

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];
type FilaMkt = { marketplace: "ml" | "falabella"; moneda: string; cantidad: number; total: string };
type FilaHora = { hora: number; moneda: string; total: string };
type FilaPendiente = { moneda: string; cantidad: number; total: string };
type FilaCuenta = { nickname: string; cantidad: number };

function montos(filas: { moneda: string; cantidad: number; total: string }[]): MontoMoneda[] {
  return filas.map((f) => ({ moneda: f.moneda, total: f.total, cantidad: Number(f.cantidad) })).sort((a, b) => a.moneda.localeCompare(b.moneda));
}

// Sin chequeo de permiso: la usa quien ya lo hizo (y ya está dentro de
// dbComoEmpresa). Todo SQL parametrizado.
export async function ventasDelTramoEnTx(tx: Tx, empresaId: string, tramo: TramoVentas): Promise<VentasDelTramo> {
  const ml = ventasMlSql(empresaId, tramo);
  const fala = ventasFalabellaSql(empresaId, tramo);
  const porMkt = (await tx.execute(sql`
    with v as (select 'ml'::text as marketplace, * from (${ml}) a union all select 'falabella'::text, * from (${fala}) b)
    select marketplace, moneda, count(*)::int as cantidad, coalesce(sum(total), 0)::text as total
      from v group by 1, 2`)) as unknown as FilaMkt[];
  const horas = (await tx.execute(sql`
    with v as (select * from (${ml}) a union all select * from (${fala}) b)
    select extract(hour from fecha at time zone 'America/Bogota')::int as hora, moneda, sum(total)::text as total
      from v group by 1, 2`)) as unknown as FilaHora[];
  const cuentas = (await tx.execute(sql`
    select c.nickname, count(*)::int as cantidad
      from (${ml}) v
      join cuentas_ml c on c.id = v.cuenta_id::uuid and c.empresa_id = ${empresaId}::uuid
     group by c.id, c.nickname order by c.nickname`)) as unknown as FilaCuenta[];
  // Pendientes de pago: creadas en el tramo, sin pago aprobado, no canceladas.
  const pendientes = (await tx.execute(sql`
    select p.moneda, count(*)::int as cantidad, coalesce(sum(p.total), 0)::text as total
      from pedidos p
      left join pedidos_finanzas pf on pf.empresa_id = p.empresa_id and pf.pedido_id = p.id
     where p.empresa_id = ${empresaId}::uuid
       and p.fecha >= ${tramo.inicio.toISOString()}::timestamptz and p.fecha < ${tramo.finExclusivo.toISOString()}::timestamptz
       and p.estado not in (${lista(ESTADOS_QUE_NO_SON_VENTA)})
       and (pf.pedido_id is null or (pf.fecha_pago_aprobado is null and pf.cancelada = false))
     group by p.moneda`)) as unknown as FilaPendiente[];

  // ML + Falabella por moneda, exacto en centavos (BigInt).
  const unidas = new Map<string, { c: bigint; n: number }>();
  for (const f of porMkt) {
    const p = unidas.get(f.moneda) ?? { c: BigInt(0), n: 0 };
    p.c += aCentavos(f.total);
    p.n += Number(f.cantidad);
    unidas.set(f.moneda, p);
  }
  const totalMontos = [...unidas.entries()].map(([moneda, v]) => ({ moneda, total: desdeCentavos(v.c), cantidad: v.n }));
  const delMkt = (m: "ml" | "falabella") => porMkt.filter((f) => f.marketplace === m);
  const suma = (m: MontoMoneda[]) => m.reduce((s, x) => s + x.cantidad, 0);
  const mMl = montos(delMkt("ml"));
  const mFa = montos(delMkt("falabella"));
  const mTotal = montos(totalMontos);
  const mPend = montos(pendientes);
  return {
    ml: { cantidad: suma(mMl), montos: mMl },
    falabella: { cantidad: suma(mFa), montos: mFa },
    total: { cantidad: suma(mTotal), montos: mTotal },
    porHora: horas.map((h) => ({ hora: Number(h.hora), moneda: h.moneda, total: h.total })),
    porCuentaMl: cuentas.map((c) => ({ nickname: c.nickname, cantidad: Number(c.cantidad) })),
    pendientesPago: { cantidad: suma(mPend), montos: mPend },
  };
}

// Lectura pública: permiso + RLS de la empresa.
export async function leerVentasDelTramo(empresaId: string, usuarioId: string, tramo: TramoVentas): Promise<VentasDelTramo> {
  await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  return dbComoEmpresa(empresaId, (tx) => ventasDelTramoEnTx(tx, empresaId, tramo));
}
