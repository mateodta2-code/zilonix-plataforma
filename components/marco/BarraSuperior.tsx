import type { ReactNode } from "react";
import Link from "next/link";
import { BotonMenuMovil } from "./BotonMenuMovil";
import { cambiarEmpresaActiva } from "@/app/panel/actions";
import { Boton } from "./Boton";
import { BotonCerrarSesion } from "./BotonCerrarSesion";
import { IconoBuscar, IconoCampana, iconoDeClave } from "./iconos";
import { SaludoHeader } from "./SaludoHeader";
import { SelectorTema } from "./SelectorTema";
import styles from "./BarraSuperior.module.css";
import type { DatosUsuario, EmpresaSelector } from "./tipos";

export function BarraSuperior({
  empresaActivaId,
  empresasPropias,
  usuario,
  mostrarCampana,
  mostrarNotificaciones = false,
  cerrarSesion,
}: {
  empresaActivaId?: string;
  empresasPropias: EmpresaSelector[];
  usuario: DatosUsuario;
  mostrarCampana: boolean;
  mostrarNotificaciones?: boolean;
  cerrarSesion?: ReactNode;
}) {
  return (
    <header className={styles.barra}>
      <div className={styles.izquierda}>
        {/* Celular (28-nov): ☰ abre el menú deslizable (solo en pantalla angosta). */}
        <BotonMenuMovil />
        {/* Corrección (fix-ui-claro-sidebar-marca, punto 1): el
            saludo vive acá (header) pero solo se pinta en /panel
            exacto — SaludoHeader decide con usePathname(), ver ese
            archivo. En cualquier otra subruta no ocupa espacio
            (return null), el selector de empresa sigue solo acá. */}
        <SaludoHeader nombre={usuario.nombre} />

        {empresasPropias.length > 1 && (
          // Mismo form y misma server action de siempre
          // (app/panel/actions.ts) — solo se ve más compacto acá.
          <form action={cambiarEmpresaActiva} className={styles.formEmpresa}>
            <select name="empresaId" defaultValue={empresaActivaId} className={styles.select}>
              {empresasPropias.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nombre}
                </option>
              ))}
            </select>
            <Boton type="submit">Cambiar</Boton>
          </form>
        )}
      </div>

      <div className={styles.derecha}>
        {/* Corrección: antes vivía centrado en TODA la barra (su
            propio bloque flex:1); ahora queda pegado a la izquierda
            del grupo avisos/tema/usuario, dentro de ese mismo grupo
            de la derecha. Deshabilitada a propósito — no hay índice
            de búsqueda todavía, y un campo que no busca nada es peor
            que no tener campo. */}
        <button type="button" disabled className={styles.buscar} title="Pendiente de conectar">
          <IconoBuscar size={16} />
          <span className={styles.buscarTexto}>Buscar…</span>
        </button>

        {mostrarCampana && (
          <Link href="/panel/avisos-ml" className={styles.botonIcono} title="Avisos de Mercado Libre">
            {iconoDeClave("avisosMl", { size: 18 })}
          </Link>
        )}
        <SelectorTema />
        {/* 29-nov: Notificaciones del celular pasa de la barra lateral a
            una campanita junto al usuario (pedido del usuario). Mismo
            permiso que Pedidos: lo decide app/panel/layout.tsx. */}
        {mostrarNotificaciones && (
          <Link href="/panel/notificaciones" className={styles.botonIcono} title="Notificaciones" aria-label="Notificaciones">
            <IconoCampana size={18} />
          </Link>
        )}
        <Link href="/cuenta" className={styles.usuario} title="Mi cuenta">
          {usuario.imagenUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- la
            // app no usa next/image a propósito (next.config.mjs,
            // tarea de seguridad del upgrade de Clerk): sin carpeta
            // public/ ni sharp, y esta imagen ya viene optimizada
            // desde img.clerk.com.
            <img src={usuario.imagenUrl} alt="" width={30} height={30} className={styles.avatar} />
          ) : (
            <span className={styles.avatarRespaldo}>{usuario.nombre.slice(0, 1).toUpperCase()}</span>
          )}
          <span className={styles.nombreUsuario}>{usuario.nombre}</span>
        </Link>
        {cerrarSesion ?? <BotonCerrarSesion variante="barra" />}
      </div>
    </header>
  );
}
