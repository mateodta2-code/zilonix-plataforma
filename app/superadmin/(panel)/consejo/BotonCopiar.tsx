"use client";

import { useState } from "react";

export function BotonCopiar({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const [estado, setEstado] = useState<"" | "ok" | "error">("");
  return (
    <button
      type="button"
      className="zx-control"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texto);
          setEstado("ok");
        } catch {
          setEstado("error");
        }
        setTimeout(() => setEstado(""), 1800);
      }}
    >
      {estado === "ok" ? "Copiado" : estado === "error" ? "No se pudo copiar" : etiqueta}
    </button>
  );
}
