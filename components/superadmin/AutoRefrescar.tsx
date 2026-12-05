"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Mientras el Consejo debate, la pantalla se vuelve a pedir al servidor cada pocos segundos.
export function AutoRefrescar({ activo, cadaMs = 4000 }: { activo: boolean; cadaMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!activo) return;
    const reloj = setInterval(() => router.refresh(), cadaMs);
    return () => clearInterval(reloj);
  }, [activo, cadaMs, router]);
  return null;
}
