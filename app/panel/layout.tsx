import { tienePermiso } from "@/lib/roles";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { SonidoVentas } from "@/components/notificaciones/SonidoVentas";
import { MarcoApp } from "@/components/marco/MarcoApp";
import type { GrupoNav } from "@/components/marco/tipos";
import { itemsAdministracion } from "@/components/marco/menuAdministracion";
import { SECCIONES_PRODUCTOS } from "@/components/productos/secciones";
import { seccionesFinanzas } from "@/components/finanzas/secciones";
import { GuiaModulo } from "@/components/guia/GuiaModulo";
import { BandaAnuncios } from "@/components/anuncios/BandaAnuncios";
import { AvisoReconexionMl } from "@/components/anuncios/AvisoReconexionMl";
import { listarCuentasMlPorReconectar } from "@/lib/ml/cuentas";
import { anunciosVigentes } from "@/lib/anuncios";
import { registrarIngresoEmpresa } from "@/lib/ingresos";

// Marco visual (issue de las subpáginas) — mueve acá la carga que
// antes hacía SOLO app/panel/page.tsx para pintar el marco (usuario
// actual, empresa activa por cookie, membresía, ítems de navegación
// filtrados por permiso). Mismas redirecciones de siempre (/sign-in,
// /crear-empresa) — nunca lógica nueva, solo se movió de dónde vivía,
// para que TODA la sección /panel tenga la barra lateral y la barra
// superior, no solo /panel en sí.
//
// Este layout NO reemplaza requierePermiso(...) de cada subpágina:
// cada una sigue protegiéndose sola (tarea 1.8). Acá solo se decide
// qué mostrar en el menú — la misma regla tienePermiso(..., "consultar")
// de siempre, nunca una pregunta de autorización nueva.
//
// app/panel/page.tsx necesita estos mismos datos para SU propio
// contenido (el saludo, la tarjeta de identidad, los KPIs) —
// obtenerContextoPanel() (lib/panel-contexto.ts) usa cache() de React
// para que layout y page, pintándose juntos en la misma petición, hagan
// esta consulta UNA sola vez en vez de dos.
export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const { usuario, propias, activa, permisos, rolNombre, suspendida, clerkUser } = await obtenerContextoPanel();

  // PR B — empresa suspendida por Zilonix: ningún módulo, solo el aviso.
  // Los children (las páginas) ni se renderizan, y además
  // requierePermiso() les niega todo (lib/membresias.ts).
  if (suspendida) {
    return (
      <main style={{ maxWidth: 480, margin: "0 auto", padding: "96px 24px", textAlign: "center" }}>
        <h1 style={{ fontSize: 22, fontWeight: 700 }}>Tu cuenta está suspendida. Escríbenos a soporte.</h1>
      </main>
    );
  }
  const esDueno = rolNombre === "Dueño";

  const vePedidosYDespachos = tienePermiso(permisos, "ventas", "consultar");
  const veSku = tienePermiso(permisos, "inventario", "consultar");
  const veFinanzas = tienePermiso(permisos, "finanzas", "consultar");
  const vePublicidad = tienePermiso(permisos, "publicidad", "consultar");
  const vePromociones = tienePermiso(permisos, "promociones", "consultar");
  const veActividad = tienePermiso(permisos, "configuracion", "consultar");

  const grupoPrincipal: GrupoNav = {
    items: [
      { etiqueta: "Inicio", href: "/panel", icono: "inicio" },
      ...(vePedidosYDespachos
        ? [
            { etiqueta: "Pedidos", href: "/panel/pedidos", icono: "pedidos" as const },
            { etiqueta: "Despachos", href: "/panel/despachos", icono: "despachos" as const },
            // Preguntas y reclamos (Refs #51): mismo permiso que Pedidos
            // para ver; responder pide ventas/modificar en la acción.
            { etiqueta: "Preguntas", href: "/panel/preguntas", icono: "preguntas" as const },
            // Posventa-0 (Refs #647): reclamos, mensajes y devoluciones.
            { etiqueta: "Posventa", href: "/panel/posventa", icono: "preguntas" as const },
          ]
        : []),
      // Productos — un solo módulo para SKU, inventario, bodegas,
      // kardex, ingresos y compras (pedido de Franky, 15-nov): se
      // despliega en el menú con sus secciones
      // (components/productos/secciones.ts). Las rutas no cambian;
      // todas piden ("inventario","consultar").
      ...(veSku
        ? [{ etiqueta: "Productos", href: "/panel/inventario", icono: "productos" as const, hijos: SECCIONES_PRODUCTOS }]
        : []),
      // Mismo permiso que SKU ("inventario","consultar") — Investigación
      // también decide qué traer/revender, no vende ni despacha nada.
      ...(veSku ? [{ etiqueta: "Investigación", href: "/panel/investigacion", icono: "investigacion" as const }] : []),
      // Optimización (módulo de Santiago): entre Investigación y Publicar,
      // mismo permiso ("inventario","consultar"); pausar/activar pide
      // modificar en la acción.
      ...(veSku ? [{ etiqueta: "Optimización", href: "/panel/optimizacion", icono: "optimizacion" as const }] : []),
      // ADENDO UX de Publicar, punto 1 — mismo permiso que ya exige
      // app/panel/publicar/page.tsx ("inventario","consultar") —
      // sin grupos de empresa hardcodeados: cualquier empresa con ese
      // permiso ve el ítem, nunca una lista fija de nombres.
      ...(veSku ? [{ etiqueta: "Publicar", href: "/panel/publicar", icono: "publicar" as const }] : []),
      // Rama fix-promociones-permisos-dueno — movida a justo debajo de
      // "Publicar" (antes vivía después de Publicidad): mismo permiso
      // de módulo de siempre ("promociones","consultar"), sin ninguna
      // lista fija de cuentas/empresas; solo cambia el orden en el menú.
      ...(vePromociones ? [{ etiqueta: "Promociones", href: "/panel/promociones", icono: "promociones" as const }] : []),
      // Finanzas se despliega como Productos, con sus secciones
      // filtradas por el mismo permiso que pide cada página
      // (components/finanzas/secciones.ts). Sin «Resumen», el link del
      // menú contraído va directo a Ventas y utilidad.
      ...(veFinanzas
        ? [{ etiqueta: "Finanzas", href: "/panel/finanzas/ventas", icono: "finanzas" as const, hijos: seccionesFinanzas(permisos) }]
        : []),
      ...(vePublicidad ? [{ etiqueta: "Publicidad", href: "/panel/publicidad", icono: "publicidad" as const }] : []),
      ...(veActividad ? [{ etiqueta: "Actividad", href: "/panel/actividad", icono: "actividad" as const }] : []),
      // Foro (14-nov) — comunidad de TODAS las empresas, no un módulo
      // de una: lo ve cualquiera que ya tenga empresa, sin permiso.
      { etiqueta: "Foro", href: "/panel/foro", icono: "foro" as const },
      // Issue #623 — tickets de soporte: cualquier miembro de la empresa,
      // sin permiso de módulo (app/panel/tickets).
      { etiqueta: "Tickets de soporte", href: "/panel/tickets", icono: "soporte" as const },
      // Notificaciones (avisos de venta nueva en el celular): desde el
      // 29-nov es la campanita junto al usuario, no un ítem del menú.
    ],
  };

  // Tarea 2.3/1.7 — los 5 links de "Administración". Antes salían solo
  // si el rol se llamaba "Dueño", aunque cada página ya pide su propio
  // permiso (tarea 1.8): un Gerente con esos permisos no veía el menú
  // (Sharel, 13-nov). Ahora cada link sale con el MISMO permiso que
  // exige su página, y el grupo solo si queda alguno.
  const administracion = itemsAdministracion(permisos);
  const grupos: GrupoNav[] =
    administracion.length > 0 ? [grupoPrincipal, { etiqueta: "Administración", items: administracion }] : [grupoPrincipal];

  // El layout se pinta al entrar o recargar el panel (no en cada clic del
  // menú): basta para saber cuándo fue el último ingreso de la empresa.
  // 4-dic: también las cuentas de Mercado Libre caídas, para avisar arriba.
  const [anuncios, , cuentasPorReconectar] = await Promise.all([
    anunciosVigentes(),
    registrarIngresoEmpresa(activa.id),
    listarCuentasMlPorReconectar(activa.id),
  ]);

  return (
    <MarcoApp
      empresa={{ nombre: activa.nombre, nit: activa.nit }}
      empresaActivaId={activa.id}
      empresasPropias={propias}
      rol={rolNombre}
      grupos={grupos}
      usuario={{ nombre: usuario.nombre, imagenUrl: clerkUser?.imageUrl ?? null }}
      mostrarCampana={esDueno}
      mostrarNotificaciones={vePedidosYDespachos}
    >
      {/* 4-dic: cuenta de Mercado Libre caída → aviso fijo hasta reconectarla. */}
      <AvisoReconexionMl cuentas={cuentasPorReconectar} puedeReconectar={tienePermiso(permisos, "configuracion", "consultar")} />
      {/* Anuncios de la plataforma (25-nov): los vigentes que publicó el superadmin. */}
      <BandaAnuncios anuncios={anuncios} />
      {/* 28-nov: con la app abierta, suena «caching» con cada venta nueva. */}
      <SonidoVentas />
      {/* Guía de cada módulo (19-nov), arriba de su pantalla. */}
      <GuiaModulo />
      {children}
    </MarcoApp>
  );
}

