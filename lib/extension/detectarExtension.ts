// Issue #881 — detecta, desde el navegador, si la extensión de Zilonix
// está conectada. El atributo `data-zilonix-extension` lo pone el content
// script (extension/marcador-zilonix.js) al cargar el documento; al navegar
// en el panel con Next.js (sin recargar) puede no estar todavía al montar
// el componente, así que antes de decir «sin extensión» se reintenta el
// atributo y un ping/pong por postMessage (mismo origin, fuente
// "zilonix-panel" / "zilonix-extension").
export const ESPERA_DETECCION_EXTENSION_MS = 3_000;
const INTERVALO_DETECCION_MS = 250;

export function extensionMarcada(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-zilonix-extension");
}

// Llama `alResultado` una sola vez (true en cuanto aparece, false al
// agotar la espera). Devuelve la función que cancela.
export function detectarExtension(alResultado: (conectada: boolean) => void, esperaMs: number = ESPERA_DETECCION_EXTENSION_MS): () => void {
  if (extensionMarcada()) {
    alResultado(true);
    return () => undefined;
  }
  let terminado = false;
  const inicio = Date.now();
  const terminar = (valor: boolean) => {
    if (terminado) return;
    terminado = true;
    clearInterval(id);
    window.removeEventListener("message", alMensaje);
    alResultado(valor);
  };
  function alMensaje(evento: MessageEvent) {
    if (evento.source !== window || evento.origin !== window.location.origin) return;
    const d = evento.data as { fuente?: string; tipo?: string } | null;
    if (d && d.fuente === "zilonix-extension" && d.tipo === "pong-extension") terminar(true);
  }
  window.addEventListener("message", alMensaje);
  const id = setInterval(() => {
    if (extensionMarcada()) return terminar(true);
    if (Date.now() - inicio >= esperaMs) return terminar(false);
    window.postMessage({ fuente: "zilonix-panel", tipo: "ping-extension" }, window.location.origin);
  }, INTERVALO_DETECCION_MS);
  window.postMessage({ fuente: "zilonix-panel", tipo: "ping-extension" }, window.location.origin);
  return () => {
    if (terminado) return;
    terminado = true;
    clearInterval(id);
    window.removeEventListener("message", alMensaje);
  };
}
