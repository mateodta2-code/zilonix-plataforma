// @vitest-environment jsdom
//
// Publicidad se actualiza sola (2-dic-2026): sin botón «Actualizar ahora».
// Al abrir, si los datos tienen 30 minutos o más, pide la actualización;
// con la página abierta, repite cada 30 minutos. La banda azul se ve
// mientras corre.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const refresh = vi.fn();
const enrutador = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => enrutador }));
vi.mock("./actions", () => ({ actualizarPublicidadAction: vi.fn() }));

import { FormActualizar, TITULO_ACTUALIZANDO } from "./FormActualizar";
import { actualizarPublicidadAction } from "./actions";

const AHORA = new Date("2026-12-02T15:00:00Z").getTime();
const hace = (min: number) => new Date(AHORA - min * 60_000).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("FormActualizar: actualización automática", () => {
  it("con datos de hace 45 min se actualiza sola al abrir, con la banda, y refresca al terminar", async () => {
    let resolver!: (v: unknown) => void;
    vi.mocked(actualizarPublicidadAction).mockReturnValue(new Promise((r) => (resolver = r)) as never);
    render(<FormActualizar cuentaMlId="c1" ultimaTs={hace(45)} enCurso={false} />);
    expect(actualizarPublicidadAction).toHaveBeenCalledTimes(1);
    const enviado = vi.mocked(actualizarPublicidadAction).mock.calls[0][0] as FormData;
    expect(enviado.get("cuentaMlId")).toBe("c1");
    expect(screen.getByText(TITULO_ACTUALIZANDO)).toBeTruthy();
    await act(async () => resolver({ ok: true, aviso: "Listo" }));
    expect(screen.queryByText(TITULO_ACTUALIZANDO)).toBeNull();
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByText("Actualizar ahora")).toBeNull();
  });

  it("con datos de hace 10 min no pide nada; a los 30 min sí", async () => {
    vi.mocked(actualizarPublicidadAction).mockResolvedValue({ ok: true, aviso: "Listo" });
    render(<FormActualizar cuentaMlId="c1" ultimaTs={hace(10)} enCurso={false} />);
    expect(actualizarPublicidadAction).not.toHaveBeenCalled();
    expect(screen.getByText(/Actualizado hace 10 min/)).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(19 * 60_000);
    });
    expect(actualizarPublicidadAction).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(actualizarPublicidadAction).toHaveBeenCalledTimes(1);
  });

  it("si falla, no reintenta cada minuto: espera 30 minutos", async () => {
    vi.mocked(actualizarPublicidadAction).mockResolvedValue({ ok: false, aviso: "No se pudo" });
    render(<FormActualizar cuentaMlId="c1" ultimaTs={hace(120)} enCurso={false} />);
    await act(async () => {});
    expect(screen.getByText("No se pudo")).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(29 * 60_000);
    });
    expect(actualizarPublicidadAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(actualizarPublicidadAction).toHaveBeenCalledTimes(2);
  });

  it("si ya hay una en curso (otra pestaña o el cron) no pide otra: solo refresca la pantalla", async () => {
    render(<FormActualizar cuentaMlId="c1" ultimaTs={hace(120)} enCurso />);
    expect(actualizarPublicidadAction).not.toHaveBeenCalled();
    expect(screen.getByText(/Actualizando…/)).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
