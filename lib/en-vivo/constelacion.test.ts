import { describe, expect, it, vi } from "vitest";

// Reglas puras: sin base de datos (el módulo la importa al cargar).
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));
vi.mock("@/lib/permisos", () => ({ requierePermiso: vi.fn() }));
vi.mock("@/app/panel/en-vivo/actions", () => ({ leerConstelacionAction: vi.fn() }));

import {
  agruparPorMarketplace,
  burbujasQueSubieron,
  clasificarEnvio,
  clasificarFalabella,
  conteosVacios,
  MAX_TIENDAS_ANILLO,
  modoAgrupado,
  movimientoFalabella,
  ordenAnillo,
  type Marketplace,
  type NodoCuenta,
} from "./constelacion-reglas";
import { disposicion, geometriaConstelacion, posicionesBurbujas, RADIO_ORBITA, RADIO_PUNTO, trayectoParticula } from "@/components/en-vivo/Constelacion";

// Vista «Constelación» de En vivo (1-dic-2026): reglas puras.

describe("clasificarEnvio", () => {
  it("pending/handling y ready_to_ship sin guía impresa van a «Por preparar»", () => {
    expect(clasificarEnvio("pending", null, false)).toBe("preparando");
    expect(clasificarEnvio("handling", null, false)).toBe("preparando");
    expect(clasificarEnvio("ready_to_ship", "ready_to_print", false)).toBe("preparando");
    expect(clasificarEnvio("ready_to_ship", "invoice_pending", false)).toBe("preparando");
    expect(clasificarEnvio("ready_to_ship", null, false)).toBe("preparando");
  });

  it("ready_to_ship con guía impresa o en espera de recogida es «Listo para despachar»", () => {
    expect(clasificarEnvio("ready_to_ship", "printed", false)).toBe("listo");
    expect(clasificarEnvio("ready_to_ship", "ready_for_pickup", false)).toBe("listo");
  });

  it("ya recogido o shipped es «En camino»; con demora o no entregado es «Novedad»", () => {
    expect(clasificarEnvio("ready_to_ship", "picked_up", false)).toBe("en_camino");
    expect(clasificarEnvio("shipped", "in_transit", false)).toBe("en_camino");
    expect(clasificarEnvio("shipped", "delayed", false)).toBe("novedad");
    expect(clasificarEnvio("not_delivered", null, false)).toBe("novedad");
  });

  it("delivered solo cuenta si fue hoy; cancelado o desconocido no se dibuja", () => {
    expect(clasificarEnvio("delivered", null, true)).toBe("entregado");
    expect(clasificarEnvio("delivered", null, false)).toBeNull();
    expect(clasificarEnvio("cancelled", null, true)).toBeNull();
    expect(clasificarEnvio(null, null, false)).toBeNull();
    expect(clasificarEnvio("algo_nuevo", null, false)).toBeNull();
  });
});

describe("Falabella", () => {
  it("clasifica los estados de GetOrders; failed, canceled y desconocidos no se dibujan", () => {
    expect(clasificarFalabella("pending", false)).toBe("preparando");
    expect(clasificarFalabella("ready_to_ship", false)).toBe("listo");
    expect(clasificarFalabella("shipped", false)).toBe("en_camino");
    expect(clasificarFalabella("returned", false)).toBe("novedad");
    expect(clasificarFalabella("delivered", true)).toBe("entregado");
    expect(clasificarFalabella("delivered", false)).toBeNull();
    for (const estado of ["failed", "canceled", "desconocido", "algo_nuevo"]) expect(clasificarFalabella(estado, true)).toBeNull();
  });

  it("cada cambio de estado relevante es un movimiento; pending no", () => {
    expect(movimientoFalabella("ready_to_ship")).toBe("listo");
    expect(movimientoFalabella("shipped")).toBe("en_camino");
    expect(movimientoFalabella("delivered")).toBe("entregado");
    expect(movimientoFalabella("returned")).toBe("novedad");
    expect(movimientoFalabella("pending")).toBeNull();
  });
});

describe("burbujasQueSubieron", () => {
  const nodo = (id: string, cambios: Partial<NodoCuenta["conteos"]> = {}): NodoCuenta => ({
    id,
    nombre: id,
    marketplace: "ml",
    movimientos: 0,
    conteos: { ...conteosVacios(), ...cambios },
  });

  it("la primera carga no dispara partículas", () => {
    expect(burbujasQueSubieron(null, [nodo("a", { ventas: 3 })])).toEqual([]);
  });

  it("solo las burbujas que subieron, en cuentas que ya estaban", () => {
    const antes = [nodo("a", { ventas: 1, en_camino: 4 })];
    const ahora = [nodo("a", { ventas: 2, en_camino: 3, entregado: 1 }), nodo("b", { ventas: 5 })];
    expect(burbujasQueSubieron(antes, ahora)).toEqual([
      { cuentaId: "a", estado: "ventas" },
      { cuentaId: "a", estado: "entregado" },
    ]);
  });
});

