import Link from "next/link";
import { aCentavos, desdeCentavos } from "@/lib/finanzas/utilidad-venta";
import type { BandaAcos, CeldaAcos, FilaTablaPublicidad, TablaPublicidad as Datos } from "@/lib/finanzas/tabla-publicidad";
import { formatearMonto } from "@/lib/panel-kpis";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { IconoPublicidad } from "@/components/marco/iconos";
import { CeldaTabla, FilaTabla, Tabla, type EncabezadoTabla } from "@/components/marco/Tabla";
import { Tarjeta } from "@/components/marco/Tarjeta";
import styles from "./inicio.module.css";

// Inicio (Refs #143, #255) — tabla de inversión en publicidad por
// cuenta, en lugar del gráfico de barras. Solo pinta: los números (y
// el ACOS/ROI) vienen armados de lib/finanzas/tabla-publicidad.ts.

const ENCABEZADOS: EncabezadoTabla[] = [
  { clave: "cuenta", contenido: "Cuenta" },
  { clave: "sin-iva", contenido: "Inv. sin IVA", numerica: true },
  { clave: "con-iva", contenido: "Inv. con IVA", numerica: true },
  { clave: "ventas", contenido: "Ventas pub", numerica: true },
  { clave: "valor", contenido: "Valor ventas ads", numerica: true },
  { clave: "acos", contenido: "ACOS %", numerica: true },
  { clave: "roi", contenido: "ROI", numerica: true },
];

// Pesos enteros (half-up) con el formato es-CO: $49.964,53 → $49.965.
function pesos(monto: string | null): string {
  if (monto === null) return "—";
  const c = aCentavos(monto);
  const cien = BigInt(100);
  const enteros = c >= BigInt(0) ? (c + BigInt(50)) / cien : -((-c + BigInt(50)) / cien);
  return `$${formatearMonto(desdeCentavos(enteros * cien))}`;
}

const NOMBRE_BANDA: Record<BandaAcos, string> = { verde: "bajo", naranja: "medio", rojo: "alto" };

function PildoraAcos({ acos }: { acos: CeldaAcos }) {
  if (acos.tipo === "sinDato") return <span>—</span>;
  if (acos.tipo === "sinVentas") {
    return (
      <span className={`${styles.pildora} ${styles.acosRojo}`}>
        —<span className={styles.soloLector}> (gasto sin ventas: ACOS alto)</span>
      </span>
    );
  }
  const clase = acos.banda === "verde" ? styles.acosVerde : acos.banda === "naranja" ? styles.acosNaranja : styles.acosRojo;
  return (
    <span className={`${styles.pildora} ${clase}`}>
      {acos.texto} %<span className={styles.soloLector}> (ACOS {NOMBRE_BANDA[acos.banda]})</span>
    </span>
  );
}

function Fila({ f, total }: { f: FilaTablaPublicidad; total?: boolean }) {
  return (
    <FilaTabla className={total ? styles.pubTotal : undefined}>
      <CeldaTabla>{total ? <strong>{f.nickname}</strong> : f.nickname}</CeldaTabla>
      <CeldaTabla numerica>{pesos(f.invSinIva)}</CeldaTabla>
      <CeldaTabla numerica>{pesos(f.invConIva)}</CeldaTabla>
      <CeldaTabla numerica>{f.ventas === null ? "—" : f.ventas}</CeldaTabla>
      <CeldaTabla numerica>{pesos(f.valorVentas)}</CeldaTabla>
      <CeldaTabla numerica>
        <PildoraAcos acos={f.acos} />
      </CeldaTabla>
      <CeldaTabla numerica>{f.roi === null ? "—" : `${f.roi}x`}</CeldaTabla>
    </FilaTabla>
  );
}

export function TablaPublicidad({ datos }: { datos: Datos }) {
  return (
    <Tarjeta className={`${styles.panel} ${styles.pub}`}>
      <div className={styles.pubEncabezado}>
        <h3 className={styles.pubTitulo}>
          <IconoPublicidad size={16} />
          PUBLICIDAD · INVERSIÓN POR CUENTA
        </h3>
        <span className={styles.rango}>
          {datos.desde} a {datos.hasta}
        </span>
      </div>

      {datos.total === null ? (
        <EstadoVacio>
          Esta empresa no tiene cuentas de Mercado Libre con publicidad · revisa{" "}
          <Link href="/panel/publicidad" className={styles.enlace}>
            Publicidad
          </Link>
          .
        </EstadoVacio>
      ) : (
        <>
          <div className={styles.pubTabla}>
            <Tabla encabezados={ENCABEZADOS} ariaLabel={`Publicidad: inversión por cuenta del ${datos.desde} al ${datos.hasta}`}>
              {datos.filas.map((f) => (
                <Fila key={f.cuentaMlId} f={f} />
              ))}
              <Fila f={datos.total} total />
            </Tabla>
          </div>
          {datos.iva === null && (
            <p className={styles.avisoError}>
              Configura el IVA de publicidad en{" "}
              <Link href="/panel/finanzas/configuracion" className={styles.enlace}>
                Finanzas → Configuración
              </Link>{" "}
              para ver la inversión con IVA y el ROI.
            </p>
          )}
          <p className={styles.ayuda}>
            {datos.iva === null ? "Sin IVA de publicidad configurado." : `IVA aplicado: ${datos.iva.replace(/\.00$/, "")} %.`} El ACOS usa la
            inversión sin IVA (inversión ÷ valor de ventas ads); el ROI usa la inversión con IVA (valor de ventas ads ÷ inversión con IVA). Rango: el
            del filtro de Inicio. Solo campañas de Product Ads ya sincronizadas.
          </p>
        </>
      )}
    </Tarjeta>
  );
}
