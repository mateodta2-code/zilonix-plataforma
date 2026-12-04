"use client";

import { Boton } from "@/components/marco/Boton";
import styles from "./publicar.module.css";

// Issue #315 — siteId/moneda/idioma reales de la cuenta (lib/ml/sitios.ts,
// listarCuentasConectadas), para que el resto de Publicar (precio del
// historial, categoría por defecto…) nunca asuma Colombia.
export type Cuenta = { id: string; nickname: string; siteId: string; moneda: string; idioma: string };
// Punto 3 del pedido — "dejá el componente preparado para mostrar
// grupos con título y contador '(N elegidas)', pero por ahora un solo
// grupo 'Cuentas' (los grupos reales por empresa vienen en la Parte 4;
// NO hardcodear Johnny/Melissa)". `GrupoCuentas` es la forma real que
// va a necesitar la Parte 4 (varios grupos, cada uno con su propio
// título) — este componente ya la acepta, aunque hoy page.tsx solo le
// pase un array de un elemento.
export type GrupoCuentas = { titulo: string; cuentas: Cuenta[] };

export function CuentasDestino({
  grupos,
  incluidas,
  onCambiar,
  portadas,
  galeriaPrimera,
}: {
  grupos: GrupoCuentas[];
  incluidas: Record<string, boolean>;
  // Portada real de cada cuenta; si no tiene, la primera foto de la galería
  // (atenuada); si tampoco, un círculo con la inicial del nickname.
  portadas?: Record<string, string>;
  galeriaPrimera?: string | null;
  onCambiar: (incluidas: Record<string, boolean>) => void;
}) {
  const todasLasCuentas = grupos.flatMap((g) => g.cuentas);
  const totalElegidas = todasLasCuentas.filter((c) => incluidas[c.id]).length;

  function marcarTodas(valor: boolean) {
    const nuevo: Record<string, boolean> = { ...incluidas };
    for (const c of todasLasCuentas) nuevo[c.id] = valor;
    onCambiar(nuevo);
  }

  return (
    <div>
      <div style={{ display: "flex", gap: 8 }}>
        <Boton type="button" variante="primario" onClick={() => marcarTodas(true)}>
          Marcar todas
        </Boton>
        <Boton type="button" variante="primario" onClick={() => marcarTodas(false)}>
          Desmarcar todas
        </Boton>
      </div>

      {grupos.map((grupo) => {
        const elegidasDelGrupo = grupo.cuentas.filter((c) => incluidas[c.id]).length;
        return (
          <div key={grupo.titulo} style={{ marginTop: 14 }}>
            <div className="zx-etiqueta" style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{grupo.titulo}</span>
              <span>({elegidasDelGrupo} elegidas)</span>
            </div>
            <div style={{ marginTop: 8 }}>
              {grupo.cuentas.map((c) => (
                <label key={c.id} className={`${styles.recuadroMarca} ${styles.filaCuenta}`} style={{ fontSize: 14, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    name={`incluir_${c.id}`}
                    checked={Boolean(incluidas[c.id])}
                    onChange={(e) => onCambiar({ ...incluidas, [c.id]: e.target.checked })}
                  />
                  <MiniaturaCuenta nickname={c.nickname} portadaUrl={portadas?.[c.id]} galeriaPrimera={galeriaPrimera ?? null} />
                  {c.nickname}
                </label>
              ))}
            </div>
            {grupo.cuentas.length === 0 && <p style={{ fontSize: 13, color: "var(--texto-suave)" }}>Sin cuentas conectadas en este grupo.</p>}
          </div>
        );
      })}

      <p style={{ fontSize: 12, color: "var(--texto-suave)", marginTop: 10 }}>{totalElegidas} cuenta(s) elegida(s) en total.</p>
    </div>
  );
}

// Miniatura 32×32 de la portada de la cuenta, junto a su checkbox.
function MiniaturaCuenta({ nickname, portadaUrl, galeriaPrimera }: { nickname: string; portadaUrl?: string; galeriaPrimera: string | null }) {
  const url = portadaUrl || galeriaPrimera;
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- URL externa/Cloudinary, sin optimizar con next/image
    return <img src={url} alt="" className={styles.miniaturaCuenta} style={portadaUrl ? undefined : { opacity: 0.45 }} />;
  }
  return (
    <span className={`${styles.miniaturaCuenta} ${styles.miniaturaCuentaInicial}`} aria-hidden="true">
      {nickname.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
