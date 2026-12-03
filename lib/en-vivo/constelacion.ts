import { sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { requierePermiso } from "@/lib/permisos";
import { rangoDiaBogota } from "@/lib/filtros-listado";
import { ventasFalabellaSql, ventasMlSql } from "@/lib/ventas/ventas-del-dia";
import { elegirMoneda } from "./calculo";

// Inicio «En vivo» → vista «Constelación» (1-dic-2026). Cada cuenta de
// Mercado Libre o Falabella es un nodo y alrededor orbitan los estados de
// sus envíos.
//
// Falabella (segunda parte, migraciones 0071-0072): las burbujas salen del
// estado actual de pedidos_falabella; «Entregado hoy» y los movimientos,
// de pedidos_falabella_eventos, que anota la sincronización cuando ve un
// cambio de estado (ts = cuándo lo vio Zilonix: llega en tandas, cada vez
// que corre la sincronización de Falabella).
//
// Dos fuentes, a propósito:
// - Las burbujas son el estado ACTUAL de los envíos (despachos_ml, que se
//   refresca con los avisos de ML), de pedidos de los últimos 30 días.
//   El navegador compara un refresco con el anterior: si una burbuja sube,
//   lanza una partícula del nodo a esa burbuja.
// - La lista «Movimientos» son hechos con hora REAL de hoy: ventas (misma
//   definición que el resto de En vivo), despachos marcados en Zilonix y
//   los pasos «despacho»/«entrega» que confirma ML (pedido_eventos).
//   pedido_eventos no siempre trae «venta»/«pago» (solo la importación
//   inicial los llena), por eso la venta sale de ventasMlSql.
//
// Nada del comprador: cuenta, número de pedido de ML, tipo y hora.

import {
  clasificarEnvio,
  clasificarFalabella,
  conteosVacios,
  ESTADOS_CONSTELACION,
  MAX_TIENDAS_CONSTELACION,
  type DatosConstelacion,
  type Marketplace,
  type NodoCuenta,
  type TipoMovimiento,
} from "./constelacion-reglas";

export * from "./constelacion-reglas";

const MAX_MOVIMIENTOS = 14;
const DIAS_ENVIOS_ACTIVOS = 30;
const DIA_MS = 24 * 60 * 60 * 1000;

type FilaEnvio = { cuenta_id: string; status: string | null; substatus: string | null; hoy: boolean; cantidad: number };
type FilaVentas = { cuenta_id: string; moneda: string; cantidad: number; total: string };
type FilaMovimiento = { tipo: TipoMovimiento; ref: string; ts: Date | string; cuenta_id: string; pedido: string };
type FilaConteoMov = { cuenta_id: string; cantidad: number };
type FilaCuenta = { id: string; nickname: string; marketplace: Marketplace };
type FilaEstadoFalabella = { cuenta_id: string; estado: string; hoy: boolean; cantidad: number };

export async function leerConstelacion(empresaId: string, usuarioId: string, ahora: Date = new Date()): Promise<DatosConstelacion> {
  await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  const { inicio, finExclusivo } = rangoDiaBogota(ahora);
  const desde = inicio.toISOString();
  const hasta = finExclusivo.toISOString();
  const activosDesde = new Date(inicio.getTime() - DIAS_ENVIOS_ACTIVOS * DIA_MS).toISOString();
  const ventasHoy = ventasMlSql(empresaId, { inicio, finExclusivo });
  const ventasFalabellaHoy = ventasFalabellaSql(empresaId, { inicio, finExclusivo });

  // Movimientos de hoy con su hora real (ver comentario de arriba).
  const movimientosSql = sql`
    select 'venta'::text as tipo, v.id as ref, v.fecha as ts, v.cuenta_id, p.pedido_id_externo as pedido
      from (${ventasHoy}) v
      join pedidos p on p.empresa_id = ${empresaId}::uuid and p.id = v.id::uuid
    union all
    select 'despachado'::text, d.id::text, d.despachado_ts, d.cuenta_ml_id::text, p.pedido_id_externo
      from despachos_ml d
      join pedidos p on p.empresa_id = d.empresa_id and p.id = d.pedido_id
     where d.empresa_id = ${empresaId}::uuid
       and d.despachado_ts >= ${desde}::timestamptz and d.despachado_ts < ${hasta}::timestamptz
    union all
    select case e.paso when 'despacho' then 'en_camino' else 'entregado' end, e.id::text, e.ts, p.cuenta_ml_id::text, p.pedido_id_externo
      from pedido_eventos e
      join pedidos p on p.empresa_id = e.empresa_id and p.id = e.pedido_id
     where e.empresa_id = ${empresaId}::uuid
       and e.paso in ('despacho', 'entrega')
       and e.ts >= ${desde}::timestamptz and e.ts < ${hasta}::timestamptz
    union all
    select 'venta'::text, v.id, v.fecha, v.cuenta_id, coalesce(f.numero_orden, f.pedido_id_externo)
      from (${ventasFalabellaHoy}) v
      join pedidos_falabella f on f.empresa_id = ${empresaId}::uuid and f.id = v.id::uuid
    union all
    select case e.estado when 'ready_to_ship' then 'listo' when 'shipped' then 'en_camino' when 'delivered' then 'entregado' else 'novedad' end,
           e.id::text, e.ts, f.cuenta_falabella_id::text, coalesce(f.numero_orden, f.pedido_id_externo)
      from pedidos_falabella_eventos e
      join pedidos_falabella f on f.empresa_id = e.empresa_id and f.id = e.pedido_falabella_id
     where e.empresa_id = ${empresaId}::uuid
       and e.estado in ('ready_to_ship', 'shipped', 'delivered', 'returned')
       and e.ts >= ${desde}::timestamptz and e.ts < ${hasta}::timestamptz`;

  const { cuentas, envios, estadosFalabella, ventas, ultimos, porCuenta } = await dbComoEmpresa(empresaId, async (tx) => {
    const cuentas = (await tx.execute(sql`
      select id::text as id, nickname, 'ml'::text as marketplace from cuentas_ml
       where empresa_id = ${empresaId}::uuid and desconectada_ts is null
      union all
      select id::text, nickname, 'falabella'::text from cuentas_falabella
       where empresa_id = ${empresaId}::uuid and desconectada_ts is null
       order by 2`)) as unknown as FilaCuenta[];

    // Estado actual de los envíos de pedidos recientes, agrupado (una
    // cuenta grande puede tener miles de envíos: se cuenta en la base).
    const envios = (await tx.execute(sql`
      select d.cuenta_ml_id::text as cuenta_id, d.status, d.substatus,
             coalesce(coalesce(e.ts, d.actualizado_ts) >= ${desde}::timestamptz
                      and coalesce(e.ts, d.actualizado_ts) < ${hasta}::timestamptz, false) as hoy,
             count(*)::int as cantidad
        from despachos_ml d
        join pedidos p on p.empresa_id = d.empresa_id and p.id = d.pedido_id
        left join pedido_eventos e on e.empresa_id = d.empresa_id and e.pedido_id = d.pedido_id and e.paso = 'entrega'
       where d.empresa_id = ${empresaId}::uuid
         and p.fecha >= ${activosDesde}::timestamptz
         and p.estado <> 'cancelled'
       group by 1, 2, 3, 4`)) as unknown as FilaEnvio[];

    // Falabella: estado actual de las órdenes recientes; «hoy» = hubo un
    // evento «delivered» hoy (solo existe desde la migración 0072).
    const estadosFalabella = (await tx.execute(sql`
      select f.cuenta_falabella_id::text as cuenta_id, f.estado,
             exists (select 1 from pedidos_falabella_eventos e
                      where e.empresa_id = f.empresa_id and e.pedido_falabella_id = f.id and e.estado = 'delivered'
                        and e.ts >= ${desde}::timestamptz and e.ts < ${hasta}::timestamptz) as hoy,
             count(*)::int as cantidad
        from pedidos_falabella f
       where f.empresa_id = ${empresaId}::uuid
         and f.fecha >= ${activosDesde}::timestamptz
       group by 1, 2, 3`)) as unknown as FilaEstadoFalabella[];

    // Ventas de hoy por cuenta y moneda: cantidad y plata (2-dic-2026).
    const ventas = (await tx.execute(sql`
      select v.cuenta_id, v.moneda, count(*)::int as cantidad, coalesce(sum(v.total), 0)::text as total from (
        select cuenta_id, moneda, total from (${ventasHoy}) a
        union all
        select cuenta_id, moneda, total from (${ventasFalabellaHoy}) b
      ) v group by 1, 2`)) as unknown as FilaVentas[];

    const ultimos = (await tx.execute(sql`
      select * from (${movimientosSql}) m order by ts desc limit ${MAX_MOVIMIENTOS}`)) as unknown as FilaMovimiento[];

    const porCuenta = (await tx.execute(sql`
      select m.cuenta_id, count(*)::int as cantidad from (${movimientosSql}) m group by 1`)) as unknown as FilaConteoMov[];

    return { cuentas, envios, estadosFalabella, ventas, ultimos, porCuenta };
  });

  const nodos = new Map<string, NodoCuenta>(
    cuentas.map((c) => [c.id, { id: c.id, nombre: c.nickname, marketplace: c.marketplace, movimientos: 0, conteos: conteosVacios(), vendido: 0 }])
  );
  for (const f of envios) {
    const nodo = nodos.get(f.cuenta_id);
    const estado = clasificarEnvio(f.status, f.substatus, f.hoy);
    if (nodo && estado) nodo.conteos[estado] += Number(f.cantidad);
  }
  for (const f of estadosFalabella) {
    const nodo = nodos.get(f.cuenta_id);
    const estado = clasificarFalabella(f.estado, f.hoy);
    if (nodo && estado) nodo.conteos[estado] += Number(f.cantidad);
  }
  // La plata se suma solo en la moneda de más pedidos (elegirMoneda, igual
  // que el contador de En vivo); la cantidad de ventas cuenta todas.
  const porMoneda = new Map<string, { total: number; pedidos: number }>();
  for (const f of ventas) {
    const m = porMoneda.get(f.moneda) ?? { total: 0, pedidos: 0 };
    m.total += Number(f.total);
    m.pedidos += Number(f.cantidad);
    porMoneda.set(f.moneda, m);
  }
  const moneda = elegirMoneda([...porMoneda.entries()].map(([moneda, m]) => ({ moneda, total: String(m.total), pedidos: m.pedidos })));
  for (const f of ventas) {
    const nodo = nodos.get(f.cuenta_id);
    if (!nodo) continue;
    nodo.conteos.ventas += Number(f.cantidad);
    if (f.moneda === moneda) nodo.vendido += Number(f.total);
  }
  for (const f of porCuenta) {
    const nodo = nodos.get(f.cuenta_id);
    if (nodo) nodo.movimientos += Number(f.cantidad);
  }

  // Las que más venden hoy primero (son las grandes del dibujo); a
  // igualdad, las de más movimiento y luego por nombre.
  const todas = [...nodos.values()].sort(
    (a, b) => b.conteos.ventas - a.conteos.ventas || b.movimientos - a.movimientos || a.nombre.localeCompare(b.nombre)
  );
  const totales = conteosVacios();
  for (const c of todas) for (const e of ESTADOS_CONSTELACION) totales[e] += c.conteos[e];

  return {
    generadoTs: ahora.toISOString(),
    totalMovimientos: todas.reduce((s, c) => s + c.movimientos, 0),
    totales,
    moneda,
    vendido: todas.reduce((s, c) => s + c.vendido, 0),
    // 4 grandes y el resto flotando (constelacion-reglas.ts).
    cuentas: todas.slice(0, MAX_TIENDAS_CONSTELACION),
    cuentasFuera: Math.max(0, todas.length - MAX_TIENDAS_CONSTELACION),
    movimientos: ultimos.map((m) => ({
      id: `${m.tipo}-${m.ref}`,
      tipo: m.tipo,
      ts: new Date(m.ts).toISOString(),
      cuentaId: m.cuenta_id,
      pedido: String(m.pedido).slice(-24),
    })),
  };
}
