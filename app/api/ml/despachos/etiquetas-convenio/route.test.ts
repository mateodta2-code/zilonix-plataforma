import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerDespachoConvenioParaGuia } from "@/lib/convenios/despachos";
import { EtiquetaNoImprimibleError, obtenerEtiquetasPdfPorEnvio } from "@/lib/ml/despachos";
import { POST } from "./route";

vi.mock("next/headers", () => ({ cookies: () => ({ get: () => ({ value: "duena" }) }) }));
vi.mock("@/lib/usuarios", () => ({ obtenerOCrearUsuarioActual: vi.fn(async () => ({ id: "u1" })) }));
vi.mock("@/lib/empresas", () => ({ listarEmpresasDeUsuario: vi.fn(async () => [{ id: "duena" }]) }));
vi.mock("@/lib/permisos", () => ({ requierePermiso: vi.fn(async () => undefined) }));
vi.mock("@/lib/convenios/despachos", () => ({ obtenerDespachoConvenioParaGuia: vi.fn() }));
vi.mock("@/lib/ml/despachos", () => ({
  EtiquetaNoImprimibleError: class EtiquetaNoImprimibleError extends Error {},
  obtenerEtiquetasPdfPorEnvio: vi.fn(),
}));
vi.mock("@/lib/pdf-etiqueta", () => ({
  prepararGuiaDeLote: vi.fn(async (b: ArrayBuffer) => b),
  unirPdfs: vi.fn(async (l: ArrayBuffer[]) => l[0]),
}));

function llamar(ids: string[], formato = "normal") {
  const fd = new FormData();
  for (const id of ids) fd.append("despachoId", id);
  fd.set("formato", formato);
  return POST(new NextRequest("https://x.test/api/ml/despachos/etiquetas-convenio", { method: "POST", body: fd }));
}
const envio = (shipment: string, extra: Record<string, unknown> = {}) => ({
  empresaVendedoraId: "vendedora",
  cuentaMlId: "cuenta-v",
  shipmentIdExterno: shipment,
  logisticType: "xd_drop_off",
  status: "ready_to_ship",
  estadoConvenio: "pendiente",
  items: [],
  ...extra,
});
const pdf = () => new TextEncoder().encode("%PDF-1.4").buffer as ArrayBuffer;

describe("POST etiquetas en lote de convenio (#879)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("un id ajeno rechaza TODO el request (404) sin pedir token ni llamar a ML", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockImplementation(async (_e, id) => (id === "dc-1" ? (envio("1") as never) : null));
    const res = await llamar(["dc-1", "dc-ajeno"]);
    expect(res.status).toBe(404);
    expect(obtenerEtiquetasPdfPorEnvio).not.toHaveBeenCalled();
  });

  it("dueña con ids propios → PDF, con el token de la vendedora (servidor) y el shipmentId resuelto allá", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockImplementation(async (_e, id) => envio(id === "dc-1" ? "111" : "222") as never);
    vi.mocked(obtenerEtiquetasPdfPorEnvio).mockResolvedValue([pdf(), pdf()]);
    const res = await llamar(["dc-1", "dc-2"], "sticker");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(obtenerDespachoConvenioParaGuia).toHaveBeenCalledWith("duena", "dc-1");
    expect(obtenerEtiquetasPdfPorEnvio).toHaveBeenCalledWith("vendedora", "cuenta-v", ["111", "222"]);
    expect(JSON.stringify([...res.headers.entries()])).not.toMatch(/token|bearer/i);
  });

  it("mezcla de vendedoras o cuentas → 400 sin llamar a ML", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockImplementation(async (_e, id) => envio(id, id === "dc-2" ? { cuentaMlId: "otra" } : {}) as never);
    expect((await llamar(["dc-1", "dc-2"])).status).toBe(400);
    expect(obtenerEtiquetasPdfPorEnvio).not.toHaveBeenCalled();
  });

  it("Full → 400 y no listo → 409, sin llamar a ML", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValueOnce(envio("1", { logisticType: "fulfillment" }) as never);
    expect((await llamar(["dc-1"])).status).toBe(400);
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValueOnce(envio("1", { status: "shipped" }) as never);
    expect((await llamar(["dc-1"])).status).toBe(409);
    expect(obtenerEtiquetasPdfPorEnvio).not.toHaveBeenCalled();
  });

  it("sin ids → 400; ML no imprimible → 409; otro error → 502 con mensaje fijo", async () => {
    expect((await llamar([])).status).toBe(400);
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(envio("1") as never);
    vi.mocked(obtenerEtiquetasPdfPorEnvio).mockRejectedValueOnce(new EtiquetaNoImprimibleError());
    expect((await llamar(["dc-1"])).status).toBe(409);
    vi.mocked(obtenerEtiquetasPdfPorEnvio).mockRejectedValueOnce(new Error("detalle crudo de ML"));
    const res = await llamar(["dc-1"]);
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("crudo");
  });

  // Regla de Mateo (#879): sin stock o con SKU inexistente en la bodega de la
  // dueña, la guía se imprime igual (la alerta solo vive en la tarjeta).
  it("sin_reserva y SKU que no existe en la bodega → imprime igual (200, PDF, token de la vendedora)", async () => {
    vi.mocked(obtenerDespachoConvenioParaGuia).mockResolvedValue(
      envio("111", { stockReserva: "sin_reserva", items: [{ titulo: "X", cantidad: 1, skuCodigo: "SKU-QUE-NO-EXISTE" }] }) as never,
    );
    vi.mocked(obtenerEtiquetasPdfPorEnvio).mockResolvedValue([pdf()]);
    const res = await llamar(["dc-1"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(obtenerEtiquetasPdfPorEnvio).toHaveBeenCalledWith("vendedora", "cuenta-v", ["111"]);
  });
});
