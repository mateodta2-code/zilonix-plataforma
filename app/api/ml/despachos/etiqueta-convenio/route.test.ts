import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerDespachoConvenioParaGuia } from "@/lib/convenios/despachos";
import { EtiquetaNoImprimibleError, obtenerEtiquetasPdf } from "@/lib/ml/despachos";
import { GET } from "./route";

vi.mock("next/headers", () => ({ cookies: () => ({ get: () => ({ value: "duena" }) }) }));
vi.mock("@/lib/usuarios", () => ({ obtenerOCrearUsuarioActual: vi.fn(async () => ({ id: "u1" })) }));
vi.mock("@/lib/empresas", () => ({ listarEmpresasDeUsuario: vi.fn(async () => [{ id: "duena" }]) }));
vi.mock("@/lib/permisos", () => ({ requierePermiso: vi.fn(async () => undefined) }));
vi.mock("@/lib/convenios/despachos", () => ({ obtenerDespachoConvenioParaGuia: vi.fn() }));
vi.mock("@/lib/ml/despachos", () => ({
  EtiquetaNoImprimibleError: class EtiquetaNoImprimibleError extends Error {},
  obtenerEtiquetasPdf: vi.fn(),
}));
vi.mock("@/lib/pdf-etiqueta", () => ({
  recortarGuias: vi.fn(async (b: ArrayBuffer) => b),
  agregarContenidoAEtiqueta: vi.fn(async (b: ArrayBuffer) => b),
  reescalarEtiquetaASticker: vi.fn(async (b: ArrayBuffer) => b),
}));

const llamar = (q = "despachoId=dc-1&formato=normal") => GET(new NextRequest(`https://x.test/api/ml/despachos/etiqueta-convenio?${q}`));
const envio = (extra: Record<string, unknown> = {}) => ({
  empresaVendedoraId: "vendedora",
  cuentaMlId: "cuenta-v",
  shipmentIdExterno: "555",
  logisticType: "xd_drop_off",
  status: "ready_to_ship",
  estadoConvenio: "pendiente",
  items: [],
  ...extra,
});

describe("GET etiqueta de un despacho de convenio (#879)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("empresa que no es la dueña (o la vendedora) → 404 y nunca llama a ML", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(null);
    expect((await llamar()).status).toBe(404);
    expect(obtenerDespachoConvenioParaGuia).toHaveBeenCalledWith("duena", "dc-1");
    expect(obtenerEtiquetasPdf).not.toHaveBeenCalled();
  });

  it("dueña, ready_to_ship, no Full → PDF con el token de la vendedora y sin token en la respuesta", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(envio() as never);
    vi.mocked(obtenerEtiquetasPdf).mockResolvedValue(new TextEncoder().encode("%PDF-1.4").buffer as ArrayBuffer);
    const res = await llamar();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(obtenerEtiquetasPdf).toHaveBeenCalledWith("vendedora", "cuenta-v", ["555"]);
    expect(JSON.stringify([...res.headers.entries()])).not.toMatch(/token|bearer/i);
  });

  it("envío que no está ready_to_ship → 409 sin llamar a ML", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(envio({ status: "shipped" }) as never);
    expect((await llamar()).status).toBe(409);
    expect(obtenerEtiquetasPdf).not.toHaveBeenCalled();
  });

  it("Full → 400 sin llamar a ML", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(envio({ logisticType: "fulfillment" }) as never);
    expect((await llamar()).status).toBe(400);
    expect(obtenerEtiquetasPdf).not.toHaveBeenCalled();
  });

  it("ML dice no imprimible → 409; otro error de ML → 502 con mensaje fijo", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(envio() as never);
    vi.mocked(obtenerEtiquetasPdf).mockRejectedValueOnce(new EtiquetaNoImprimibleError());
    expect((await llamar()).status).toBe(409);
    vi.mocked(obtenerEtiquetasPdf).mockRejectedValueOnce(new Error("detalle crudo de ML"));
    const res = await llamar();
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("crudo");
  });

  // Regla de Mateo (#879): sin stock o con SKU inexistente en la bodega de la
  // dueña, la venta llega y la guía se imprime igual (la alerta solo vive en la tarjeta).
  it("sin_reserva y SKU que no existe en la bodega → imprime igual (200, PDF, token de la vendedora)", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(
      envio({ stockReserva: "sin_reserva", items: [{ titulo: "X", cantidad: 1, skuCodigo: "SKU-QUE-NO-EXISTE" }] }) as never,
    );
    vi.mocked(obtenerEtiquetasPdf).mockResolvedValue(new TextEncoder().encode("%PDF-1.4").buffer as ArrayBuffer);
    const res = await llamar();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(obtenerEtiquetasPdf).toHaveBeenCalledWith("vendedora", "cuenta-v", ["555"]);
  });

  it("id ajeno: ni llama a ML ni pide el token de la vendedora", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(null);
    expect((await llamar("despachoId=dc-ajeno&formato=sticker")).status).toBe(404);
    expect(obtenerEtiquetasPdf).not.toHaveBeenCalled();
  });
});
