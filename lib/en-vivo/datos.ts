import { sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { requierePermiso } from "@/lib/permisos";
import { rangoDiaBogota } from "@/lib/filtros-listado";
import { elegirMoneda, MAX_ULTIMAS_VENTAS, serieHoras, type TotalMoneda } from "./calculo";
import { leerMetaVentasDia } from "./meta-dia";

// Inicio «En vivo» (29-nov) — lo vendido HOY (día de Bogotá) en Mercado
// Libre y Falabella, para el contador grande, la gráfica por hora y la
// lista de últimas ventas. Pide ventas.consultar (lo mismo que Pedidos y la
// tarjeta «Ventas de hoy»). Todo pasa por la RLS de la empresa.
//
// Estados que NO son venta: los mismos que ya usan «Ventas de hoy»
// (lib/panel-kpis.ts, ML) y la utilidad de Falabella
// (lib/finanzas/utilidad-falabella-consulta.ts). Listas fijas del código.
//
// Nada del comprador: producto, tienda, marketplace, monto y hora.

export type VentaReciente = {
  id: string;
  marketplace: "ml" | "falabella";
  titulo: string | null;
  imagenUrl: string | null;
  unidades: number | null;
  total: string;
  moneda: string;
  fecha: string; // ISO
  tienda: string;
};

export type DatosEnVivo = {
  generadoTs: string;
  // AAAA-MM-DD de Bogotá: al cambiar, el navegador reinicia sus celebraciones.
  dia: string;
  moneda: string;
  hoy: { total: string; pedidos: number };
  ayerMismaHora: { total: string; pedidos: number };
  porHora: number[];
  ayerPorHora: number[];
  ultimas: VentaReciente[];
  meta: string | null;
  hayOtrasMonedas: boolean;
};

const DIA_MS = 24 * 60 * 60 * 1000;

type FilaTotal = { moneda: string; total_hoy: string; pedidos_hoy: number; total_ayer: string; pedidos_ayer: number };
type FilaHora = { es_hoy: boolean; hora: number; moneda: string; total: string };
type FilaUltima = {
  marketplace: "ml" | "falabella";
  id: string;
  fecha: Date | string;
  total: string;
  moneda: string;
  tienda: string;
  titulo: string | null;
  imagen_url: string | null;
  unidades: number | null;
};

// Ventas de ML y Falabella en un solo conjunto, entre `desde` y `hasta`.
function ventasUnidas(empresaId: string, desde: string, hasta: string) {
  return sql`
    select 'ml'::text as marketplace, p.id::text as id, p.fecha, p.total, p.moneda
      from pedidos p
     where p.empresa_id = ${empresaId}::uuid
       and p.fecha >= ${desde}::timestamptz and p.fecha < ${hasta}::timestamptz
       and p.estado not in ('cancelled', 'invalid')
    union all
    select 'falabella'::text, f.id::text, f.fecha, f.total, f.moneda
      from pedidos_falabella f
     where f.empresa_id = ${empresaId}::uuid
       and f.fecha >= ${desde}::timestamptz and f.fecha < ${hasta}::timestamptz
       and f.estado not in ('canceled', 'failed')`;
}

export async function leerEnVivo(empresaId: string, usuarioId: string, ahora: Date = new Date()): Promise<DatosEnVivo> {
  await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  const { inicio, finExclusivo } = rangoDiaBogota(ahora);
  // Colombia no tiene horario de verano: «ayer» es exactamente 24 h antes.
  const hoyDesde = inicio.toISOString();
  const hoyHasta = finExclusivo.toISOString();
  const ayerDesde = new Date(inicio.getTime() - DIA_MS).toISOString();
  const ayerCorte = new Date(ahora.getTime() - DIA_MS).toISOString();
  const dia = new Date(inicio.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const { totales, horas, ultimas } = await dbComoEmpresa(empresaId, async (tx) => {
    const v = ventasUnidas(empresaId, ayerDesde, hoyHasta);
    const totales = (await tx.execute(sql`
      with v as (${v})
      select moneda,
             coalesce(sum(total) filter (where fecha >= ${hoyDesde}::timestamptz), 0)::text as total_hoy,
             (count(*) filter (where fecha >= ${hoyDesde}::timestamptz))::int as pedidos_hoy,
             coalesce(sum(total) filter (where fecha < ${ayerCorte}::timestamptz), 0)::text as total_ayer,
             (count(*) filter (where fecha < ${ayerCorte}::timestamptz))::int as pedidos_ayer
        from v
       group by moneda
       order by moneda`)) as unknown as FilaTotal[];

    const horas = (await tx.execute(sql`
      with v as (${v})
      select (fecha >= ${hoyDesde}::timestamptz) as es_hoy,
             extract(hour from fecha at time zone 'America/Bogota')::int as hora,
             moneda,
             sum(total)::text as total
        from v
       group by 1, 2, 3`)) as unknown as FilaHora[];

    // La foto y el título salen del primer ítem guardado del pedido (ML)
    // o del primer ítem de GetOrderItems (Falabella, sin foto).
    const ultimas = (await tx.execute(sql`
      select * from (
        select 'ml'::text as marketplace, p.id::text as id, p.fecha, p.total::text as total, p.moneda,
               c.nickname as tienda, pi.titulo, pi.imagen_url, pu.unidades
          from pedidos p
          join cuentas_ml c on c.id = p.cuenta_ml_id
          left join lateral (
            select i.titulo, i.imagen_url from pedido_items i
             where i.pedido_id = p.id and i.empresa_id = p.empresa_id
             order by i.linea limit 1
          ) pi on true
          left join lateral (
            select sum(i.cantidad)::int as unidades from pedido_items i
             where i.pedido_id = p.id and i.empresa_id = p.empresa_id
          ) pu on true
         where p.empresa_id = ${empresaId}::uuid
           and p.fecha >= ${hoyDesde}::timestamptz and p.fecha < ${hoyHasta}::timestamptz
           and p.estado not in ('cancelled', 'invalid')
        union all
        select 'falabella'::text, f.id::text, f.fecha, f.total::text, f.moneda,
               c.nickname, f.items -> 0 ->> 'Name', null::text,
               case when jsonb_typeof(f.items) = 'array' then jsonb_array_length(f.items) else null end
          from pedidos_falabella f
          join cuentas_falabella c on c.id = f.cuenta_falabella_id
         where f.empresa_id = ${empresaId}::uuid
           and f.fecha >= ${hoyDesde}::timestamptz and f.fecha < ${hoyHasta}::timestamptz
           and f.estado not in ('canceled', 'failed')
      ) u
      order by fecha desc
      limit ${MAX_ULTIMAS_VENTAS}`)) as unknown as FilaUltima[];
    return { totales, horas, ultimas };
  });

  const filasHoy: TotalMoneda[] = totales.map((t) => ({ moneda: t.moneda, total: t.total_hoy, pedidos: Number(t.pedidos_hoy) }));
  const moneda = elegirMoneda(filasHoy);
  const deLaMoneda = totales.find((t) => t.moneda === moneda);
  const meta = await leerMetaVentasDia(empresaId, moneda);
  const aSerie = (deHoy: boolean) =>
    serieHoras(
      horas.filter((h) => h.es_hoy === deHoy).map((h) => ({ hora: Number(h.hora), moneda: h.moneda, total: h.total })),
      moneda
    );

  return {
    generadoTs: ahora.toISOString(),
    dia,
    moneda,
    hoy: { total: deLaMoneda?.total_hoy ?? "0", pedidos: Number(deLaMoneda?.pedidos_hoy ?? 0) },
    ayerMismaHora: { total: deLaMoneda?.total_ayer ?? "0", pedidos: Number(deLaMoneda?.pedidos_ayer ?? 0) },
    porHora: aSerie(true),
    ayerPorHora: aSerie(false),
    ultimas: ultimas.map((u) => ({
      id: `${u.marketplace}-${u.id}`,
      marketplace: u.marketplace,
      titulo: u.titulo,
      // Solo https (la CSP ya permite *.mlstatic.com); nada raro al <img>.
      imagenUrl: u.imagen_url && u.imagen_url.startsWith("https://") ? u.imagen_url : null,
      unidades: u.unidades === null ? null : Number(u.unidades),
      total: u.total,
      moneda: u.moneda,
      fecha: new Date(u.fecha).toISOString(),
      tienda: u.tienda,
    })),
    meta,
    hayOtrasMonedas: filasHoy.some((f) => f.moneda !== moneda && f.pedidos > 0),
  };
}
