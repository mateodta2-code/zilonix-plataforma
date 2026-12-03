// @vitest-environment jsdom
//
// Rama fix-investigacion-busquedas-1h (Refs #227) — reproduce en jsdom
// el reporte real de Mateo en staging: busca "zapatos" (A), espera
// resultados, busca "relojes" (B) y los resultados de A "se pierden".
//
// FormularioAnalizar.tsx usa <form method="get"> SIN preventDefault
// -> navegación completa del navegador -> PanelInvestigacion se
// desmonta y se vuelve a montar de cero en la página nueva (nunca un
// cambio de prop `termino` sobre la MISMA instancia). Por eso cada
// búsqueda acá es un render()/unmount() nuevo — no un rerender — para
// no asumir algo que el código real nunca garantiza.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { PanelInvestigacion } from "./PanelInvestigacion";
import { marcarClicAnalizar } from "./analizarClic";

// El título de un producto puede aparecer dos veces (la celda de la
// tabla + el banner "Mejor opción para importar") — getByText revienta
// con "multiple elements"; esto solo confirma que aparece al menos una.
function aparece(texto: string | RegExp): boolean {
  return screen.queryAllByText(texto).length > 0;
}

// ./actions.ts es una Server Action ("use server") que termina
// importando db/index.ts (exige DATABASE_URL_APP). Este test nunca
// dispara un escaneo real (ver dispatchListadoImportado abajo) —
// mockeado solo para poder importar PanelInvestigacion.tsx en vitest.
vi.mock("./actions", () => ({
  generarQueriesAnalizarAction: async (termino: string) => ({ queries: [termino], iaDisponible: true, sinIaConectada: false }),
  generarQueriesPlataformaAction: async (termino: string) => ({ queries: [termino], iaDisponible: true, sinIaConectada: false }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-zilonix-extension");
});

function productoWire(titulo: string) {
  return { titulo, precio: 10000, vendidos: 5, link: "https://example.com/" + encodeURIComponent(titulo) };
}

// Simula el mensaje real que manda extension/background.js cuando un
// escaneo autorizado por "Analizar" (payload.origen === "escaneo-analizar")
// termina — el único camino por el que PanelInvestigacion agrega un
// bloque nuevo sin pedir confirmación.
// window.postMessage real encola una macrotarea en jsdom (no corre
// síncrono dentro de act()) — se dispara el MessageEvent directo,
// igual al que terminaría recibiendo el listener de PanelInvestigacion
// (mismo chequeo: origin propio + source === window).
function dispatchListadoImportado(plataforma: string, productos: unknown[]) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { fuente: "zilonix-extension", tipo: "listado-importado", payload: { plataforma, productos, origen: "escaneo-analizar" } },
        origin: window.location.origin,
        source: window,
      })
    );
  });
}

