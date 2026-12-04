import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// En vivo · categoría de ML (4-dic): sin red ni base — se simulan el
// cliente de ML y el token de la cuenta.
const { categoriasItemsMl, leerCategoriaMl, obtenerAccessTokenVigente } = vi.hoisted(() => ({
  categoriasItemsMl: vi.fn(),
  leerCategoriaMl: vi.fn(),
  obtenerAccessTokenVigente: vi.fn(),
}));
vi.mock("@/lib/ml/cliente", () => ({ categoriasItemsMl, leerCategoriaMl, PATRON_ID_CATEGORIA: /^[A-Z]{3}\d+$/ }));
vi.mock("@/lib/ml/cuentas", () => ({ obtenerAccessTokenVigente }));

import { categoriasRaizDeItems, vaciarCacheCategoriasRaiz } from "./categoria-raiz";

const nodo = (id: string, name: string) => ({ id, name });

beforeEach(() => {
  vaciarCacheCategoriasRaiz();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  obtenerAccessTokenVigente.mockResolvedValue("token-prueba");
  categoriasItemsMl.mockImplementation(async (ids: string[]) => {
    const tabla: Record<string, string> = { MCO1: "MCO1001", MCO2: "MCO2002", MCO3: "MCO1001" };
    return new Map(ids.filter((i) => tabla[i]).map((i) => [i, tabla[i]]));
  });
  leerCategoriaMl.mockImplementation(async (id: string) => {
    if (id === "MCO1001") return { categoryId: id, categoryName: "Lámparas", pathFromRoot: [nodo("MCO1574", "Hogar, Muebles y Jardín"), nodo(id, "Lámparas")] };
    if (id === "MCO2002") return { categoryId: id, categoryName: "Collares", pathFromRoot: [nodo("MCO1071", "Animales y Mascotas"), nodo(id, "Collares")] };
    throw new Error("no existe");
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("categoriasRaizDeItems", () => {
  it("devuelve la categoría PRINCIPAL (primer nodo de path_from_root) de cada publicación", async () => {
    const r = await categoriasRaizDeItems("empresa-1", new Map([["cuenta-1", ["MCO1", "MCO2", "MCO3"]]]));
    expect(r.get("MCO1")).toBe("Hogar, Muebles y Jardín");
    expect(r.get("MCO2")).toBe("Animales y Mascotas");
    expect(r.get("MCO3")).toBe("Hogar, Muebles y Jardín");
    expect(obtenerAccessTokenVigente).toHaveBeenCalledWith("empresa-1", "cuenta-1");
    // Dos publicaciones con la misma categoría: se lee una sola vez.
    expect(leerCategoriaMl).toHaveBeenCalledTimes(2);
  });

  it("usa el caché en el siguiente refresco: no vuelve a llamar a ML", async () => {
    const porCuenta = new Map([["cuenta-1", ["MCO1", "MCO2"]]]);
    await categoriasRaizDeItems("empresa-1", porCuenta);
    categoriasItemsMl.mockClear();
    leerCategoriaMl.mockClear();
    const r = await categoriasRaizDeItems("empresa-1", porCuenta);
    expect(r.size).toBe(2);
    expect(categoriasItemsMl).not.toHaveBeenCalled();
    expect(leerCategoriaMl).not.toHaveBeenCalled();
  });

  it("una cuenta por reconectar no tumba nada: sus ventas quedan sin categoría y no se reintenta en cada refresco", async () => {
    obtenerAccessTokenVigente.mockImplementation(async (_e: string, cuenta: string) => {
      if (cuenta === "cuenta-rota") throw new Error("desconectada");
      return "token-prueba";
    });
    const porCuenta = new Map([
      ["cuenta-rota", ["MCO2"]],
      ["cuenta-1", ["MCO1"]],
    ]);
    const r = await categoriasRaizDeItems("empresa-1", porCuenta);
    expect(r.get("MCO1")).toBe("Hogar, Muebles y Jardín");
    expect(r.has("MCO2")).toBe(false);
    obtenerAccessTokenVigente.mockClear();
    await categoriasRaizDeItems("empresa-1", porCuenta);
    expect(obtenerAccessTokenVigente).not.toHaveBeenCalledWith("empresa-1", "cuenta-rota");
  });

  it("una publicación que ML no devuelve queda fuera del mapa", async () => {
    const r = await categoriasRaizDeItems("empresa-1", new Map([["cuenta-1", ["MCO9"]]]));
    expect(r.size).toBe(0);
  });
});
