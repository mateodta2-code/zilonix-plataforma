"use client";

import { useRef, useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { motivoFotoUrlInvalida } from "@/lib/inventario/categorias-foto-producto";
import styles from "./CampoFotoProducto.module.css";

// Issue #280 — «Foto del producto»: (1) subir un archivo a Cloudinary
// con la ruta que YA existe (POST /api/ml/publicar/fotos, misma de
// Publicar: revisa permiso, Origin, tipo y magic bytes) o (2) pegar un
// link de un host que el CSP deja mostrar. La URL final viaja en un
// input oculto; el servidor la vuelve a validar (validarFotoUrl), lo de
// acá es solo para avisar antes. Sin Cloudinary (503) el formulario
// sigue: se puede pegar un link.
const MENSAJE_SIN_CLOUDINARY = "La subida de fotos no está activa en este ambiente todavía; pega un link de Mercado Libre o Cloudinary.";

export function CampoFotoProducto({ valorInicial, name = "fotoUrl" }: { valorInicial?: string | null; name?: string }) {
  const [url, setUrl] = useState(valorInicial ?? "");
  const [link, setLink] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rota, setRota] = useState(false);
  const archivoRef = useRef<HTMLInputElement>(null);

  async function subir(archivo: File) {
    setError(null);
    setSubiendo(true);
    try {
      const form = new FormData();
      form.append("archivo", archivo);
      const resp = await fetch("/api/ml/publicar/fotos", { method: "POST", body: form });
      const data = (await resp.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (resp.status === 503) {
        setError(MENSAJE_SIN_CLOUDINARY);
        return;
      }
      if (!resp.ok || !data?.url) {
        setError(data?.error ?? "No se pudo subir la foto.");
        return;
      }
      setUrl(data.url);
      setLink("");
      setRota(false);
    } catch {
      setError("No se pudo subir la foto: revisa tu conexión e intenta de nuevo.");
    } finally {
      setSubiendo(false);
      if (archivoRef.current) archivoRef.current.value = "";
    }
  }

  function usarLink() {
    const texto = link.trim();
    if (!texto) return;
    const motivo = motivoFotoUrlInvalida(texto);
    if (motivo) {
      setError(motivo);
      return;
    }
    setError(null);
    setUrl(texto);
    setLink("");
    setRota(false);
  }

  function quitar() {
    setUrl("");
    setLink("");
    setError(null);
    setRota(false);
  }

  return (
    <div className={styles.campo}>
      <span className={styles.etiqueta}>Foto del producto</span>
      <input type="hidden" name={name} value={url} />
      <div className={styles.fila}>
        <div className={styles.vista} aria-live="polite">
          {url && !rota ? (
            // <img> normal (no next/image): la foto viene de Cloudinary o
            // mlstatic, hosts que el CSP img-src ya permite.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt="Foto del producto" className={styles.imagen} onError={() => setRota(true)} />
          ) : (
            <span className={styles.vacia}>{rota ? "No se pudo cargar" : "Sin foto"}</span>
          )}
        </div>
        <div className={styles.controles}>
          <div className={styles.acciones}>
            <input
              ref={archivoRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className={styles.oculto}
              onChange={(e) => {
                const archivo = e.currentTarget.files?.[0];
                if (archivo) void subir(archivo);
              }}
            />
            <Boton type="button" variante="secundario" chico disabled={subiendo} onClick={() => archivoRef.current?.click()}>
              {subiendo ? "Subiendo…" : "Subir foto"}
            </Boton>
            {url && (
              <Boton type="button" variante="fantasma" chico onClick={quitar} disabled={subiendo}>
                Quitar foto
              </Boton>
            )}
          </div>
          <div className={styles.acciones}>
            <input
              type="url"
              value={link}
              onChange={(e) => setLink(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  usarLink();
                }
              }}
              placeholder="o pega un link (Mercado Libre o Cloudinary)"
              aria-label="Link de la foto"
              maxLength={2000}
              className={`zx-control ${styles.link}`}
            />
            <Boton type="button" variante="fantasma" chico onClick={usarLink} disabled={!link.trim()}>
              Usar link
            </Boton>
          </div>
          <p className={styles.nota}>JPEG, PNG o WEBP, hasta 10 MB.</p>
        </div>
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
