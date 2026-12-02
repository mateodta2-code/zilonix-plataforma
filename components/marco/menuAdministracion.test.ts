import { describe, expect, it } from "vitest";
import { PLANTILLAS, permisosDeDueno } from "@/lib/roles-plantillas";
import { itemsAdministracion } from "./menuAdministracion";

// Sharel, 13-nov — «Administración» de la barra lateral sale por
// permiso, no por el nombre del rol: el Gerente también lo ve.

const etiquetas = (permisos: { modulo: string; accion: string }[]) => itemsAdministracion(permisos).map((i) => i.etiqueta);

const TODAS = ["Personas", "Acceso de soporte", "Conectar marketplaces", "Conectar IA", "Avisos de Mercado Libre", "Configuración"];

describe("itemsAdministracion", () => {
  it("el Dueño y el Gerente (plantilla nueva) ven las 6 opciones", () => {
    expect(etiquetas(permisosDeDueno())).toEqual(TODAS);
    expect(etiquetas(PLANTILLAS.Gerente)).toEqual(TODAS);
  });

  it("cada opción sale con el permiso que pide su página", () => {
    // Un Gerente de una empresa ya creada, con la plantilla de antes.
    const gerenteViejo = [
      { modulo: "personas", accion: "crear" },
      { modulo: "configuracion", accion: "consultar" },
      { modulo: "configuracion", accion: "modificar" },
    ];
    expect(etiquetas(gerenteViejo)).toEqual(["Personas", "Conectar marketplaces", "Conectar IA", "Avisos de Mercado Libre", "Configuración"]);
    expect(etiquetas([{ modulo: "configuracion", accion: "autorizar" }])).toEqual(["Personas", "Acceso de soporte"]);
  });

  it("sin ninguno de esos permisos no sale nada (el grupo no se pinta)", () => {
    expect(etiquetas(PLANTILLAS.Operador)).toEqual([]);
    expect(etiquetas(PLANTILLAS.Auxiliar)).toEqual([]);
  });
});

describe("itemsAdministracion — Personas", () => {
  it("un solo ítem «Personas» (/panel/personas) con cualquiera de sus tres permisos", () => {
    for (const p of [
      { modulo: "personas", accion: "consultar" },
      { modulo: "personas", accion: "crear" },
      { modulo: "configuracion", accion: "autorizar" },
    ]) {
      expect(itemsAdministracion([p]).find((i) => i.etiqueta === "Personas")).toMatchObject({ href: "/panel/personas", icono: "personas" });
    }
    const todas = etiquetas(permisosDeDueno());
    expect(todas).not.toContain("Invitar persona");
    expect(todas).not.toContain("Ajustar roles");
  });
});

describe("itemsAdministracion — Conectar IA", () => {
  it("sale justo después de «Conectar marketplaces», solo con configuracion/consultar", () => {
    const e = etiquetas([{ modulo: "configuracion", accion: "consultar" }]);
    expect(e).toEqual(["Conectar marketplaces", "Conectar IA", "Avisos de Mercado Libre", "Configuración"]);
    expect(itemsAdministracion([{ modulo: "configuracion", accion: "consultar" }]).find((i) => i.etiqueta === "Conectar IA")?.href).toBe("/panel/conectar-ia");
    expect(etiquetas([{ modulo: "configuracion", accion: "modificar" }])).not.toContain("Conectar IA");
  });
});

describe("itemsAdministracion — Configuración", () => {
  it("va al final de Administración (ya no está en el menú principal)", () => {
    const items = itemsAdministracion([{ modulo: "configuracion", accion: "consultar" }]);
    expect(items[items.length - 1]).toMatchObject({ etiqueta: "Configuración", href: "/panel/configuracion" });
  });
});
