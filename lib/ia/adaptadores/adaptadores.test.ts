import { afterEach, describe, expect, it, vi } from "vitest";
import { aMensajesAnthropic, anthropic } from "./anthropic";
import { postJson } from "./http";
import { aMensajesOpenAI } from "./openaiCompatible";
import { openai } from "./openai";
import { xai } from "./xai";
import { ErrorProveedorIA, type MensajeIA } from "./tipos";

const conHerramienta: MensajeIA[] = [
  { rol: "user", contenido: "¿Cómo está producción?" },
  { rol: "assistant", contenido: "Reviso.", llamadas: [{ id: "t1", nombre: "ver_estado_produccion", parametros: { a: 1 } }, { id: "t2", nombre: "ver_equipo", parametros: {} }] },
  { rol: "tool", contenido: "ok produccion", llamadaId: "t1" },
  { rol: "tool", contenido: "equipo", llamadaId: "t2" },
];

afterEach(() => vi.restoreAllMocks());

describe("traducción de mensajes por proveedor", () => {
  it("Anthropic: tool_use en el asistente y los resultados seguidos juntos en un solo mensaje user", () => {
    const m = aMensajesAnthropic(conHerramienta);
    expect(m).toHaveLength(3);
    expect(m[1].content).toEqual([
      { type: "text", text: "Reviso." },
      { type: "tool_use", id: "t1", name: "ver_estado_produccion", input: { a: 1 } },
      { type: "tool_use", id: "t2", name: "ver_equipo", input: {} },
    ]);
    expect(m[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "t1", content: "ok produccion" },
        { type: "tool_result", tool_use_id: "t2", content: "equipo" },
      ],
    });
  });

  it("OpenAI/xAI: sistema primero, tool_calls con argumentos en texto y un mensaje tool por resultado", () => {
    const m = aMensajesOpenAI("Eres un agente", conHerramienta);
    expect(m[0]).toEqual({ role: "system", content: "Eres un agente" });
    expect(m[2]).toMatchObject({ role: "assistant", content: "Reviso." });
    expect((m[2].tool_calls as { function: { arguments: string } }[])[0].function.arguments).toBe('{"a":1}');
    expect(m[3]).toEqual({ role: "tool", tool_call_id: "t1", content: "ok produccion" });
    expect(m[4]).toEqual({ role: "tool", tool_call_id: "t2", content: "equipo" });
  });
});

function respuesta(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), { status: estado });
}

describe("adaptadores (sin red, con fetch simulado)", () => {
  it("Anthropic: texto, herramienta pedida y tokens", async () => {
    const fetchSim = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      respuesta({ content: [{ type: "text", text: "Hola" }, { type: "tool_use", id: "x", name: "ver_equipo", input: { q: 1 } }], usage: { input_tokens: 10, output_tokens: 5 } })
    );
    const r = await anthropic.chat({
      apiKey: "k", modelo: "m", sistema: "s", mensajes: [{ rol: "user", contenido: "hi" }],
      herramientas: [{ nombre: "ver_equipo", descripcion: "d", parametros: { type: "object" } }],
    });
    expect(r).toEqual({ texto: "Hola", llamadasHerramienta: [{ id: "x", nombre: "ver_equipo", parametros: { q: 1 } }], uso: { entrada: 10, salida: 5 } });
    const [url, init] = fetchSim.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init as RequestInit).headers).toMatchObject({ "x-api-key": "k" });
  });

  it("OpenAI y xAI: cada uno a su dirección, con el campo de tope de tokens correcto", async () => {
    const fetchSim = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      respuesta({ choices: [{ message: { content: "Listo", tool_calls: [{ id: "c1", function: { name: "ver_github", arguments: '{"x":2}' } }] } }], usage: { prompt_tokens: 7, completion_tokens: 3 } })
    );
    const args = { apiKey: "k", modelo: "m", sistema: "s", mensajes: [{ rol: "user" as const, contenido: "hi" }] };
    const a = await openai.chat(args);
    const b = await xai.chat(args);
    expect(a.llamadasHerramienta).toEqual([{ id: "c1", nombre: "ver_github", parametros: { x: 2 } }]);
    expect(a.uso).toEqual({ entrada: 7, salida: 3 });
    expect(b.texto).toBe("Listo");
    expect(fetchSim.mock.calls[0][0]).toBe("https://api.openai.com/v1/chat/completions");
    expect(fetchSim.mock.calls[1][0]).toBe("https://api.x.ai/v1/chat/completions");
    expect(JSON.parse(String((fetchSim.mock.calls[0][1] as RequestInit).body))).toHaveProperty("max_completion_tokens");
    expect(JSON.parse(String((fetchSim.mock.calls[1][1] as RequestInit).body))).toHaveProperty("max_tokens");
  });

  it("argumentos de herramienta mal formados no rompen: llegan como objeto vacío", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(respuesta({ choices: [{ message: { content: "", tool_calls: [{ id: "c", function: { name: "n", arguments: "{roto" } }] } }] }));
    const r = await openai.chat({ apiKey: "k", modelo: "m", sistema: "s", mensajes: [{ rol: "user", contenido: "x" }] });
    expect(r.llamadasHerramienta[0].parametros).toEqual({});
  });
});

describe("postJson: reintentos", () => {
  const sinEspera = async () => undefined;

  it("reintenta ante 429 y 5xx, y devuelve la respuesta buena", async () => {
    const f = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(respuesta({}, 429))
      .mockResolvedValueOnce(respuesta({}, 503))
      .mockResolvedValueOnce(respuesta({ ok: true }));
    await expect(postJson("http://x", {}, {}, sinEspera)).resolves.toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("no reintenta un 401 (clave mala)", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(respuesta({ error: "no" }, 401));
    await expect(postJson("http://x", {}, {}, sinEspera)).rejects.toMatchObject({ estado: 401 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("si siempre falla con 500, se rinde tras los reintentos con un error del proveedor", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => respuesta({}, 500));
    await expect(postJson("http://x", {}, {}, sinEspera)).rejects.toBeInstanceOf(ErrorProveedorIA);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("Anthropic: el cuerpo de la petición", () => {
  it("no manda `thinking` (los modelos nuevos lo rechazan con 400) y deja margen de tokens", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: {} }), { status: 200 }));
    await anthropic.chat({ apiKey: "k", modelo: "m", sistema: "s", mensajes: [{ rol: "user", contenido: "hi" }] });
    const cuerpo = JSON.parse(String((f.mock.calls[0][1] as RequestInit).body));
    expect(cuerpo).not.toHaveProperty("thinking");
    expect(cuerpo.max_tokens).toBe(4096);
  });
});
