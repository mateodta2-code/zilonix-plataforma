import { describe, expect, it } from "vitest";
import { describirErrorInesperado } from "./errores";

describe("describirErrorInesperado", () => {
  it("un error de configuración de cifrado se muestra tal cual (es del servidor)", () => {
    const e = new Error("Falta la variable de entorno CLAVES_IA_CIFRADO_V1 para descifrar/cifrar tokens.");
    e.name = "ClaveCifradoError";
    expect(describirErrorInesperado(e)).toContain("CLAVES_IA_CIFRADO_V1");
  });

  it("de un error de Postgres envuelto por drizzle muestra el código y la causa, nunca la consulta ni sus parámetros", () => {
    const causa = Object.assign(new Error('permission denied for table claves_ia'), { code: "42501" });
    const e = new Error('Failed query: insert into "claves_ia" (...) values ($1) params: {"datos":"abc"}', { cause: causa });
    const texto = describirErrorInesperado(e);
    expect(texto).toBe("42501: permission denied for table claves_ia");
    expect(texto).not.toMatch(/insert into|params|datos/);
  });

  it("sin causa, corta la consulta y los parámetros del mensaje", () => {
    const e = new Error('boom Failed query: insert into x params: {"secreto":"sk-ant-api03-abcdefghijklmnopqrstuvwxyz"}');
    const texto = describirErrorInesperado(e);
    expect(texto).not.toMatch(/params|sk-ant/);
    expect(texto.startsWith("Error")).toBe(true);
  });

  it("enmascara una clave que se haya colado en el mensaje", () => {
    expect(describirErrorInesperado(new Error("falló con sk-ant-api03-abcdefghijklmnopqrstuvwxyz"))).not.toContain("abcdefghijklmnop");
  });

  it("algo que no es un Error", () => {
    expect(describirErrorInesperado("texto")).toBe("Error desconocido.");
  });
});
