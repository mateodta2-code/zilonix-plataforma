import { crearProveedorOpenAICompatible } from "./openaiCompatible";

// xAI (Grok): API compatible con OpenAI. Dirección base según la documentación
// de xAI (https://api.x.ai/v1); se puede cambiar con XAI_BASE_URL si xAI la
// modifica, sin tocar el código.
export const xai = crearProveedorOpenAICompatible(() => (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(/\/$/, ""), "max_tokens");
