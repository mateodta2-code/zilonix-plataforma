import styles from "./SinFotoProducto.module.css";

// Iniciales del nombre (máx. 2 letras/dígitos); «?» si no hay nombre.
export function inicialesProducto(nombre: string): string {
  const palabras = nombre.trim().split(/\s+/).filter(Boolean);
  const letras = palabras.slice(0, 2).map((p) => Array.from(p).find((c) => /[\p{L}\p{N}]/u.test(c)) ?? "");
  return letras.join("") || "?";
}

export function SinFotoProducto({ nombre, className }: { nombre: string; className?: string }) {
  return (
    <div role="img" aria-label="Sin foto del producto" className={[styles.sinFoto, className].filter(Boolean).join(" ")}>
      {inicialesProducto(nombre)}
    </div>
  );
}
