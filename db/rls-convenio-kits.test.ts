import { and, asc, eq, inArray, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachoConvenioItems, despachosConvenio, kardexMovimientos, kitComponentes, pedidoItems, pedidos, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenio } from "../lib/convenios/auto-despacho";
import { devolverDespachoConvenio, listarDespachosConvenioComoDuena, marcarDespachadoConvenio } from "../lib/convenios/despachos";

// Kits en el convenio de bodega (Refs #855, regla de Sharel 5-dic) contra
// Postgres real. A = dueña (infinity), B = vendedora. El convenio despieza
// el kit con kit_componentes de la dueña. Nada toca Mercado Libre.
describe("convenio de bodega: kits", () => {
  let A: string, B: string, usuarioA: string, usuarioB: string, bodegaA: string, convenioId: string;
  const sufijo = Math.random().toString(36).slice(2, 8).toUpperCase();
  const cod = (x: string) => `${x}-${sufijo}`;
  const ids: Record<string, string> = {};
  const clienteDueno = postgres(process.env.DATABASE_URL ?? "", { max: 1 });
  afterAll(async () => {
    await clienteDueno.end();
  });

  async function crearSku(codigo: string, esKit = false, nombre = `Pieza ${codigo}`) {
    ids[codigo] = (await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo: cod(codigo), nombre, esKit }).returning({ id: skus.id })))[0].id;
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: cod(codigo), costo: "1000" }));
  }
  async function componente(kit: string, pieza: string, cantidad: number) {
    await dbComoEmpresa(A, (tx) => tx.insert(kitComponentes).values({ empresaId: A, skuKitId: ids[kit], skuComponenteId: ids[pieza], cantidad }));
  }
  // Venta de B con una línea por SKU.
  async function ventaDeB(lineas: [string, number][]) {
    const venta = await crearVentaDePrueba(B, { lineas: lineas.length });
    await dbComoEmpresa(B, async (tx) => {
      await tx.update(pedidos).set({ fecha: new Date() }).where(eq(pedidos.id, venta.pedidoId));
      for (const [n, [codigo, cantidad]] of lineas.entries()) {
        await tx.update(pedidoItems).set({ skuCodigo: cod(codigo), cantidad }).where(and(eq(pedidoItems.pedidoId, venta.pedidoId), eq(pedidoItems.linea, n + 1)));
      }
    });
    return venta.pedidoId;
  }
  const despachoDe = async (pedidoId: string) => (await dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.pedidoId, pedidoId))))[0];
  async function saldos(...piezas: string[]) {
    const filas = await dbComoEmpresa(A, (tx) =>
      tx
        .select({ skuId: stockBodega.skuId, d: stockBodega.disponible, r: stockBodega.reservado })
        .from(stockBodega)
        .where(and(eq(stockBodega.bodegaId, bodegaA), inArray(stockBodega.skuId, piezas.map((p) => ids[p]))))
    );
    return Object.fromEntries(piezas.map((p) => {
      const f = filas.find((x) => x.skuId === ids[p]);
      return [p, { d: f?.d ?? 0, r: f?.r ?? 0 }];
    }));
  }
  const salidasDe = (despachoId: string) =>
    dbComoEmpresa(A, (tx) =>
      tx
        .select({ skuId: kardexMovimientos.skuId, tipo: kardexMovimientos.tipo, d: kardexMovimientos.deltaDisponible })
        .from(kardexMovimientos)
        .where(and(eq(kardexMovimientos.empresaId, A), eq(kardexMovimientos.referenciaId, despachoId)))
        .orderBy(asc(kardexMovimientos.linea))
    );

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    bodegaA = (await crearBodega(A, usuarioA, { nombre: `Infinity kits ${sufijo}`, tipo: "propia" })).id;
    for (const p of ["P1", "P2", "P3", "SUELTO"]) await crearSku(p);
    // KIT3: 3 piezas distintas, una de cada. KITP1: 2 × P1. VACIO: sin componentes.
    await crearSku("KIT3", true, "Kit de 3");
    await crearSku("KITP1", true, "Kit de P1");
    await crearSku("VACIO", true, "Kit vacío");
    await componente("KIT3", "P1", 1);
    await componente("KIT3", "P2", 1);
    await componente("KIT3", "P3", 1);
    await componente("KITP1", "P1", 2);
    await aplicarMovimientos(A, {
      claveIdempotencia: `kits-${sufijo}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuarioA },
      lineas: ["P1", "P2", "P3", "SUELTO"].map((p) => ({ tipo: "entrada" as const, bodegaId: bodegaA, skuId: ids[p], cantidad: 100 })),
    });
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    await solicitarConvenio(B, usuarioB, bodegaA);
    convenioId = (await listarConvenios(B)).comoVendedora[0].id;
    await decidirConvenio(A, usuarioA, convenioId, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("un kit de 3 piezas × 2 unidades va al convenio y aparta 6", async () => {
    const antes = await saldos("P1", "P2", "P3");
    const pedidoId = await ventaDeB([["KIT3", 2]]);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    expect((await despachoDe(pedidoId)).stockReserva).toBe("reservado");
    const despues = await saldos("P1", "P2", "P3");
    for (const p of ["P1", "P2", "P3"]) expect(despues[p]).toEqual({ d: antes[p].d - 2, r: antes[p].r + 2 });
    const apartado = ["P1", "P2", "P3"].reduce((t, p) => t + despues[p].r - antes[p].r, 0);
    expect(apartado).toBe(6);
  });

  it("un componente repetido en dos líneas se suma", async () => {
    const antes = await saldos("P1", "P2", "P3");
    // KIT3 × 1 (1 P1) + KITP1 × 2 (4 P1) = 5 P1.
    const pedidoId = await ventaDeB([["KIT3", 1], ["KITP1", 2]]);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    const despues = await saldos("P1", "P2", "P3");
    expect(despues.P1.r - antes.P1.r).toBe(5);
    expect(despues.P2.r - antes.P2.r).toBe(1);
    const reservas = (await salidasDe((await despachoDe(pedidoId)).id)).filter((m) => m.tipo === "reserva");
    expect(reservas.filter((m) => m.skuId === ids.P1)).toHaveLength(1);
  });

  it("liberar devuelve las 6 piezas apartadas", async () => {
    const antes = await saldos("P1", "P2", "P3");
    const pedidoId = await ventaDeB([["KIT3", 2]]);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    const [{ liberar }] = (await dbComoEmpresa(B, (tx) => tx.execute(sql`select liberar_stock_convenio(${d.id}::uuid) as liberar`))) as unknown as { liberar: string }[];
    expect(liberar).toBe("cancelado");
    expect(await saldos("P1", "P2", "P3")).toEqual(antes);
    expect((await despachoDe(pedidoId)).stockReserva).toBe("liberado");
  });

  it("la devolución del #950 libera las mismas piezas", async () => {
    const antes = await saldos("P1", "P2", "P3");
    const pedidoId = await ventaDeB([["KIT3", 2]]);
    await despacharAutomaticoAConvenio(B, pedidoId);
    expect((await devolverDespachoConvenio(A, usuarioA, (await despachoDe(pedidoId)).id, "sin_stock", null)).devuelto).toBe(true);
    expect(await saldos("P1", "P2", "P3")).toEqual(antes);
  });

  it("confirmar convierte la reserva en salida sin descontar dos veces", async () => {
    const antes = await saldos("P1", "P2", "P3");
    const pedidoId = await ventaDeB([["KIT3", 2]]);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    await marcarDespachadoConvenio(A, usuarioA, d.id, null);
    // El disponible bajó UNA vez (al apartar) y el reservado volvió a cero.
    for (const p of ["P1", "P2", "P3"]) expect((await saldos(p))[p]).toEqual({ d: antes[p].d - 2, r: antes[p].r });
    const movimientos = await salidasDe(d.id);
    expect(movimientos.filter((m) => m.tipo === "salida")).toHaveLength(0);
    expect(movimientos.filter((m) => m.tipo === "confirmacion")).toHaveLength(3);
    await expect(marcarDespachadoConvenio(A, usuarioA, d.id, null)).rejects.toThrow(/ya está marcado/);
  });

  // Despacho creado a mano por la vendedora, como uno anterior a la reserva.
  async function despachoSinReserva(lineas: [string, number][]) {
    const venta = await crearVentaDePrueba(B, { lineas: 1 });
    return dbComoEmpresa(B, async (tx) => {
      const [d] = await tx
        .insert(despachosConvenio)
        .values({ convenioId, bodegaId: bodegaA, empresaDuenaId: A, empresaVendedoraId: B, pedidoId: venta.pedidoId, numeroPedido: `KIT-${venta.pedidoId}`, vendedoraNombre: "Vendedora" })
        .returning({ id: despachosConvenio.id });
      for (const [codigo, cantidad] of lineas) {
        await tx.insert(despachoConvenioItems).values({ despachoId: d.id, empresaDuenaId: A, empresaVendedoraId: B, sku: cod(codigo), cantidad });
      }
      return d.id;
    });
  }

  it("despacho sin reserva: al marcar despachado descuenta los componentes", async () => {
    const antes = await saldos("P1", "P2", "P3");
    const id = await despachoSinReserva([["KIT3", 2], ["KITP1", 1]]);
    await marcarDespachadoConvenio(A, usuarioA, id, null);
    const despues = await saldos("P1", "P2", "P3");
    expect(despues.P1.d - antes.P1.d).toBe(-4); // 2 del KIT3 + 2 del KITP1
    expect(despues.P2.d - antes.P2.d).toBe(-2);
    expect(despues.P3.d - antes.P3.d).toBe(-2);
    const salidas = (await salidasDe(id)).filter((m) => m.tipo === "salida");
    expect(salidas).toHaveLength(3);
  });

  it("kit sin componentes: va sin reserva, la tarjeta avisa y no se puede despachar", async () => {
    const pedidoId = await ventaDeB([["VACIO", 1]]);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    const d = await despachoDe(pedidoId);
    expect(d.stockReserva).toBe("sin_reserva");
    const vista = (await listarDespachosConvenioComoDuena(A, { estado: "pendiente" })).find((x) => x.id === d.id)!;
    expect(vista.lineas[0].kitSinComponentes).toBe(true);
    await expect(marcarDespachadoConvenio(A, usuarioA, d.id, null)).rejects.toThrow(/Kit sin componentes en la bodega/);
  });

  // Decisión: un componente ARCHIVADO cuenta. Es la pieza física; archivar el
  // SKU no cambia la receta del kit (y la FK no deja borrarlo).
  it("un kit con un componente archivado aparta igual esa pieza", async () => {
    await crearSku("ARCH");
    await aplicarMovimientos(A, { claveIdempotencia: `arch-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: ids.ARCH, cantidad: 10 }] });
    await crearSku("KARCH", true, "Kit con archivado");
    await componente("KARCH", "ARCH", 2);
    await dbComoEmpresa(A, (tx) => tx.update(skus).set({ archivadoEn: new Date() }).where(eq(skus.id, ids.ARCH)));
    const antes = await saldos("ARCH");
    const pedidoId = await ventaDeB([["KARCH", 1]]);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    expect((await despachoDe(pedidoId)).stockReserva).toBe("reservado");
    expect(await saldos("ARCH")).toEqual({ ARCH: { d: antes.ARCH.d - 2, r: antes.ARCH.r + 2 } });
  });

  // Una fila con cantidad 0 se ignora: no divide por cero en
  // stock_convenio_para_lineas ni aparta 0. Si no queda ninguna fila
  // válida, el kit es «sin componentes».
  it("un componente con cantidad 0 no divide por cero ni aparta 0", async () => {
    await crearSku("KCERO", true, "Kit con cero");
    await componente("KCERO", "P1", 0);
    await componente("KCERO", "P2", 1);
    await crearSku("KSOLOCERO", true, "Kit solo con cero");
    await componente("KSOLOCERO", "P1", 0);
    const filas = (await dbComoEmpresa(B, (tx) =>
      tx.execute(sql`select sku, disponible from stock_convenio_para_lineas(${convenioId}::uuid, array[${cod("KCERO")}, ${cod("KSOLOCERO")}]::text[])`)
    )) as unknown as { sku: string; disponible: number }[];
    const disp = new Map(filas.map((f) => [f.sku, Number(f.disponible)]));
    expect(disp.get(cod("KCERO"))).toBe((await saldos("P2")).P2.d);
    expect(disp.get(cod("KSOLOCERO"))).toBe(0);

    const antes = await saldos("P1", "P2");
    const pedidoId = await ventaDeB([["KCERO", 2]]);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    expect(d.stockReserva).toBe("reservado");
    const despues = await saldos("P1", "P2");
    expect(despues.P1).toEqual(antes.P1);
    expect(despues.P2.r - antes.P2.r).toBe(2);
    expect((await salidasDe(d.id)).filter((m) => m.skuId === ids.P1)).toHaveLength(0);

    const soloCero = await ventaDeB([["KSOLOCERO", 1]]);
    await despacharAutomaticoAConvenio(B, soloCero);
    const dc = await despachoDe(soloCero);
    expect(dc.stockReserva).toBe("sin_reserva");
    expect((await listarDespachosConvenioComoDuena(A, { estado: "pendiente" })).find((x) => x.id === dc.id)!.lineas[0].kitSinComponentes).toBe(true);
  });

  // Decisión: un kit con otro kit adentro NO se despieza (un solo nivel, sin
  // recursión, así no hay bucle). Va sin reserva, la tarjeta avisa y no se
  // puede marcar despachado hasta dejar sus piezas sueltas.
  it("un kit que contiene otro kit va sin reserva, con aviso claro y sin bucle", async () => {
    await crearSku("KANID", true, "Kit anidado");
    await componente("KANID", "KIT3", 1);
    await componente("KANID", "P1", 1);
    // Ciclo a propósito (KANID ↔ KCICLO): la reserva no se cuelga.
    await crearSku("KCICLO", true, "Kit en ciclo");
    await componente("KCICLO", "KANID", 1);
    await componente("KANID", "KCICLO", 1);
    const antes = await saldos("P1", "P2", "P3");
    const pedidoId = await ventaDeB([["KANID", 1]]);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    const d = await despachoDe(pedidoId);
    expect(d.stockReserva).toBe("sin_reserva");
    expect(await saldos("P1", "P2", "P3")).toEqual(antes);
    const vista = (await listarDespachosConvenioComoDuena(A, { estado: "pendiente" })).find((x) => x.id === d.id)!;
    expect(vista.lineas[0].kitAnidado).toBe(true);
    await expect(marcarDespachadoConvenio(A, usuarioA, d.id, null)).rejects.toThrow(/Kit con otro kit adentro/);
  });

  it("la tarjeta de la dueña trae las piezas del kit multiplicadas por las unidades", async () => {
    const pedidoId = await ventaDeB([["KIT3", 2]]);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    const vista = (await listarDespachosConvenioComoDuena(A, { estado: "pendiente" })).find((x) => x.id === d.id)!;
    expect(vista.lineas[0].piezas).toEqual([
      { sku: cod("P1"), nombre: "Pieza P1", cantidad: 2 },
      { sku: cod("P2"), nombre: "Pieza P2", cantidad: 2 },
      { sku: cod("P3"), nombre: "Pieza P3", cantidad: 2 },
    ]);
  });

  // Funciones internas de kits: como _liberar_reserva_convenio, SECURITY
  // DEFINER con search_path fijo y sin EXECUTE para app_user.
  it("_componentes_convenio y _reservado_convenio son internas", async () => {
    for (const firma of ["_componentes_convenio(uuid,uuid)", "_reservado_convenio(uuid,uuid)"]) {
      const [f] = await clienteDueno`
        SELECT p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_user
        FROM pg_proc p WHERE p.oid = ${firma}::regprocedure`;
      expect(f.definer).toBe(true);
      expect(f.config).toContain("search_path=public, pg_temp");
      expect(f.app_user).toBe(false);
    }
  });

  // Reserva hecha con la lógica anterior a los kits (una fila de kardex por
  // línea, escrita como lo hacía _reservar_stock_convenio): liberar y
  // confirmar la leen igual desde el kardex. Se arma con la conexión de dueño
  // de la base (DATABASE_URL de CI): app_user no escribe el kardex a mano.
  async function reservaAntigua(despachoId: string, codigo: string, cantidad: number) {
    await clienteDueno.begin(async (q) => {
      const [s] = await q`
        UPDATE stock_bodega SET disponible = disponible - ${cantidad}, reservado = reservado + ${cantidad}, actualizado_ts = now()
        WHERE empresa_id = ${A} AND bodega_id = ${bodegaA} AND sku_id = ${ids[codigo]}
        RETURNING disponible, reservado, en_transito`;
      await q`
        INSERT INTO kardex_movimientos (empresa_id, ts, grupo_id, linea, clave_idempotencia, tipo, origen, bodega_id, sku_id,
          delta_disponible, delta_reservado, delta_en_transito, saldo_disponible, saldo_reservado, saldo_en_transito,
          referencia_id, actor_tipo, usuario_id, nota)
        VALUES (${A}, now(), gen_random_uuid(), 1, ${`convenio:${despachoId}:reserva`}, 'reserva', 'convenio', ${bodegaA}, ${ids[codigo]},
          ${-cantidad}, ${cantidad}, 0, ${s.disponible}, ${s.reservado}, ${s.en_transito},
          ${despachoId}, 'sistema', NULL, 'Apartado (reserva anterior a los kits)')`;
      await q`UPDATE despachos_convenio SET stock_reserva = 'reservado' WHERE id = ${despachoId}`;
    });
  }

  it("un despacho reservado antes de este cambio libera y confirma igual desde el kardex", async () => {
    const antes = await saldos("SUELTO");
    const aLiberar = await despachoSinReserva([["SUELTO", 3]]);
    await reservaAntigua(aLiberar, "SUELTO", 3);
    expect(await saldos("SUELTO")).toEqual({ SUELTO: { d: antes.SUELTO.d - 3, r: antes.SUELTO.r + 3 } });
    await dbComoEmpresa(B, (tx) => tx.execute(sql`select liberar_stock_convenio(${aLiberar}::uuid)`));
    expect(await saldos("SUELTO")).toEqual(antes);

    const aConfirmar = await despachoSinReserva([["SUELTO", 2]]);
    await reservaAntigua(aConfirmar, "SUELTO", 2);
    await marcarDespachadoConvenio(A, usuarioA, aConfirmar, null);
    expect(await saldos("SUELTO")).toEqual({ SUELTO: { d: antes.SUELTO.d - 2, r: antes.SUELTO.r } });
    expect((await salidasDe(aConfirmar)).filter((m) => m.tipo === "salida")).toHaveLength(0);
  });
});
