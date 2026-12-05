import { crearProveedorOpenAICompatible } from "./openaiCompatible";

export const openai = crearProveedorOpenAICompatible(() => "https://api.openai.com/v1", "max_completion_tokens");
