// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/app/panel/actions", () => ({ cambiarEmpresaActiva: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { SelectorEmpresa } from "./SelectorEmpresa";

afterEach(cleanup);
const empresas = [
  { id: "A", nombre: "Zilonix" },
  { id: "B", nombre: "JCR" },
];

describe("SelectorEmpresa", () => {
  it("refleja la empresa activa del servidor aunque cambie después", () => {
    const { rerender } = render(<SelectorEmpresa empresaActivaId="A" empresas={empresas} />);
    const sel = () => screen.getByRole("combobox") as HTMLSelectElement;
    expect(sel().value).toBe("A");
    expect(sel().getAttribute("autocomplete")).toBe("off");
    rerender(<SelectorEmpresa empresaActivaId="B" empresas={empresas} />);
    expect(sel().value).toBe("B");
  });
});
