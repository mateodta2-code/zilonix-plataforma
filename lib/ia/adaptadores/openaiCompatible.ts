import { postJson } from "./http";
import type { ArgsChat, LlamadaHerramienta, ProveedorIA, ResultadoChat } from "./tipos";

// OpenAI y xAI (Grok) hablan el mismo formato de "chat completions": solo
// cambian la dirección base y el nombre del campo de tope de tokens.
export function aMensajesOpenAI(sistema: string, mensajes: ArgsChat["mensajes"]): Record<string, unknown>[] {
  const salida: Record<string, unknown>[] = [{ role: "system", content: sistema }];
  for (const m of mensajes) {
    if (m.rol === "tool") {
      salida.push({ role: "tool", tool_call_id: m.llamadaId, content: m.contenido });
    } else if (m.rol === "assistant" && m.llamadas?.length) {
      salida.push({
        role: "assistant",
        content: m.contenido || null,
        tool_calls: m.llamadas.map((l) => ({ id: l.id, type: "function", function: { name: l.nombre, arguments: JSON.stringify(l.parametros ?? {}) } })),
      });
    } else {
      salida.push({ role: m.rol, content: m.contenido });
    }
  }
  return salida;
}

export function crearProveedorOpenAICompatible(urlBase: () => string, campoTope: "max_tokens" | "max_completion_tokens"): ProveedorIA {
  return {
    async chat({ apiKey, modelo, sistema, mensajes, herramientas, maxTokens }): Promise<ResultadoChat> {
      const data = await postJson<{
        choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      }>(
        `${urlBase()}/chat/completions`,
        { authorization: `Bearer ${apiKey}` },
        {
          model: modelo,
          [campoTope]: maxTokens ?? 2048,
          messages: aMensajesOpenAI(sistema, mensajes),
          ...(herramientas?.length
            ? { tools: herramientas.map((h) => ({ type: "function", function: { name: h.nombre, description: h.descripcion, parameters: h.parametros } })) }
            : {}),
        }
      );
      const mensaje = data.choices?.[0]?.message;
      const llamadas: LlamadaHerramienta[] = (mensaje?.tool_calls ?? []).map((c) => {
        let parametros: unknown = {};
        try {
          parametros = JSON.parse(c.function.arguments || "{}");
        } catch {
          // Argumentos mal formados: la herramienta los rechaza al validar.
        }
        return { id: c.id, nombre: c.function.name, parametros };
      });
      return {
        texto: (mensaje?.content ?? "").trim(),
        llamadasHerramienta: llamadas,
        uso: { entrada: data.usage?.prompt_tokens ?? 0, salida: data.usage?.completion_tokens ?? 0 },
      };
    },
  };
}
