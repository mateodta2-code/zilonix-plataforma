// Sonido «caching» (28-nov) generado con Web Audio: un golpe de caja
// registradora y dos campanitas de moneda. Sin archivo de audio. Los
// navegadores solo dejan sonar después de que la persona tocó la página
// alguna vez: desbloquearSonido() se llama al tocar «Activar» o «Probar».

let contexto: AudioContext | null = null;

function obtenerContexto(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!contexto) contexto = new Ctor();
  return contexto;
}

export function desbloquearSonido(): void {
  const ctx = obtenerContexto();
  if (ctx && ctx.state === "suspended") void ctx.resume();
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
  const t = ctx.currentTime + 0.02;
  // «Ca-»: golpe grave y corto de la caja.
  tono(ctx, 220, t, 0.09, 0.35, "square");
  tono(ctx, 160, t + 0.01, 0.08, 0.25, "triangle");
  // «-ching»: dos campanitas de moneda.
  tono(ctx, 1975, t + 0.1, 0.55, 0.28, "sine");
  tono(ctx, 2637, t + 0.1, 0.45, 0.18, "sine");
  tono(ctx, 3951, t + 0.16, 0.35, 0.1, "sine");
}
