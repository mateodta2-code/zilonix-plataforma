import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { pushConfigurado } from "@/lib/notificaciones/push";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { SinAcceso } from "@/components/marco/SinAcceso";
import { Tarjeta } from "@/components/marco/Tarjeta";
import { ActivarNotificaciones } from "@/components/notificaciones/ActivarNotificaciones";

// Notificaciones de venta nueva en el celular (28-nov). Pide ventas.consultar
// (el mismo permiso que Pedidos). La clave pública VAPID se lee en el
// servidor y viaja como prop: no hace falta reconstruir para cambiarla.
export default async function NotificacionesPage() {
  const { usuario, activa, rolNombre } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, activa.id, "ventas", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol (${rolNombre}) no puede ver ventas, así que no recibe avisos de ventas nuevas.`} />;
  }
  const clavePublica = pushConfigurado() ? (process.env.VAPID_PUBLIC_KEY as string) : null;

  return (
    <>
      <EncabezadoPagina
        titulo="Notificaciones"
        descripcion="Recibe en tu celular un aviso cada vez que entra una venta nueva de Mercado Libre o Falabella."
      />
      <Tarjeta>
        <ActivarNotificaciones clavePublica={clavePublica} />
      </Tarjeta>
      <div style={{ height: 16 }} />
      <Tarjeta>
        <h2 style={{ fontSize: 15, margin: "0 0 8px" }}>Cómo instalar Zilonix en el celular</h2>
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>
            <strong>Android (Chrome):</strong> abre Zilonix, toca el menú <strong>⋮</strong> → <strong>Instalar app</strong> (o «Agregar a pantalla principal»).
          </li>
          <li>
            <strong>iPhone (Safari):</strong> toca <strong>Compartir</strong> → <strong>Agregar a pantalla de inicio</strong>. Ábrela desde el ícono y activa aquí las notificaciones (iPhone con iOS 16.4 o más nuevo).
          </li>
          <li>Con la app abierta suena un «caching» con cada venta. Con la app cerrada llega la notificación con el tono normal de tu celular (los navegadores no dejan poner un sonido propio).</li>
        </ul>
      </Tarjeta>
    </>
  );
}
