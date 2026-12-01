import { beforeEach, describe, expect, it, vi } from "vitest";

// Prueba unitaria del armado de filas (montos y forma de la respuesta),
// no de aislamiento: la base se reemplaza por un tx falso que solo
// registra lo que se habría guardado. El aislamiento por RLS de
// pedidos_falabella se prueba aparte contra Postgres real.
const llamarFalabella = vi.fn();
const valoresGuardados: Record<string, unknown>[] = [];
// Filas que el tx falso devuelve al leer lo ya guardado (items previos).
let filasPrevias: { id: string; items: unknown; estado?: string }[] = [];
const dbComoEmpresa = vi.fn(async (_empresaId: string, fn: (tx: unknown) => Promise<unknown>) => {
  const tx = {
    select: () => ({ from: () => ({ where: async () => filasPrevias }) }),
    insert: () => ({
      values: (valores: Record<string, unknown>) => {
        valoresGuardados.push(valores);
        // .returning() (28-nov): importarPedidos pregunta si la fila es nueva (xmax = 0).
        return { onConflictDoUpdate: () => ({ returning: async () => [{ nueva: false, id: "pf-1" }] }) };
      },
    }),
  };
  return fn(tx);
});

vi.mock("@/lib/falabella/cliente", () => ({ llamarFalabella: (...args: unknown[]) => llamarFalabella(...args) }));
vi.mock("@/lib/falabella/cuentas", () => ({
  obtenerCredenciales: async () => ({ userId: "vendedor@ejemplo.com", apiKey: "clave", sellerId: "S1" }),
}));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: (...args: Parameters<typeof dbComoEmpresa>) => dbComoEmpresa(...args) }));

const { importarPedidos, eventoDeCambio } = await import("./pedidos");
const { MontoFalabellaInvalidoError } = await import("./montos");

function respuestas(orden: Record<string, unknown>, item: Record<string, unknown>) {
  llamarFalabella.mockImplementation(async ({ action }: { action: string }) => {
    // Una sola orden llega como OBJETO, no como arreglo (así responde
    // Falabella cuando hay un único resultado).
    if (action === "GetOrders") return { TotalCount: "1", Orders: { Order: orden } };
    if (action === "GetOrderItems") return { OrderItems: { OrderItem: item } };
    if (action === "GetProducts") return { Products: "" };
    throw new Error(`acción inesperada ${action}`);
  });
}

const ordenBase = {
  OrderId: "777001",
  CreatedAt: "2026-11-15 10:00:00",
  Price: "78,000.00",
  GrandTotal: "78,000.00",
  Statuses: { Status: "pending" },
};
const itemBase = {
  OrderItemId: "1",
  Sku: "SKU-1",
  Name: "Producto",
  ItemPrice: "78,000.00",
  PaidPrice: "78,000.00",
  Status: "pending",
  Currency: "COP",
};

