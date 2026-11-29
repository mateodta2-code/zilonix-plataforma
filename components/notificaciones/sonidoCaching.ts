// Sonido «caching» de venta nueva. Desde el 29-nov suena una grabación
// real de caja registradora (public/sonidos/caching.mp3, Pixabay, licencia
// libre de uso comercial sin atribución; el usuario pidió algo como el de
// Shopify, cuyo audio no se puede copiar). Si el archivo no carga o el
// navegador no lo decodifica, suena el «caching» sintetizado de respaldo.
// Los navegadores solo dejan sonar después de que la persona tocó la
// página: desbloquearSonido() va en el primer toque del panel y en
// «Activar» / «Probar».

const RUTA_AUDIO = "/sonidos/caching.mp3";

let contexto: AudioContext | null = null;
let grabacion: AudioBuffer | null = null;
let cargando: Promise<AudioBuffer | null> | null = null;

function obtenerContexto(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!contexto) contexto = new Ctor();
  return contexto;
}

// Se baja una sola vez y queda en memoria. Un fallo no se reintenta en
// cada venta: deja el respaldo sintetizado hasta recargar la página.
function cargarGrabacion(ctx: AudioContext): Promise<AudioBuffer | null> {
  if (!cargando) {
    cargando = fetch(RUTA_AUDIO)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      // Forma con callbacks: Safari viejo no devuelve promesa en
      // decodeAudioData. Los nuevos sí, y además la rechazan: se silencia
      // para no dejar un rechazo sin atender (el error ya llega por «mal»).
      .then(
        (datos) =>
          new Promise<AudioBuffer>((ok, mal) => {
            const promesa = ctx.decodeAudioData(datos, ok, mal) as Promise<AudioBuffer> | undefined;
            promesa?.catch(() => undefined);
          })
      )
      .then((buffer) => (grabacion = buffer))
      .catch(() => null);
  }
  return cargando;
}

export function desbloquearSonido(): void {
  const ctx = obtenerContexto();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  void cargarGrabacion(ctx);
}

function tocarGrabacion(ctx: AudioContext, buffer: AudioBuffer): void {
  const fuente = ctx.createBufferSource();
  fuente.buffer = buffer;
  fuente.connect(ctx.destination);
  fuente.start();
}

function tono(ctx: AudioContext, frecuencia: number, inicio: number, duracion: number, volumen: number, tipo: OscillatorType) {
  const osc = ctx.createOscillator();
  const ganancia = ctx.createGain();
  osc.type = tipo;
  osc.frequency.setValueAtTime(frecuencia, inicio);
  ganancia.gain.setValueAtTime(0.0001, inicio);
  ganancia.gain.exponentialRampToValueAtTime(volumen, inicio + 0.01);
  ganancia.gain.exponentialRampToValueAtTime(0.0001, inicio + duracion);
  osc.connect(ganancia).connect(ctx.destination);
  osc.start(inicio);
  osc.stop(inicio + duracion + 0.02);
}

export function tocarCaching(): void {
  const ctx = obtenerContexto();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  if (grabacion) {
    tocarGrabacion(ctx, grabacion);
    return;
  }
  void cargarGrabacion(ctx).then((buffer) => (buffer ? tocarGrabacion(ctx, buffer) : tocarSintetizado(ctx)));
}

function tocarSintetizado(ctx: AudioContext): void {
  const t = ctx.currentTime + 0.02;
  // «Ca-»: golpe grave y corto de la caja.
  tono(ctx, 220, t, 0.09, 0.35, "square");
  tono(ctx, 160, t + 0.01, 0.08, 0.25, "triangle");
  // «-ching»: dos campanitas de moneda.
  tono(ctx, 1975, t + 0.1, 0.55, 0.28, "sine");
  tono(ctx, 2637, t + 0.1, 0.45, 0.18, "sine");
  tono(ctx, 3951, t + 0.16, 0.35, 0.1, "sine");
}
