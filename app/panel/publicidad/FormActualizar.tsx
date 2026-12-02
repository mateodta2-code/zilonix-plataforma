"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BarraCarga } from "@/components/marco/BarraCarga";
import { MINUTOS_REFRESCO_AUTOMATICO, textoHace, tocaRefrescoAutomatico } from "@/lib/publicidad/plan";
import { actualizarPublicidadAction } from "./actions";
import styles from "./page.module.css";

// Si la respuesta nunca llega (se cortó la conexión a los varios
// minutos), el servidor igual pudo terminar: no se afirma que falló.
const AVISO_SIN_RESPUESTA = "No llegó la respuesta del servidor. La actualización puede seguir corriendo: se revisa sola en unos minutos.";

// Verde: terminó. Amarillo: se guardó una parte y el resto llega solo
// (o no llegó la respuesta). Rojo: no se pudo.
const CLASE_AVISO = {
  ok: styles.avisoActualizarOk,
  pendiente: styles.avisoActualizarPendiente,
  error: styles.avisoActualizarError,
} as const;

// Cada cuánto se revisa si toca actualizar y se rehace «hace X min».
const REVISAR_CADA_MS = 60_000;

export const TITULO_ACTUALIZANDO = "Actualizando publicidad de Mercado Libre… Puede tardar unos minutos.";

// Antes era el botón «Actualizar ahora» (2-dic-2026, pedido del usuario:
// que sea automático). Con la página abierta y visible, la publicidad se
// actualiza sola al entrar si los datos tienen 30 minutos o más, y luego
// cada 30 minutos (lib/publicidad/plan.ts, tocaRefrescoAutomatico). Usa la
// misma acción que el botón, con sus frenos (no más de una cada 10
// minutos, no dos a la vez). Si hay una en curso (otra pestaña o el
// cron), solo refresca la pantalla cada minuto hasta que termine.
// Al terminar refresca los datos (router.refresh), que traen la hora nueva.
export function FormActualizar({ cuentaMlId, ultimaTs, enCurso }: { cuentaMlId: string; ultimaTs: string | null; enCurso: boolean }) {
  const router = useRouter();
  const [actualizando, setActualizando] = useState(false);
  const corriendo = useRef(false);
  const ultimoIntento = useRef<number | null>(null);
  const [aviso, setAviso] = useState<{ tono: "ok" | "pendiente" | "error"; texto: string } | null>(null);
  const [ahora, setAhora] = useState<number | null>(null);
  const ultimaMs = ultimaTs ? new Date(ultimaTs).getTime() : null;

  // Otra cuenta: su propio reloj de intentos.
  useEffect(() => {
    ultimoIntento.current = null;
    setAviso(null);
  }, [cuentaMlId]);

  const actualizar = useCallback(async () => {
    corriendo.current = true;
    ultimoIntento.current = Date.now();
    setActualizando(true);
    setAviso(null);
    try {
      const datos = new FormData();
      datos.set("cuentaMlId", cuentaMlId);
      const resultado = await actualizarPublicidadAction(datos);
      const tono = !resultado.ok ? "error" : resultado.incompleta ? "pendiente" : "ok";
      setAviso({ tono, texto: resultado.aviso });
      router.refresh();
    } catch {
      setAviso({ tono: "pendiente", texto: AVISO_SIN_RESPUESTA });
    } finally {
      corriendo.current = false;
      setActualizando(false);
    }
  }, [cuentaMlId, router]);

  useEffect(() => {
    const revisar = () => {
      const t = Date.now();
      setAhora(t);
      if (corriendo.current || document.visibilityState !== "visible") return;
      if (tocaRefrescoAutomatico(t, ultimaMs, ultimoIntento.current, enCurso)) void actualizar();
      else if (enCurso) router.refresh();
    };
    revisar();
    const intervalo = window.setInterval(revisar, REVISAR_CADA_MS);
    document.addEventListener("visibilitychange", revisar);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener("visibilitychange", revisar);
    };
  }, [ultimaMs, enCurso, actualizar, router]);

  const estado = actualizando || enCurso
    ? "Actualizando…"
    : ultimaMs !== null && ahora !== null
      ? `Actualizado ${textoHace(ahora, ultimaMs)}`
      : null;

  return (
    <div className={styles.formActualizar} aria-busy={actualizando}>
      {estado ? (
        <span className={styles.estadoActualizar} title={`Se actualiza sola cada ${MINUTOS_REFRESCO_AUTOMATICO} minutos mientras esta página esté abierta.`}>
          {estado}
          <span className={styles.estadoActualizarNota}> · se actualiza sola</span>
        </span>
      ) : null}
      <BarraCarga estado={actualizando ? "cargando" : "inactiva"} titulo={TITULO_ACTUALIZANDO} avance={null} sticky={false} />
      {!actualizando && aviso && aviso.tono !== "ok" ? (
        <span className={CLASE_AVISO[aviso.tono]} role="status">
          {aviso.texto}
        </span>
      ) : null}
    </div>
  );
}