describe("importarPedidos", () => {
  beforeEach(() => {
    valoresGuardados.length = 0;
    filasPrevias = [];
    llamarFalabella.mockReset();
    dbComoEmpresa.mockClear();
  });

  // Issue #805: GetOrderItems no trae foto; se pide MainImage con una sola
  // GetProducts por lote de SKU y se guarda dentro del item (sin migración).
  it("guarda MainImage de GetProducts como ImagenUrl en cada item, con una sola llamada por lote", async () => {
    llamarFalabella.mockImplementation(async ({ action }: { action: string }) => {
      if (action === "GetOrders") return { TotalCount: "1", Orders: { Order: ordenBase } };
      if (action === "GetOrderItems") return { OrderItems: { OrderItem: [itemBase, { ...itemBase, OrderItemId: "2", Sku: "SKU-2" }] } };
      if (action === "GetProducts") return { Products: { Product: [{ SellerSku: "SKU-1", MainImage: "https://img.ejemplo/a.jpg" }, { SellerSku: "SKU-2", MainImage: "http://img.ejemplo/b.jpg" }] } };
      throw new Error(`acción inesperada ${action}`);
    });
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    const productos = llamarFalabella.mock.calls.filter(([a]) => a.action === "GetProducts");
    expect(productos).toHaveLength(1);
    expect(JSON.parse(productos[0][0].parametros.SkuSellerList)).toEqual(["SKU-1", "SKU-2"]);
    const items = valoresGuardados[0].items as { Sku: string; ImagenUrl?: string }[];
    expect(items.find((i) => i.Sku === "SKU-1")?.ImagenUrl).toBe("https://img.ejemplo/a.jpg");
    expect(items.find((i) => i.Sku === "SKU-2")?.ImagenUrl).toBeUndefined();
  });

  it("si GetProducts falla, el pedido se importa igual sin foto", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    llamarFalabella.mockImplementation(async ({ action }: { action: string }) => {
      if (action === "GetOrders") return { TotalCount: "1", Orders: { Order: ordenBase } };
      if (action === "GetOrderItems") return { OrderItems: { OrderItem: itemBase } };
      throw new Error("falló");
    });
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect(valoresGuardados).toHaveLength(1);
    expect((valoresGuardados[0].items as { ImagenUrl?: string }[])[0].ImagenUrl).toBeUndefined();
  });

  it("resincronizar con GetProducts en error conserva la ImagenUrl ya guardada", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    filasPrevias = [{ id: "777001", items: [{ Sku: "SKU-1", ImagenUrl: "https://img.ejemplo/a.jpg" }] }];
    llamarFalabella.mockImplementation(async ({ action }: { action: string }) => {
      if (action === "GetOrders") return { TotalCount: "1", Orders: { Order: ordenBase } };
      if (action === "GetOrderItems") return { OrderItems: { OrderItem: itemBase } };
      throw new Error("falló");
    });
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect((valoresGuardados[0].items as { ImagenUrl?: string }[])[0].ImagenUrl).toBe("https://img.ejemplo/a.jpg");
  });

  // Issue #422: el «Nº de orden» del Reporte de transacciones es el
  // OrderNumber de GetOrders (3260783999), no el OrderId (8002135931).
  // Constelación de En vivo (1-dic-2026): historial de estados.
  it("si la orden cambió de estado, anota el evento con el estado anterior", async () => {
    filasPrevias = [{ id: "777001", items: [], estado: "pending" }];
    respuestas({ ...ordenBase, Statuses: { Status: "shipped" } }, itemBase);
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    const eventos = valoresGuardados.find((v) => Array.isArray(v)) as unknown as Record<string, unknown>[] | undefined;
    expect(eventos).toEqual([{ empresaId: "empresa-1", pedidoFalabellaId: "pf-1", estado: "shipped", estadoAnterior: "pending" }]);
  });

  it("si el estado no cambió, no anota nada", async () => {
    filasPrevias = [{ id: "777001", items: [], estado: "pending" }];
    respuestas(ordenBase, itemBase);
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect(valoresGuardados.some((v) => Array.isArray(v))).toBe(false);
  });

  it("eventoDeCambio: orden nueva solo si ya pasó de pendiente; nunca «desconocido»", () => {
    expect(eventoDeCambio(undefined, "pending")).toBeNull();
    expect(eventoDeCambio(undefined, "ready_to_ship")).toEqual({ estado: "ready_to_ship", estadoAnterior: null });
    expect(eventoDeCambio("ready_to_ship", "ready_to_ship")).toBeNull();
    expect(eventoDeCambio("shipped", "delivered")).toEqual({ estado: "delivered", estadoAnterior: "shipped" });
    expect(eventoDeCambio("shipped", "desconocido")).toBeNull();
  });

  it("guarda el OrderNumber de la orden en numeroOrden", async () => {
    respuestas({ ...ordenBase, OrderId: "8002135931", OrderNumber: 3260783999 }, itemBase);
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect(valoresGuardados[0]).toMatchObject({ pedidoIdExterno: "8002135931", numeroOrden: "3260783999" });
  });

  // Mapa de Inicio (30-nov): solo City y Region de AddressShipping.
  it("guarda ciudad y departamento de AddressShipping, nunca nombre ni dirección", async () => {
    respuestas(
      {
        ...ordenBase,
        AddressShipping: { FirstName: "Ana", LastName: "Pérez", Address1: "Calle 1 # 2-3", Phone: "3000000000", City: " MEDELLÍN ", Region: "ANTIOQUIA" },
      },
      itemBase
    );
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect(valoresGuardados[0]).toMatchObject({ envioCiudad: "MEDELLÍN", envioDepartamento: "ANTIOQUIA" });
    expect(JSON.stringify(valoresGuardados[0])).not.toMatch(/Ana|Pérez|Calle 1|3000000000/);
  });

  it("sin AddressShipping deja ciudad y departamento en null", async () => {
    respuestas(ordenBase, itemBase);
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect(valoresGuardados[0]).toMatchObject({ envioCiudad: null, envioDepartamento: null });
  });

  it("deja numeroOrden en null si la orden no trae OrderNumber", async () => {
    respuestas(ordenBase, itemBase);
    await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));
    expect(valoresGuardados[0]).toMatchObject({ numeroOrden: null });
  });

  it("normaliza Price/GrandTotal/ItemPrice/PaidPrice con coma de miles y acepta una orden como objeto", async () => {
    respuestas(ordenBase, itemBase);
    const resultado = await importarPedidos("empresa-1", "cuenta-1", new Date("2026-09-16T00:00:00Z"));

    expect(resultado).toEqual({ importados: 1, truncado: false });
    expect(valoresGuardados).toHaveLength(1);
    const fila = valoresGuardados[0] as { pedidoIdExterno: string; total: string; estado: string; items: Record<string, unknown>[] };
    expect(fila.pedidoIdExterno).toBe("777001");
    expect(fila.total).toBe("78000.00");
    expect(fila.estado).toBe("pending");
    expect(fila.items).toHaveLength(1);
    expect(fila.items[0].ItemPrice).toBe("78000.00");
    expect(fila.items[0].PaidPrice).toBe("78000.00");
  });

  it("sin GrandTotal usa Price, también normalizado", async () => {
    respuestas({ ...ordenBase, GrandTotal: undefined, Price: "1,234,567.89" }, itemBase);
    await importarPedidos("empresa-1", "cuenta-1", new Date());
    expect((valoresGuardados[0] as { total: string }).total).toBe("1234567.89");
  });

  it("un monto con formato desconocido falla con campo y OrderId, sin abrir la transacción", async () => {
    respuestas(ordenBase, { ...itemBase, PaidPrice: "78.000,00" });
    const error = await importarPedidos("empresa-1", "cuenta-1", new Date()).catch((e) => e);

    expect(error).toBeInstanceOf(MontoFalabellaInvalidoError);
    expect(error.campo).toBe("PaidPrice");
    expect(error.orderId).toBe("777001");
    expect(dbComoEmpresa).not.toHaveBeenCalled();
  });
});
