// Promociones · «Dejar de participar» (4-dic, caso real confirmado con la
// cuenta Frank ML BGT): en «Precio inteligente» (campañas con aporte de
// Mercado Libre) ML aceptaba la salida (HTTP 200) pero volvía a inscribir
// el producto solo, porque la cuenta tenía activada la participación
// automática. Apagándola en Mercado Libre, la salida quedó firme. Este
// texto se le muestra al vendedor cuando Zilonix detecta ese caso.
// Archivo puro (sin servidor): lo usan la ruta, la salida masiva y la UI.

export const TITULO_REINSCRITA = "Mercado Libre volvió a inscribir el producto";

export const PASOS_REINSCRITA = [
  "En Mercado Libre, abre Promociones y toca el engranaje ⚙️ (a la derecha de «Promociones según tu rentabilidad»).",
  "Apaga la participación automática en las campañas con aporte de Mercado Libre.",
  "Vuelve a Zilonix y pulsa otra vez «Dejar de participar»: esta vez la salida queda firme.",
] as const;

export const EXPLICACION_REINSCRITA =
  "Mercado Libre aceptó la salida, pero volvió a inscribir el producto solo. Pasa cuando tu cuenta tiene activada la participación automática.";

// Una sola línea, para los lugares sin espacio para una lista.
export function avisoReinscritaEnLinea(): string {
  return `${EXPLICACION_REINSCRITA} Para quitarla: ${PASOS_REINSCRITA.map((p, i) => `${i + 1}) ${p}`).join(" ")}`;
}
