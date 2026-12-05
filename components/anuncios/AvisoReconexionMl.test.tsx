// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AvisoReconexionMl } from "./AvisoReconexionMl";

describe("AvisoReconexionMl", () => {
  afterEach(cleanup);

  it("no pinta nada si ninguna cuenta está caída", () => {
    const { container } = render(<AvisoReconexionMl cuentas={[]} puedeReconectar />);
    expect(container.innerHTML).toBe("");
  });

  it("nombra las cuentas caídas y lleva a Conectar marketplaces", () => {
    render(<AvisoReconexionMl cuentas={[{ id: "1", nickname: "TIENDA_UNO" }, { id: "2", nickname: "TIENDA_DOS" }]} puedeReconectar />);
    expect(screen.getByRole("alert").textContent).toContain("TIENDA_UNO, TIENDA_DOS");
    expect(screen.getByRole("link").getAttribute("href")).toBe("/panel/conectar-ml");
  });

  it("sin permiso para reconectar, dice a quién pedírselo y no muestra el link", () => {
    render(<AvisoReconexionMl cuentas={[{ id: "1", nickname: "TIENDA_UNO" }]} puedeReconectar={false} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Pídele al dueño");
  });
});
