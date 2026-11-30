"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SEGUNDOS_REFRESCO } from "@/lib/en-vivo/calculo";

// La tarjeta «Hoy» se vuelve a leer del servidor con el mismo ritmo que
// «En vivo» (SEGUNDOS_REFRESCO), solo con la pestaña visible, para que las dos
// muestren el mismo dato sin recargar la página.
export function RefrescoAutomatico() {
  const router = useRouter();
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, SEGUNDOS_REFRESCO * 1000);
    return () => window.clearInterval(id);
  }, [router]);
  return null;
}
