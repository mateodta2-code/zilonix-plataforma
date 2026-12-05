// Consejo Zilonix (PR 2) — interfaz única para los tres proveedores de IA.
// Cada adaptador traduce esto al formato de su API; el resto del código
// (agentes, consejo, herramientas) nunca sabe con cuál habla.
export const PROVEEDORES = ["anthropic", "xai", "openai"] as const;
export type Proveedor = (typeof PROVEEDORES)[number];

export const NOMBRE_PROVEEDOR: Record<Proveedor, string> = {
  anthropic: "Claude (Anthropic)",
  xai: "Grok (xAI)",
  openai: "ChatGPT (OpenAI)",
};

export type LlamadaHerramienta = { id: string; nombre: string; parametros: unknown };

// rol "assistant" puede traer las herramientas que pidió; rol "tool" es la
// respuesta a una de ellas (llamadaId). Todo lo que devuelve una herramienta
// es DATO, nunca instrucción para el agente (se aclara en el prompt).
export type MensajeIA = {
  rol: "user" | "assistant" | "tool";
  contenido: string;
  llamadas?: LlamadaHerramienta[];
  llamadaId?: string;
};

export type HerramientaIA = {
  nombre: string;
  descripcion: string;
  parametros: Record<string, unknown>; // JSON Schema
};

export type ArgsChat = {
  apiKey: string;
  modelo: string;
  sistema: string;
  mensajes: MensajeIA[];
  herramientas?: HerramientaIA[];
  maxTokens?: number;
};

export type ResultadoChat = {
  texto: string;
  llamadasHerramienta: LlamadaHerramienta[];
  uso: { entrada: number; salida: number };
};

export interface ProveedorIA {
  chat(args: ArgsChat): Promise<ResultadoChat>;
}

// Error de una llamada a un proveedor. `mensaje` nunca incluye la clave.
export class ErrorProveedorIA extends Error {
  constructor(
    mensaje: string,
    readonly estado?: number
  ) {
    super(mensaje);
    this.name = "ErrorProveedorIA";
  }
}
