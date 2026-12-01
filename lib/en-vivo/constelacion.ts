import { sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { requierePermiso } from "@/lib/permisos";
import { rangoDiaBogota } from "@/lib/filtros-listado";
import { ventasMlSql } from "@/lib/ventas/ventas-del-dia";

// Inicio «En vivo» → vista «Constelación» (1-dic-2026). Cada cuenta de
// Mercado Libre es un nodo y alrededor orbitan los estados de sus envíos.
// Primera versión: solo Mercado Libre y SIN migración. Falabella se suma
// después (hoy solo se guarda su estado actual, no su historial).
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

export const ESTADOS_CONSTELACION = ["ventas", "preparando", "listo", "en_camino", "novedad", "entregado"] as const;
export type EstadoConstelacion = (typeof ESTADOS_CONSTELACION)[number];

export const ETIQUETA_ESTADO: Record<EstadoConstelacion, string> = {
  ventas: "Ventas hoy",
  preparando: "Por preparar",
  listo: "Listo para despachar",
  en_camino: "En camino",
  novedad: "Novedad",
  entregado: "Entregado hoy",
};

// Texto corto para las burbujas del dibujo (el largo va en las tarjetas).
export const ETIQUETA_CORTA: Record<EstadoConstelacion, string> = {
  ventas: "Ventas",
  preparando: "Preparar",
  listo: "Listos",
  en_camino: "En camino",
  novedad: "Novedad",
  entregado: "Entregados",
};

export type TipoMovimiento = "venta" | "despachado" | "en_camino" | "entregado";
export const ETIQUETA_MOVIMIENTO: Record<TipoMovimiento, string> = {
  venta: "Venta",
  despachado: "Despachado por tu equipo",
  en_camino: "En camino",
  entregado: "Entregado",
};

export type Conteos = Record<EstadoConstelacion, number>;
export type NodoCuenta = { id: string; nombre: string; movimientos: number; conteos: Conteos };
export type Movimiento = { id: string; tipo: TipoMovimiento; ts: string; cuentaId: string; pedido: string };
export type DatosConstelacion = {
  generadoTs: string;
  totalMovimientos: number;
  totales: Conteos;
  cuentas: NodoCuenta[];
  // Cuentas conectadas que no se dibujan (pasan de MAX_CUENTAS_CONSTELACION).
  cuentasFuera: number;
  movimientos: Movimiento[];
};

// Más de 4 cuentas no caben sin que las órbitas choquen: se dibujan las 4
// con más movimiento y la pantalla avisa cuántas quedaron fuera.
export const MAX_CUENTAS_CONSTELACION = 4;
const MAX_MOVIMIENTOS = 14;
const DIAS_ENVIOS_ACTIVOS = 30;
const DIA_MS = 24 * 60 * 60 * 1000;

// Substatus de ML (lib/ml/despachos.ts, tabla oficial /shipment_statuses).
const SUBESTADOS_POR_PREPARAR = new Set(["", "ready_to_print", "invoice_pending"]);
const SUBESTADOS_YA_SALIO = new Set(["picked_up", "dropped_off", "out_for_delivery", "at_the_door"]);
const SUBESTADOS_NOVEDAD = new Set(["delayed", "contact_with_carrier_required"]);

export function conteosVacios(): Conteos {
  return { ventas: 0, preparando: 0, listo: 0, en_camino: 0, novedad: 0, entregado: 0 };
}

// En qué burbuja va un envío según su status/substatus de ML. null = no se
// dibuja (cancelado, entregado otro día, desconocido).
export function clasificarEnvio(status: string | null, substatus: string | null, entregadoHoy: boolean): EstadoConstelacion | null {
  const sub = substatus ?? "";
  switch (status) {
    case "pending":
    case "handling":
      return "preparando";
    case "ready_to_ship":
      if (SUBESTADOS_YA_SALIO.has(sub)) return "en_camino";
      return SUBESTADOS_POR_PREPARAR.has(sub) ? "preparando" : "listo";
    case "shipped":
      return SUBESTADOS_NOVEDAD.has(sub) ? "novedad" : "en_camino";
    case "not_delivered":
      return "novedad";
    case "delivered":
      return entregadoHoy ? "entregado" : null;
    default:
      return null;
  }
}

// Qué burbujas subieron entre un refresco y el siguiente (para las
// partículas). Solo cuentas y estados que ya existían antes: la primera
// carga no dispara nada.
export function burbujasQueSubieron(antes: NodoCuenta[] | null, ahora: NodoCuenta[]): { cuentaId: string; estado: EstadoConstelacion }[] {
  if (!antes) return [];
  const previo = new Map(antes.map((c) => [c.id, c.conteos]));
  const subidas: { cuentaId: string; estado: EstadoConstelacion }[] = [];
  for (const cuenta of ahora) {
    const p = previo.get(cuenta.id);
    if (!p) continue;
    for (const estado of ESTADOS_CONSTELACION) if (cuenta.conteos[estado] > p[estado]) subidas.push({ cuentaId: cuenta.id, estado });
  }
  return subidas;
}

type FilaEnvio = { cuenta_id: string; status: string | null; substatus: string | null; hoy: boolean; cantidad: number };
type FilaVentas = { cuenta_id: string; cantidad: number };
type FilaMovimiento = { tipo: TipoMovimiento; ref: string; ts: Date | string; cuenta_id: string; pedido: string };
type FilaConteoMov = { cuenta_id: string; cantidad: number };
type FilaCuenta = { id: string; nickname: string };

export async function leerConstelacion(empresaId: string, usuarioId: string, ahora: Date = new Date()): Promise<DatosConstelacion> {
  await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  const { inicio, finExclusivo } = rangoDiaBogota(ahora);
  const desde = inicio.toISOString();
  const hasta = finExclusivo.toISOString();
  const activosDesde = new Date(inicio.getTime() - DIAS_ENVIOS_ACTIVOS * DIA_MS).toISOString();
  const ventasHoy = ventasMlSql(empresaId, { inicio, finExclusivo });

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
       and e.ts >= ${desde}::timestamptz and e.ts < ${hasta}::timestamptz`;

  const { cuentas, envios, ventas, ultimos, porCuenta } = await dbComoEmpresa(empresaId, async (tx) => {
    const cuentas = (await tx.execute(sql`
      select id::text as id, nickname from cuentas_ml
       where empresa_id = ${empresaId}::uuid and desconectada_ts is null
       order by nickname`)) as unknown as FilaCuenta[];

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

    const ventas = (await tx.execute(sql`
      select v.cuenta_id, count(*)::int as cantidad from (${ventasHoy}) v group by 1`)) as unknown as FilaVentas[];

    const ultimos = (await tx.execute(sql`
      select * from (${movimientosSql}) m order by ts desc limit ${MAX_MOVIMIENTOS}`)) as unknown as FilaMovimiento[];

    const porCuenta = (await tx.execute(sql`
      select m.cuenta_id, count(*)::int as cantidad from (${movimientosSql}) m group by 1`)) as unknown as FilaConteoMov[];

    return { cuentas, envios, ventas, ultimos, porCuenta };
  });

  const nodos = new Map<string, NodoCuenta>(cuentas.map((c) => [c.id, { id: c.id, nombre: c.nickname, movimientos: 0, conteos: conteosVacios() }]));
  for (const f of envios) {
    const nodo = nodos.get(f.cuenta_id);
    const estado = clasificarEnvio(f.status, f.substatus, f.hoy);
    if (nodo && estado) nodo.conteos[estado] += Number(f.cantidad);
  }
  for (const f of ventas) {
    const nodo = nodos.get(f.cuenta_id);
    if (nodo) nodo.conteos.ventas += Number(f.cantidad);
  }
  for (const f of porCuenta) {
    const nodo = nodos.get(f.cuenta_id);
    if (nodo) nodo.movimientos += Number(f.cantidad);
  }

  // Las de más movimiento primero; a igualdad, por nombre.
  const todas = [...nodos.values()].sort((a, b) => b.movimientos - a.movimientos || a.nombre.localeCompare(b.nombre));
  const totales = conteosVacios();
  for (const c of todas) for (const e of ESTADOS_CONSTELACION) totales[e] += c.conteos[e];

  return {
    generadoTs: ahora.toISOString(),
    totalMovimientos: todas.reduce((s, c) => s + c.movimientos, 0),
    totales,
    cuentas: todas.slice(0, MAX_CUENTAS_CONSTELACION),
    cuentasFuera: Math.max(0, todas.length - MAX_CUENTAS_CONSTELACION),
    movimientos: ultimos.map((m) => ({
      id: `${m.tipo}-${m.ref}`,
      tipo: m.tipo,
      ts: new Date(m.ts).toISOString(),
      cuentaId: m.cuenta_id,
      pedido: String(m.pedido).slice(-24),
    })),
  };
}
