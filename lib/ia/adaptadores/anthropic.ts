import { postJson } from "./http";
import type { ArgsChat, LlamadaHerramienta, ProveedorIA, ResultadoChat } from "./tipos";

// Claude: mismo fetch directo que lib/anthropic.ts (sin SDK). Un mensaje
// "tool" se vuelve un bloque tool_result dentro de un mensaje "user", y los
// resultados seguidos se agrupan en uno solo (lo exige la API).
type Bloque = Record<string, unknown>;
type MensajeApi = { role: "user" | "assistant"; content: string | Bloque[] };

export function aMensajesAnthropic(mensajes: ArgsChat["mensajes"]): MensajeApi[] {
  const salida: MensajeApi[] = [];
  for (const m of mensajes) {
    if (m.rol === "tool") {
      const bloque = { type: "tool_result", tool_use_id: m.llamadaId, content: m.contenido };
      const ultimo = salida[salida.length - 1];
      if (ultimo && ultimo.role === "user" && Array.isArray(ultimo.content) && ultimo.content.every((b) => b.type === "tool_result")) {
        ultimo.content.push(bloque);
      } else {
        salida.push({ role: "user", content: [bloque] });
      }
    } else if (m.rol === "assistant" && m.llamadas?.length) {
      const bloques: Bloque[] = [];
      if (m.contenido) bloques.push({ type: "text", text: m.contenido });
      for (const l of m.llamadas) bloques.push({ type: "tool_use", id: l.id, name: l.nombre, input: l.parametros ?? {} });
      salida.push({ role: "assistant", content: bloques });
    } else {
      salida.push({ role: m.rol, content: m.contenido });
    }
  }
  return salida;
}

export const anthropic: ProveedorIA = {
  async chat({ apiKey, modelo, sistema, mensajes, herramientas, maxTokens }): Promise<ResultadoChat> {
    const data = await postJson<{
      content?: { type: string; text?: string; id?: string; name?: string; input?: unknown }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    }>(
      "https://api.anthropic.com/v1/messages",
      { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      {
        model: modelo,
        max_tokens: maxTokens ?? 2048,
        // Mismo bug real de lib/anthropic.ts: sin esto el modelo puede gastar
        // todo el presupuesto "pensando" y no dejar texto visible.
        thinking: { type: "disabled" },
        system: sistema,
        messages: aMensajesAnthropic(mensajes),
        ...(herramientas?.length
          ? { tools: herramientas.map((h) => ({ name: h.nombre, description: h.descripcion, input_schema: h.parametros })) }
          : {}),
      }
    );
    const bloques = data.content ?? [];
    const llamadas: LlamadaHerramienta[] = bloques
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: String(b.id), nombre: String(b.name), parametros: b.input ?? {} }));
    return {
      texto: bloques
        .filter((b) => b.type === "text")
        .map((b) => b.text ?? "")
        .join("\n")
        .trim(),
      llamadasHerramienta: llamadas,
      uso: { entrada: data.usage?.input_tokens ?? 0, salida: data.usage?.output_tokens ?? 0 },
    };
  },
};
