"use client";

import { useEffect } from "react";
import { MINUTOS_REFRESCO_AUTOMATICO } from "@/lib/publicidad/plan";
import { actualizarPublicidadEnFondoAction } from "./actions";

// Va en Inicio (2-dic-2026, pedido del usuario): al abrirlo, la publicidad
// se actualiza por detrás, y otra vez cada 30 minutos si Inicio sigue
// abierto y visible (por ejemplo, en un TV con «En vivo»). No dibuja nada.
// El servidor decide qué cuentas tocan (30 min o más, ninguna en curso) y
// responde enseguida; la actualización sigue allá.
export function ActualizarPublicidadEnFondo({ empresaId }: { empresaId: string }) {
  useEffect(() => {
    const pedir = () => {
      if (document.visibilityState !== "visible") return;
      actualizarPublicidadEnFondoAction().catch(() => {
        // Sin conexión o error: se intenta en la próxima vuelta.
      });
    };
    pedir();
    const intervalo = window.setInterval(pedir, MINUTOS_REFRESCO_AUTOMATICO * 60_000);
    return () => window.clearInterval(intervalo);
  }, [empresaId]);
  return null;
}
