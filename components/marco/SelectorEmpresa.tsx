"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cambiarEmpresaActiva } from "@/app/panel/actions";
import type { EmpresaSelector } from "./tipos";
import styles from "./BarraSuperior.module.css";

// Issue #842: el selector es la empresa ACTIVA en el servidor, no una
// selección sin confirmar. Cambia al elegir (sin botón aparte) y se vuelve a
// montar con `key={empresaActivaId}` para que nunca muestre una empresa
// distinta a la de la cookie. autoComplete="off" evita que el navegador
// restaure una selección vieja al volver a la pestaña.
export function SelectorEmpresa({ empresaActivaId, empresas }: { empresaActivaId?: string; empresas: EmpresaSelector[] }) {
  const [pendiente, empezar] = useTransition();
  const router = useRouter();
  const [error, setError] = useState(false);
  return (
    <>
    <select
      key={empresaActivaId}
      name="empresaId"
      aria-label="Empresa activa"
      autoComplete="off"
      defaultValue={empresaActivaId}
      disabled={pendiente}
      className={styles.select}
      onChange={(e) => {
        const formData = new FormData();
        formData.set("empresaId", e.target.value);
        setError(false);
        empezar(async () => {
          try {
            await cambiarEmpresaActiva(formData);
            // Re-renderiza el layout y las páginas con la empresa nueva.
            router.refresh();
          } catch {
            setError(true);
          }
        });
      }}
    >
      {empresas.map((e) => (
        <option key={e.id} value={e.id}>
          {e.nombre}
        </option>
      ))}
    </select>
    {error && <span role="alert">No se pudo cambiar de empresa. Intenta de nuevo.</span>}
    </>
  );
}
