import { sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { requierePermiso } from "@/lib/permisos";
import { rangoDiaBogota } from "@/lib/filtros-listado";
import { agruparLineasCategoria, elegirMoneda, MAX_ULTIMAS_VENTAS, rankingCategorias, serieHoras, type TotalMoneda, type VentasCategoria } from "./calculo";
import { categoriasRaizDeItems } from "@/lib/ml/categoria-raiz";
import { leerMetaVentasDia } from "./meta-dia";
import { codigoDepartamento } from "./mapa-colombia";
import { aCentavos, desdeCentavos } from "@/lib/finanzas/utilidad-venta";
import { ventasDelTramoEnTx, ventasFalabellaSql, ventasMlSql } from "@/lib/ventas/ventas-del-dia";

// Inicio «En vivo» (29-nov) — lo vendido HOY (día de Bogotá) en Mercado
// Libre y Falabella, para el contador grande, la gráfica por hora y la
// detección de ventas nuevas (estelas del mapa). Pide ventas.consultar (lo mismo que Pedidos y la
// tarjeta «Ventas de hoy»). Todo pasa por la RLS de la empresa.
//
// Qué es una venta (pago aprobado, sin canceladas ni reembolsadas, día de
// Bogotá del pago) se define SOLO en lib/ventas/ventas-del-dia.ts.
//
// Nada del comprador: producto, tienda, marketplace, monto y hora. Para el
// mapa, solo el departamento de destino (envio_departamento de pedidos y
// pedidos_falabella).

export type VentaReciente = {
  id: string;
  fecha: string; // ISO
  // Código de lib/en-vivo/mapa-colombia.ts; null si no se sabe.
  departamento: string | null;
};

export type VentasDepartamento = { codigo: string; total: string; pedidos: number };

export type { VentasCategoria } from "./calculo";

export type DatosEnVivo = {
  generadoTs: string;
  // AAAA-MM-DD de Bogotá: al cambiar, el navegador reinicia sus celebraciones.
  dia: string;
  moneda: string;
  hoy: { total: string; pedidos: number };
  // Pedidos de hoy en la moneda elegida, por marketplace (suman hoy.pedidos).
  desglose: { ml: number; falabella: number };
  ayerMismaHora: { total: string; pedidos: number };
  porHora: number[];
  ayerPorHora: number[];
  ultimas: VentaReciente[];
  meta: string | null;
  hayOtrasMonedas: boolean;
  // Hoy, en la moneda elegida, de mayor a menor.
  porDepartamento: VentasDepartamento[];
  // Ventas de hoy que no se pueden ubicar (Falabella, ventas sin destino).
  sinUbicar: number;
  // Hoy, en la moneda elegida, de mayor a menor.
  porCategoria: VentasCategoria[];
  // Pedidos de hoy con al menos una línea sin categoría (ML: no se pudo
  // leer la de la publicación; Falabella: SKU sin categoría asignada).
  sinCategoria: number;
};

const DIA_MS = 24 * 60 * 60 * 1000;

// Un departamento con un nombre que el mapa no conoce (p. ej. Falabella lo
// escribe distinto): se avisa una vez por proceso para agregar el alias en
// lib/en-vivo/mapa-colombia.ts. Es solo el nombre de un departamento.
const noReconocidos = new Set<string>();
function avisarNoReconocido(nombre: string | null): void {
  if (!nombre || noReconocidos.has(nombre) || noReconocidos.size > 50) return;
  noReconocidos.add(nombre);
  console.warn(`[en-vivo] departamento no reconocido en el mapa: ${JSON.stringify(nombre.slice(0, 80))}`);
}

type FilaUltima = {
  marketplace: "ml" | "falabella";
  id: string;
  fecha: Date | string;
  departamento: string | null;
};
type FilaLineaVendida = {
  marketplace: "ml" | "falabella";
  pedido: string;
  moneda: string;
  cuenta_id: string | null;
  item_id: string | null;
  categoria_sku: string | null;
  monto: string;
};
type FilaDepartamento = { departamento: string | null; moneda: string; total: string; pedidos: number };

export async function leerEnVivo(empresaId: string, usuarioId: string, ahora: Date = new Date()): Promise<DatosEnVivo> {
  await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  const { inicio, finExclusivo } = rangoDiaBogota(ahora);
  // Colombia no tiene horario de verano: «ayer» es exactamente 24 h antes.
  const ayerDesde = new Date(inicio.getTime() - DIA_MS).toISOString();
  const ayerCorte = new Date(ahora.getTime() - DIA_MS).toISOString();
  const dia = new Date(inicio.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const { hoyV, ayerV, ayerCorteV, ultimas, departamentos, lineas } = await dbComoEmpresa(empresaId, async (tx) => {
    const hoyV = await ventasDelTramoEnTx(tx, empresaId, { inicio, finExclusivo });
    const ayerV = await ventasDelTramoEnTx(tx, empresaId, { inicio: new Date(ayerDesde), finExclusivo: inicio });
    const ayerCorteV = await ventasDelTramoEnTx(tx, empresaId, { inicio: new Date(ayerDesde), finExclusivo: new Date(ayerCorte) });
    const mlHoy = ventasMlSql(empresaId, { inicio, finExclusivo });
    const falaHoy = ventasFalabellaSql(empresaId, { inicio, finExclusivo });

    // Las más recientes de hoy (ML + Falabella): solo para detectar ventas
    // nuevas en cada refresco y lanzar sus estelas en el mapa.
    const ultimas = (await tx.execute(sql`
      select * from (
        select 'ml'::text as marketplace, v.id, v.fecha, v.departamento from (${mlHoy}) v
        union all
        select 'falabella'::text, v.id, v.fecha, v.departamento from (${falaHoy}) v
      ) u
      order by fecha desc
      limit ${MAX_ULTIMAS_VENTAS}`)) as unknown as FilaUltima[];

    // Mapa: ventas de hoy por departamento, ML + Falabella (texto tal cual
    // del marketplace; se traduce a código abajo).
    const departamentos = (await tx.execute(sql`
      select departamento, moneda, sum(total)::text as total, count(*)::int as pedidos from (
        select departamento, moneda, total from (${mlHoy}) a
        union all
        select departamento, moneda, total from (${falaHoy}) b
      ) d
      group by 1, 2`)) as unknown as FilaDepartamento[];

    // Ranking por categoría (4-dic): cada línea vendida hoy. ML trae la
    // publicación (item_id_externo) para buscar su categoría principal en
    // Mercado Libre (abajo, fuera de la transacción); Falabella no manda
    // categoría en el pedido, así que usa la del SKU (maestra, código
    // normalizado upper + trim como skus.codigo; un item del JSON = una
    // unidad, con ItemPrice o PaidPrice, como utilidad-falabella-consulta.ts).
    const lineas = (await tx.execute(sql`
      select 'ml'::text as marketplace, 'ml-' || a.id as pedido, a.moneda, a.cuenta_id, pi.item_id_externo as item_id,
             null::text as categoria_sku, pi.valor_linea::text as monto
        from (${mlHoy}) a
        join pedido_items pi on pi.empresa_id = ${empresaId}::uuid and pi.pedido_id = a.id::uuid
      union all
      select 'falabella'::text, 'falabella-' || b.id, b.moneda, null, null, s.categoria,
             round(coalesce(nullif(e->>'ItemPrice', '')::numeric, nullif(e->>'PaidPrice', '')::numeric, 0), 2)::text
        from (${falaHoy}) b
        cross join lateral jsonb_array_elements(case when jsonb_typeof(b.items) = 'array' then b.items else '[]'::jsonb end) e
        left join skus s on s.empresa_id = ${empresaId}::uuid and s.codigo = upper(btrim(e->>'Sku'))`)) as unknown as FilaLineaVendida[];
    return { hoyV, ayerV, ayerCorteV, ultimas, departamentos, lineas };
  });

  const deMoneda = (m: { moneda: string; total: string; cantidad: number }[]) => new Map(m.map((x) => [x.moneda, x]));
  const hoyM = deMoneda(hoyV.total.montos);
  const ayerM = deMoneda(ayerCorteV.total.montos);
  const monedas = [...new Set([...hoyM.keys(), ...ayerM.keys()])].sort();
  const totales = monedas.map((m) => ({
    moneda: m,
    total_hoy: hoyM.get(m)?.total ?? "0",
    pedidos_hoy: hoyM.get(m)?.cantidad ?? 0,
    total_ayer: ayerM.get(m)?.total ?? "0",
    pedidos_ayer: ayerM.get(m)?.cantidad ?? 0,
  }));
  const horas = [
    ...hoyV.porHora.map((h) => ({ es_hoy: true, ...h })),
    ...ayerV.porHora.map((h) => ({ es_hoy: false, ...h })),
  ];

  const filasHoy: TotalMoneda[] = totales.map((t) => ({ moneda: t.moneda, total: t.total_hoy, pedidos: Number(t.pedidos_hoy) }));
  const moneda = elegirMoneda(filasHoy);
  const deLaMoneda = totales.find((t) => t.moneda === moneda);
  const meta = await leerMetaVentasDia(empresaId, moneda);
  const aSerie = (deHoy: boolean) =>
    serieHoras(
      horas.filter((h) => h.es_hoy === deHoy).map((h) => ({ hora: Number(h.hora), moneda: h.moneda, total: h.total })),
      moneda
    );

  // Suma en centavos (BigInt) para no perder precisión al juntar alias.
  const centavos = new Map<string, { c: bigint; pedidos: number }>();
  let ubicados = 0;
  for (const f of departamentos) {
    if (f.moneda !== moneda) continue;
    const codigo = codigoDepartamento(f.departamento);
    if (!codigo) {
      avisarNoReconocido(f.departamento);
      continue;
    }
    const previo = centavos.get(codigo) ?? { c: BigInt(0), pedidos: 0 };
    previo.c += aCentavos(f.total);
    previo.pedidos += Number(f.pedidos);
    ubicados += Number(f.pedidos);
    centavos.set(codigo, previo);
  }
  const porDepartamento = [...centavos.entries()]
    .map(([codigo, v]) => ({ codigo, total: desdeCentavos(v.c), pedidos: v.pedidos, c: v.c }))
    .sort((a, b) => (b.c > a.c ? 1 : b.c < a.c ? -1 : a.codigo.localeCompare(b.codigo)))
    .map(({ codigo, total, pedidos }) => ({ codigo, total, pedidos }));
  const pedidosHoy = Number(deLaMoneda?.pedidos_hoy ?? 0);
  // Categoría principal de ML de cada publicación vendida hoy, por cuenta
  // (cada una con su token). Con caché y tope de tiempo: ver categoria-raiz.ts.
  const itemsPorCuenta = new Map<string, string[]>();
  for (const l of lineas) {
    if (l.marketplace !== "ml" || l.moneda !== moneda || !l.cuenta_id || !l.item_id) continue;
    const items = itemsPorCuenta.get(l.cuenta_id) ?? [];
    if (!items.includes(l.item_id)) items.push(l.item_id);
    itemsPorCuenta.set(l.cuenta_id, items);
  }
  const raices = itemsPorCuenta.size > 0 ? await categoriasRaizDeItems(empresaId, itemsPorCuenta) : new Map<string, string>();
  const { porCategoria, sinCategoria } = rankingCategorias(
    agruparLineasCategoria(
      lineas.map((l) => ({
        pedido: l.pedido,
        moneda: l.moneda,
        monto: l.monto,
        categoria: l.marketplace === "ml" ? (l.item_id ? raices.get(l.item_id) ?? null : null) : l.categoria_sku,
      }))
    ),
    moneda
  );

  return {
    generadoTs: ahora.toISOString(),
    dia,
    moneda,
    hoy: { total: deLaMoneda?.total_hoy ?? "0", pedidos: Number(deLaMoneda?.pedidos_hoy ?? 0) },
    desglose: {
      ml: hoyV.ml.montos.find((m) => m.moneda === moneda)?.cantidad ?? 0,
      falabella: hoyV.falabella.montos.find((m) => m.moneda === moneda)?.cantidad ?? 0,
    },
    ayerMismaHora: { total: deLaMoneda?.total_ayer ?? "0", pedidos: Number(deLaMoneda?.pedidos_ayer ?? 0) },
    porHora: aSerie(true),
    ayerPorHora: aSerie(false),
    ultimas: ultimas.map((u) => ({
      id: `${u.marketplace}-${u.id}`,
      fecha: new Date(u.fecha).toISOString(),
      departamento: codigoDepartamento(u.departamento),
    })),
    meta,
    hayOtrasMonedas: filasHoy.some((f) => f.moneda !== moneda && f.pedidos > 0),
    porDepartamento,
    sinUbicar: Math.max(0, pedidosHoy - ubicados),
    porCategoria,
    sinCategoria,
  };
}