describe("PanelInvestigacion — una búsqueda no debe desaparecer al buscar otra (Refs #227)", () => {
  it("buscar A, luego B (navegación completa) y volver a A: A sigue accesible sin volver a escanear", async () => {
    // --- Búsqueda A: primera carga de página con ?termino=zapatos ---
    const { unmount: unmountA } = render(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    await waitFor(() => expect(screen.getByText(/todavía no hay ningún bloque/i)).toBeTruthy());
    dispatchListadoImportado("Mercado Libre Colombia", [productoWire("Zapato A")]);
    await waitFor(() => expect(aparece("Zapato A")).toBe(true));
    unmountA(); // <- simula la navegación completa del <form method="get">

    // --- Búsqueda B: segunda carga de página con ?termino=relojes ---
    const { unmount: unmountB } = render(<PanelInvestigacion termino="relojes" tab="demanda" />);
    // Requisito de la tarea: "visibles o accesibles" — tiene que haber
    // ALGO en esta misma pantalla que permita llegar a "zapatos" sin
    // adivinar una URL. Si esto no aparece, A quedó enterrada.
    await waitFor(() => expect(aparece(/zapatos/i)).toBe(true));
    dispatchListadoImportado("Mercado Libre Colombia", [productoWire("Reloj B")]);
    await waitFor(() => expect(aparece("Reloj B")).toBe(true));
    unmountB();

    // --- Volver a A (nueva carga de página, SIN disparar ningún escaneo) ---
    render(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    await waitFor(() => expect(aparece("Zapato A")).toBe(true));
  });

  it("si el escaneo de A sigue en curso al pasar a B (navegación de cliente, sin desmontar), el resultado tardío de A se guarda en SU sesión, nunca mezclado con B", async () => {
    document.documentElement.setAttribute("data-zilonix-extension", "true");
    marcarClicAnalizar("CO", "ml"); // mismo marcado que hace FormularioAnalizar.onSubmit antes de navegar

    const { rerender } = render(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    // El "clic reciente" dispara escanearMercadoLibre("zapatos") solo —
    // esperamos a que el escaneo quede marcado en curso antes de "irnos" a B.
    await waitFor(() => expect(aparece(/Escaneando Mercado Libre/i)).toBe(true));

    // Búsqueda B: mismo componente, prop `termino` nueva (lo que hace
    // ahora FormularioAnalizar con router.push, nunca un remount) — el
    // escaneo de A sigue viajando, nadie lo cancela.
    rerender(<PanelInvestigacion termino="relojes" tab="demanda" />);

    // Llega tarde el resultado de A, DESPUÉS de que la pantalla ya
    // muestra B — nunca debe aparecer mezclado en lo que se ve ahora.
    dispatchListadoImportado("Mercado Libre Colombia", [productoWire("Zapato Tardio")]);
    await waitFor(() => expect(aparece(/relojes/i)).toBe(true));
    expect(aparece("Zapato Tardio")).toBe(false);

    // Pero no se perdió: sigue accesible en su propia búsqueda, sin
    // volver a escanear (no se dispara ningún mensaje nuevo acá).
    rerender(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    await waitFor(() => expect(aparece("Zapato Tardio")).toBe(true));
  });
});

describe("PanelInvestigacion — aviso cuando la extensión no responde", () => {
  const TEXTO_AVISO = /La extensión no respondió\. Recarga la pestaña de Mercado Libre/i;

  async function avanzar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("sin extensión al darle Analizar: muestra el aviso y deja la marca del clic guardada", async () => {
    vi.useFakeTimers();
    marcarClicAnalizar("CO", "ml");
    render(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    await avanzar(3500);
    expect(aparece(TEXTO_AVISO)).toBe(true);
    expect(sessionStorage.getItem("zilonix:analizar-clic")).not.toBeNull();
  });

  it("si el resultado llega a tiempo no hay aviso", async () => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-zilonix-extension", "true");
    marcarClicAnalizar("CO", "ml");
    render(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    await avanzar(2000);
    dispatchListadoImportado("Mercado Libre Colombia", [productoWire("Zapato A")]);
    await avanzar(20_000);
    expect(aparece("Zapato A")).toBe(true);
    expect(aparece(TEXTO_AVISO)).toBe(false);
  });

  it("sin mensajes de la extensión tras unos segundos muestra el aviso, y se limpia al llegar el listado", async () => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-zilonix-extension", "true");
    marcarClicAnalizar("CO", "ml");
    render(<PanelInvestigacion termino="zapatos" tab="demanda" />);
    await avanzar(9000);
    expect(aparece(TEXTO_AVISO)).toBe(true);
    dispatchListadoImportado("Mercado Libre Colombia", [productoWire("Zapato A")]);
    await avanzar(10);
    expect(aparece(TEXTO_AVISO)).toBe(false);
  });
});

// Issue #884 — el aviso «tardó demasiado» salía SIEMPRE tras un escaneo
// exitoso porque el temporizador de límite nunca se cancelaba.
describe("PanelInvestigacion — temporizadores de escaneo (Refs #884)", () => {
  const TARDO = /tardó demasiado/i;

  function mensaje(tipo: string, payload: unknown) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { fuente: "zilonix-extension", tipo, payload }, origin: window.location.origin, source: window })
      );
    });
  }

  async function iniciar(plataforma: "ml" | "temu") {
    document.documentElement.setAttribute("data-zilonix-extension", "1");
    marcarClicAnalizar("CO", plataforma);
    render(<PanelInvestigacion termino="relojes casio" tab="demanda" />);
    // Deja correr la promesa del Server Action mockeado.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
  }

  it("ML: si el resultado llega, pasado el límite NO aparece «tardó demasiado»", async () => {
    vi.useFakeTimers();
    await iniciar("ml");
    mensaje("listado-importado", { plataforma: "Mercado Libre Colombia", productos: [productoWire("Casio A")], origen: "escaneo-analizar" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(screen.queryByText(TARDO)).toBeNull();
  });

  it("ML: sin resultado, al vencer el límite SÍ aparece (y solo ese aviso)", async () => {
    vi.useFakeTimers();
    await iniciar("ml");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(screen.queryAllByText(TARDO).length).toBe(1);
    expect(screen.queryByText(/no respondió/i)).toBeNull();
  });

  it("ML: con 0 productos avisa «no trajo publicaciones», nunca «tardó demasiado»", async () => {
    vi.useFakeTimers();
    await iniciar("ml");
    mensaje("listado-importado", { plataforma: "Mercado Libre Colombia", productos: [], origen: "escaneo-analizar" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(screen.queryByText(TARDO)).toBeNull();
    expect(screen.queryAllByText(/no trajo publicaciones/i).length).toBe(1);
  });
});

describe("PanelInvestigacion — plataforma no-ML y captcha (Refs #884)", () => {
  function mensaje(tipo: string, payload: unknown) {
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { fuente: "zilonix-extension", tipo, payload }, origin: window.location.origin, source: window }));
    });
  }
  async function iniciarTemu() {
    document.documentElement.setAttribute("data-zilonix-extension", "1");
    marcarClicAnalizar("CO", "temu");
    render(<PanelInvestigacion termino="relojes casio" tab="demanda" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
  }

  it("plataforma: resultado llega -> nunca «tardó demasiado»", async () => {
    vi.useFakeTimers();
    await iniciarTemu();
    mensaje("escaneo-plataforma-importado", { plataforma: "temu", productos: [productoWire("Temu A")] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(screen.queryByText(/tardó demasiado/i)).toBeNull();
  });

  it("plataforma: sin resultado, vence el límite y SÍ avisa", async () => {
    vi.useFakeTimers();
    await iniciarTemu();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(screen.queryAllByText(/tardó demasiado/i).length).toBe(1);
  });

  it("captcha: se extiende el límite, no aparece «tardó demasiado» ni «no respondió»", async () => {
    vi.useFakeTimers();
    await iniciarTemu();
    mensaje("escaneo-plataforma-captcha", { plataforma: "temu" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200_000);
    });
    expect(screen.queryByText(/tardó demasiado/i)).toBeNull();
    expect(screen.queryByText(/no respondió/i)).toBeNull();
  });
});