describe("geometría", () => {
  it("una cuenta: núcleo a la izquierda y cuenta a la derecha; hasta 4 sin repetirse", () => {
    const una = disposicion(1);
    expect(una.nucleo.x).toBeLessThan(una.nodos[0].x);
    const cuatro = disposicion(4).nodos;
    expect(new Set(cuatro.map((p) => `${Math.round(p.x)}-${Math.round(p.y)}`)).size).toBe(4);
  });

  it("las seis burbujas quedan alrededor del nodo, del lado contrario al núcleo", () => {
    const { nucleo, nodos } = disposicion(1);
    const burbujas = posicionesBurbujas(nodos[0], nucleo);
    expect(burbujas).toHaveLength(6);
    for (const b of burbujas) expect(Math.hypot(b.x - nodos[0].x, b.y - nodos[0].y)).toBeCloseTo(RADIO_ORBITA, 5);
    // Cuenta a la derecha del núcleo: el abanico mira a la derecha.
    expect(burbujas.reduce((s, b) => s + b.x, 0) / 6).toBeGreaterThan(nodos[0].x);
  });
});

// Modo agrupado (2-dic-2026): vendedores con más de 4 tiendas.
function tienda(id: string, marketplace: Marketplace, ventas = 0, movimientos = 0): NodoCuenta {
  return { id, nombre: `Tienda ${id}`, marketplace, movimientos, conteos: { ...conteosVacios(), ventas } };
}
function tiendas(ml: number, falabella: number): NodoCuenta[] {
  return [
    ...Array.from({ length: ml }, (_, i) => tienda(`ml${String(i).padStart(2, "0")}`, "ml", i, i * 2)),
    ...Array.from({ length: falabella }, (_, i) => tienda(`fa${String(i).padStart(2, "0")}`, "falabella", 1, 1)),
  ];
}
const distancia = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("modo agrupado", () => {
  it("se activa solo con más de 4 tiendas", () => {
    expect(modoAgrupado(4)).toBe(false);
    expect(modoAgrupado(5)).toBe(true);
    expect(geometriaConstelacion(tiendas(4, 0)).agrupado).toBe(false);
    expect(geometriaConstelacion(tiendas(4, 1)).agrupado).toBe(true);
  });

  it("agrupa por marketplace sumando los conteos de sus tiendas, Mercado Libre primero", () => {
    const grupos = agruparPorMarketplace(tiendas(3, 2));
    expect(grupos.map((g) => [g.id, g.tiendas])).toEqual([
      ["grupo-ml", 3],
      ["grupo-falabella", 2],
    ]);
    expect(grupos[0].conteos.ventas).toBe(0 + 1 + 2);
    expect(grupos[0].movimientos).toBe(0 + 2 + 4);
    expect(grupos[1].conteos.ventas).toBe(2);
    expect(agruparPorMarketplace(tiendas(6, 0)).map((g) => g.id)).toEqual(["grupo-ml"]);
  });

  it("el anillo va por marketplace y nombre, no por movimiento (los puntos no saltan entre refrescos)", () => {
    const orden = ordenAnillo([tienda("b", "falabella", 0, 99), tienda("z", "ml", 0, 1), tienda("a", "ml", 0, 50)]).map((c) => c.id);
    expect(orden).toEqual(["a", "z", "b"]);
  });

  it.each([
    [5, 0],
    [15, 5],
    [20, 0],
    [MAX_TIENDAS_ANILLO - 4, 4],
  ])("con %i de ML y %i de Falabella nada se monta", (ml, fa) => {
    const geo = geometriaConstelacion(tiendas(ml, fa));
    expect(geo.anillo).toHaveLength(ml + fa);
    expect(geo.nodos).toHaveLength(fa > 0 ? 2 : 1);
    // Puntos entre sí: al menos un punto de aire entre bordes.
    for (let i = 0; i < geo.anillo.length; i++)
      for (let j = i + 1; j < geo.anillo.length; j++)
        expect(distancia(geo.anillo[i].centro, geo.anillo[j].centro)).toBeGreaterThan(RADIO_PUNTO * 2 + 4);
    // Puntos contra hexágonos grandes (con su arco) y sus burbujas.
    for (const { centro } of geo.anillo)
      for (const n of geo.nodos) {
        expect(distancia(centro, n.centro)).toBeGreaterThan(n.radio + 10 + RADIO_PUNTO);
        for (const b of n.burbujas) expect(distancia(centro, b)).toBeGreaterThan(17 + RADIO_PUNTO);
      }
    // Todo dentro del lienzo de 1000×660.
    for (const { centro } of geo.anillo) {
      expect(centro.x).toBeGreaterThan(RADIO_PUNTO);
      expect(centro.x).toBeLessThan(1000 - RADIO_PUNTO);
      expect(centro.y).toBeGreaterThan(RADIO_PUNTO);
      expect(centro.y).toBeLessThan(660 - RADIO_PUNTO);
    }
  });

  it("la venta sale de ZIX hacia el punto de la tienda; lo demás va del punto a la burbuja de su marketplace", () => {
    const geo = geometriaConstelacion(tiendas(10, 3));
    const punto = geo.anillo.find((p) => p.cuenta.id === "fa01")!;
    const venta = trayectoParticula(geo, "fa01", "ventas")!;
    expect(venta.hasta).toEqual(punto.centro);
    expect(venta.desde.x).toBeCloseTo(geo.nucleo.x, 5);
    const falabella = geo.nodos.find((n) => n.nodo.marketplace === "falabella")!;
    const enCamino = trayectoParticula(geo, "fa01", "en_camino")!;
    expect(enCamino.desde).toEqual(punto.centro);
    expect(enCamino.hasta).toEqual(falabella.burbujas[3]);
    expect(trayectoParticula(geo, "no-existe", "ventas")).toBeNull();
  });
});
