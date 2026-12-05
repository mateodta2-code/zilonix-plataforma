import { anthropic } from "./anthropic";
import { openai } from "./openai";
import type { Proveedor, ProveedorIA } from "./tipos";
import { xai } from "./xai";

export * from "./tipos";

const PROVEEDORES_IA: Record<Proveedor, ProveedorIA> = { anthropic, xai, openai };

export function obtenerProveedor(nombre: Proveedor): ProveedorIA {
  return PROVEEDORES_IA[nombre];
}

// Variable de Railway con la clave de la EMPRESA para cada proveedor (se usa
// cuando no hay una clave de empresa guardada en claves_ia).
export const VARIABLE_CLAVE_EMPRESA: Record<Proveedor, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  xai: "XAI_API_KEY",
  openai: "OPENAI_API_KEY",
};
