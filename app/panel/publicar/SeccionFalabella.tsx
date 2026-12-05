"use client";

import { useEffect, useMemo, useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { Campo } from "@/components/marco/Campo";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { atributosFalabellaAction, categoriasFalabellaAction, recomendarCategoriaFalabellaAction } from "./falabella-actions";
import { nivelProductoDe, type AtributoCategoria } from "@/lib/falabella/catalogo";
import { preseleccionarCategorias } from "@/lib/falabella/categorias-sugeridas";
import { ATRIBUTOS_OPCIONALES_RECHAZADOS, construirEan } from "@/lib/falabella/publicar-reglas";
import type { EstadoInicialFormulario } from "./formulario-logica";
import styles from "./publicar.module.css";

// Campos que ya salen de «Datos generales» o de las reglas fijas: no se piden
// de nuevo aunque la categoría los marque como obligatorios.
const YA_CUBIERTOS = new Set([
  "Name", "Description", "Brand", "SellerSku", "Price", "SpecialPrice", "Stock", "ProductId", "PrimaryCategory", "ConditionType",
  "PackageHeight", "PackageWidth", "PackageLength", "PackageWeight", "TaxPercentage", "Status", "Variation_Name",
]);

// «Características de la categoría» de Falabella (el equivalente al bloque de
// Mercado Libre). Título, descripción y portada van en «Título, descripción y
// portada por cuenta»; precio, stock, SKU y fotos, en «Datos generales».
export function SeccionFalabella({ cuentaId, sku, titulo, precioGeneral, inicial }: { cuentaId: string; sku: string; titulo: string; precioGeneral: string; inicial?: EstadoInicialFormulario["falabella"] }) {
  const [precioNormal, setPrecioNormal] = useState(inicial?.precioNormal ? String(inicial.precioNormal) : "");
  // La oferta se sugiere con el «Precio» general mientras la persona no la toque.
  const [ofertaTexto, setOfertaTexto] = useState<string | null>(inicial ? (inicial.precioOferta ? String(inicial.precioOferta) : "") : null);
  const [desde, setDesde] = useState(inicial?.ofertaDesde ?? "");
  const [hasta, setHasta] = useState(inicial?.ofertaHasta ?? "");
  const oferta = ofertaTexto ?? precioGeneral;
  const nNormal = Number(precioNormal);
  const nOferta = Number(oferta);
  const hayOferta = oferta.trim() !== "" && nOferta > 0;
  const avisoPromo =
    hayOferta && nNormal > 0
      ? nOferta >= nNormal
        ? "La oferta debe ser menor que el precio normal."
        : `Oferta ${Math.round((1 - nOferta / nNormal) * 1000) / 10}% / $${Math.round(nNormal - nOferta).toLocaleString("es-CO")} por debajo del precio normal`
      : null;
  const [categoria, setCategoria] = useState<{ id: number; ruta: string } | null>(inicial?.categoriaId ? { id: inicial.categoriaId, ruta: "" } : null);
  const [lista, setLista] = useState<{ id: number; ruta: string }[] | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [atributos, setAtributos] = useState<AtributoCategoria[] | null>(null);
  const [cargandoAtributos, setCargandoAtributos] = useState(false);
  const [valores, setValores] = useState<Record<string, string>>(inicial?.atributos ?? {});

  // Como en Mercado Libre: la lista de categorías se trae sola al abrir la
  // sección, sin botón; se filtra al escribir.
  useEffect(() => {
    let vigente = true;
    setCargando(true);
    categoriasFalabellaAction(cuentaId).then((r) => {
      if (!vigente) return;
      setCargando(false);
      if (r.ok) {
        setLista(r.datos);
        if (r.datos.length === 0) setError("Falabella no devolvió categorías. Avísale a soporte para revisar la respuesta.");
      } else setError(r.error);
    });
    return () => {
      vigente = false;
    };
  }, [cuentaId]);

  // Al cargar desde el historial: se traen las opciones de la categoría ya elegida
  // y, cuando llega la lista, se completa su nombre.
  useEffect(() => {
    if (!inicial?.categoriaId) return;
    setCargandoAtributos(true);
    atributosFalabellaAction(cuentaId, inicial.categoriaId).then((r) => {
      setCargandoAtributos(false);
      if (r.ok) setAtributos(r.datos);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar
  }, []);
  useEffect(() => {
    if (!lista || !categoria || categoria.ruta) return;
    const c = lista.find((x) => x.id === categoria.id);
    if (c) setCategoria(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llega la lista
  }, [lista]);

  const coincidencias = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!lista || q.length < 2) return [];
    return lista.filter((c) => c.ruta.toLowerCase().includes(q)).slice(0, 30);
  }, [lista, busqueda]);

  // Sugerencias según el título (palabras del título que aparecen en la ruta
  // de la categoría). Evita elegir a ciegas una categoría que pide campos raros.
  const sugeridas = useMemo(() => (lista ? preseleccionarCategorias(lista, titulo) : []), [lista, titulo]);
  const [recomendadas, setRecomendadas] = useState<{ id: number; ruta: string }[] | null>(null);
  const [conIA, setConIA] = useState(false);
  const [recomendando, setRecomendando] = useState(false);

  async function recomendar() {
    setRecomendando(true);
    setError(null);
    const r = await recomendarCategoriaFalabellaAction(cuentaId, titulo);
    setRecomendando(false);
    if (r.ok) {
      setRecomendadas(r.datos.categorias);
      setConIA(r.datos.conIA);
      if (r.datos.categorias.length === 0) setError("No encontré una categoría parecida al título. Búscala escribiendo una palabra.");
    } else setError(r.error);
  }

  async function elegir(c: { id: number; ruta: string }) {
    setCategoria(c);
    setBusqueda("");
    setAtributos(null);
    setValores({});
    setCargandoAtributos(true);
    setError(null);
    const r = await atributosFalabellaAction(cuentaId, c.id);
    setCargandoAtributos(false);
    if (r.ok) {
      setAtributos(r.datos);
      // País de origen: siempre China (regla de Mateo). Si es lista, se elige la opción que diga China.
      const origen: Record<string, string> = {};
      for (const a of r.datos) {
        if (!/pais.*origen|origen|origin/i.test(`${a.nombre} ${a.etiqueta}`) || /ciudad|city/i.test(a.nombre)) continue;
        const opcion = a.opciones.find((o) => /china/i.test(o));
        if (a.opciones.length === 0) origen[a.nombre] = "China";
        else if (opcion) origen[a.nombre] = opcion;
      }
      setValores(origen);
    } else setError(r.error);
  }

  const modeloAtributo = atributos?.find((a) => a.nombre === "Modelo");
  // Obligatorios de ESTA categoría (los que Falabella pide y no cubrimos ya).
  const rechazados = (a: { nombre: string; obligatorio: boolean }) => ATRIBUTOS_OPCIONALES_RECHAZADOS.includes(a.nombre) && !a.obligatorio;
  const obligatorios = (atributos ?? []).filter((a) => a.obligatorio && a.nombre !== "Modelo" && a.nombre !== "Variation" && !YA_CUBIERTOS.has(a.nombre));
  // Opcionales de la categoría: cada uno llenado suma puntos de calidad.
  // Con 71 o más Falabella aprueba sola; con menos, queda en revisión manual.
  const opcionales = (atributos ?? []).filter((a) => !a.obligatorio && !rechazados(a) && a.nombre !== "Modelo" && a.nombre !== "Variation" && !a.esVariacion && !YA_CUBIERTOS.has(a.nombre));
  const ean = construirEan(sku);

  function campo(a: { nombre: string; etiqueta: string; opciones: string[]; obligatorio: boolean }) {
    const v = valores[a.nombre] ?? "";
    const poner = (x: string) => setValores((actual) => ({ ...actual, [a.nombre]: x }));
    return (
      <Campo key={a.nombre} etiqueta={`${a.etiqueta || a.nombre}${a.obligatorio ? " *" : ""}`}>
        {a.opciones.length > 0 ? (
          <select className="zx-control" required={a.obligatorio} value={v} onChange={(e) => poner(e.target.value)}>
            <option value="">Elegir…</option>
            {a.opciones.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        ) : (
          <input className="zx-control" required={a.obligatorio} placeholder={a.nombre === "Variation" ? "Único" : undefined} value={v} onChange={(e) => poner(e.target.value)} />
        )}
      </Campo>
    );
  }

  return (
    <Tarjeta className={styles.seccion}>
      <p className="zx-etiqueta">Características de la categoría — Falabella</p>
      <p style={{ fontSize: 13, color: "var(--texto-suave)", marginTop: 8 }}>
        Marca GENERICO, IVA 19%, 1 kg y 25×15×25 cm por defecto. El precio normal y la promo (precio de oferta y fechas) los escribes tú a mano; nada
        se calcula solo. Se guarda un borrador que tú apruebas en el historial antes de crearlo.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        <div style={{ flex: "1 1 160px" }}>
          <Campo etiqueta="Precio normal (Falabella) *">
            <input name="falabella_precio_normal" type="number" min="1" step="1" required className="zx-control" value={precioNormal} onChange={(e) => setPrecioNormal(e.target.value)} />
          </Campo>
        </div>
        <div style={{ flex: "1 1 160px" }}>
          <Campo etiqueta="Precio de oferta (Falabella, opcional)">
            <input name="falabella_precio_oferta" type="number" min="1" step="1" className="zx-control" value={oferta} onChange={(e) => setOfertaTexto(e.target.value)} />
          </Campo>
        </div>
        <div style={{ flex: "1 1 140px" }}>
          <Campo etiqueta={`Oferta desde${hayOferta ? " *" : ""}`}>
            <input name="falabella_oferta_desde" type="date" required={hayOferta} className="zx-control" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </Campo>
        </div>
        <div style={{ flex: "1 1 140px" }}>
          <Campo etiqueta={`Oferta hasta${hayOferta ? " *" : ""}`}>
            <input name="falabella_oferta_hasta" type="date" required={hayOferta} min={desde || undefined} className="zx-control" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </Campo>
        </div>
      </div>
      {avisoPromo && <p style={{ fontSize: 13, marginTop: 8, color: nOferta >= nNormal ? "var(--kpi-peligro-texto)" : "var(--texto-suave)" }}>{avisoPromo}</p>}
      <p style={{ fontSize: 13, marginTop: 8 }}>
        Código de barras (EAN, interno de Falabella):{" "}
        {ean ? <strong>{ean}</strong> : <span style={{ color: "var(--kpi-peligro-texto)" }}>el SKU debe terminar en 4 dígitos para armarlo (NIT + últimos 4 del SKU).</span>}
      </p>

      <input type="hidden" name="falabella_categoria" value={categoria?.id ?? ""} />
      <input type="hidden" name="falabella_atributos" value={JSON.stringify(valores)} />
      <input type="hidden" name="falabella_sistema" value={JSON.stringify(nivelProductoDe(atributos ?? []))} />
      <input type="hidden" name="falabella_forzados" value={JSON.stringify((atributos ?? []).filter((a) => a.obligatorio && ATRIBUTOS_OPCIONALES_RECHAZADOS.includes(a.nombre)).map((a) => a.nombre))} />

      <p className="zx-etiqueta" style={{ marginTop: 16 }}>
        Categoría de Falabella
      </p>
      {categoria ? (
        <p style={{ fontSize: 13, marginTop: 8 }}>
          <strong>{categoria.ruta || `Categoría ${categoria.id}`}</strong> <span style={{ color: "var(--texto-suave)" }}>({categoria.id})</span>{" "}
          <button type="button" className="zx-enlace" onClick={() => { setCategoria(null); setAtributos(null); setValores({}); }}>
            cambiar
          </button>
        </p>
      ) : (
        <div style={{ marginTop: 8 }}>
          <input
            className="zx-control"
            placeholder={cargando ? "Cargando categorías de Falabella…" : "Escribe al menos 2 letras (ej. encendedor)"}
            value={busqueda}
            disabled={cargando}
            onChange={(e) => setBusqueda(e.target.value)}
          />
          <div style={{ marginTop: 8 }}>
            <Boton type="button" variante="secundario" chico onClick={recomendar} disabled={recomendando || cargando || !titulo.trim()}>
              {recomendando ? "Buscando…" : "Recomendar categoría según el título"}
            </Boton>
          </div>
          {recomendadas && recomendadas.length > 0 && (
            <p style={{ fontSize: 12, color: "var(--texto-suave)", marginTop: 8 }}>
              {conIA ? "Recomendadas por la IA (de la más a la menos adecuada):" : "Parecidas al título (sin IA conectada para Publicaciones):"}
            </p>
          )}
          {busqueda.trim().length < 2 && !recomendadas && sugeridas.length > 0 && (
            <p style={{ fontSize: 12, color: "var(--texto-suave)", marginTop: 8 }}>Sugeridas según el título:</p>
          )}
          {(busqueda.trim().length >= 2 ? coincidencias : recomendadas ?? sugeridas).map((c) => (
            <button key={c.id} type="button" className={styles.recuadroMarca} style={{ display: "block", width: "100%", textAlign: "left", fontSize: 13, marginTop: 6 }} onClick={() => void elegir(c)}>
              {c.ruta}
            </button>
          ))}
        </div>
      )}
      {error && <p style={{ fontSize: 13, color: "var(--kpi-peligro-texto)", marginTop: 8 }}>{error}</p>}

      {categoria && (
        <>
          <p className="zx-etiqueta" style={{ marginTop: 16 }}>
            Atributos obligatorios de la categoría
          </p>
          {cargandoAtributos && <p style={{ fontSize: 13, color: "var(--texto-suave)", marginTop: 8 }}>Cargando atributos…</p>}
          {atributos && (
            <>
              {/* Modelo (marca real) solo existe en algunas categorías: si la categoría no lo trae, Falabella lo rechaza. Si es lista, solo acepta esas opciones. */}
              {modeloAtributo && campo({ nombre: "Modelo", etiqueta: "Modelo (marca real del producto)", opciones: modeloAtributo.opciones, obligatorio: true })}
              {campo({ nombre: "Variation", etiqueta: "Variación (déjala en «Único» si el producto no tiene variantes)", opciones: [], obligatorio: false })}
              {obligatorios.map((a) => campo(a))}
              {obligatorios.length === 0 && <p style={{ fontSize: 12, color: "var(--texto-suave)", marginTop: 8 }}>Esta categoría no pide más atributos obligatorios.</p>}
              {opcionales.length > 0 && (
                <>
                  <p className="zx-etiqueta" style={{ marginTop: 16 }}>
                    Recomendados — suben el puntaje de calidad
                  </p>
                  <p style={{ fontSize: 12, color: "var(--texto-suave)", marginTop: 4 }}>
                    Falabella aprueba sola un producto con 71 puntos o más; con menos queda en revisión manual (hasta 2 días hábiles) y no se vende. Llena los que
                    conozcas del producto (Material, Potencia, Amperaje, medidas…); deja vacíos los que no apliquen.
                  </p>
                  {opcionales.map((a) => campo(a))}
                </>
              )}
              <details style={{ marginTop: 12 }}>
                <summary style={{ fontSize: 12, color: "var(--texto-suave)", cursor: "pointer" }}>Ver todos los atributos que Falabella devuelve para esta categoría ({atributos.length})</summary>
                <ul style={{ fontSize: 12, margin: "6px 0", paddingLeft: 18 }}>
                  {atributos.map((a) => (
                    <li key={a.nombre}>
                      <strong>{a.nombre}</strong> ({a.etiqueta}) · {a.obligatorio ? "obligatorio" : "opcional"}
                      {a.esSistema ? " · sistema" : ""}
                      {a.opciones.length > 0 ? ` · ${a.opciones.length} opciones` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </>
      )}

      <p className="zx-etiqueta" style={{ marginTop: 16 }}>
        Medidas reales (solo si el producto no cabe en 25×15×25 cm y 1 kg)
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        {[
          ["falabella_largo", "Largo (cm)"],
          ["falabella_ancho", "Ancho (cm)"],
          ["falabella_alto", "Alto (cm)"],
          ["falabella_peso", "Peso (kg)"],
        ].map(([nombre, etiqueta]) => (
          <div key={nombre} style={{ flex: "1 1 100px" }}>
            <Campo etiqueta={etiqueta}>
              <input name={nombre} type="number" step="0.01" min="0" className="zx-control" defaultValue={inicial?.medidas?.[nombre.replace("falabella_", "") as "largo" | "ancho" | "alto" | "peso"] ?? ""} />
            </Campo>
          </div>
        ))}
      </div>
    </Tarjeta>
  );
}
