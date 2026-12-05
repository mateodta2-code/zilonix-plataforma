import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, relative } from "path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { esRutaPublica, PATRONES_RUTAS_PUBLICAS } from "@/lib/rutas-publicas";

// Tarea 1.8 — "ruta sin [requierePermiso()] = el CI falla", literal.
//
// Primer diseño de esta prueba (descartado): adivinar si un archivo
// "toca negocio" buscando patrones de texto como `dbComoEmpresa(` o
// imports de `@/db/schema` EN EL PROPIO ARCHIVO. No sirve: las
// pantallas de negocio de verdad llaman a lib/roles.ts o
// lib/invitaciones.ts, que son las que tocan la base por debajo — el
// propio archivo de la ruta nunca menciona esos patrones, así que la
// prueba no detectaba nada.
//
// Diseño real: TODA ruta de app/ (page.tsx, route.ts, actions.ts)
// tiene que estar clasificada a mano en una de dos listas — no hay
// tercera opción, y una ruta nueva sin clasificar hace fallar el CI
// hasta que alguien la ponga en una de las dos, a propósito.
const RAIZ = process.cwd();
const APP_DIR = join(RAIZ, "app");

// Rutas que SÍ deben llamar requierePermiso() en su propio código.
const RUTAS_PROTEGIDAS = new Set([
  "app/panel/page.tsx",
  // Issue #128 (Z-FIN-06) — ver pide finanzas.consultar; crear, editar,
  // desactivar e importar, finanzas.modificar (también en cada acción).
  "app/panel/finanzas/proveedores/page.tsx",
  "app/panel/finanzas/proveedores/actions.ts",
  "app/panel/finanzas/proveedores/[id]/page.tsx",
  "app/panel/finanzas/maestra-sku/page.tsx",
  // Issue #422 — cuentas por cobrar: finanzas.consultar (página y consulta).
  "app/panel/finanzas/por-cobrar/page.tsx",
  // «Actualizar desde Mercado Pago»: finanzas.modificar (acción y consulta).
  "app/panel/finanzas/por-cobrar/actions.ts",
  // Issue #422 (fase 5) — cuentas por pagar: ver pide finanzas.consultar;
  // marcar pagado, finanzas.modificar (en la acción y otra vez en
  // lib/finanzas/gastos-db.ts / por-pagar-db.ts).
  "app/panel/finanzas/por-pagar/page.tsx",
  "app/panel/finanzas/por-pagar/actions.ts",
  // Issue #422 (fase 6, Disponible) — ver pide finanzas.consultar; crear
  // cuentas, registrar saldos y desactivar, finanzas.modificar (acá y en
  // lib/finanzas/disponible-consulta.ts).
  "app/panel/finanzas/disponible/page.tsx",
  "app/panel/finanzas/disponible/actions.ts",
  // Issue #422 (fase 4) — gastos externos: ver pide finanzas.consultar;
  // crear, editar, marcar pagado y las categorías, finanzas.modificar
  // (en cada acción y otra vez en lib/finanzas/gastos-db.ts).
  "app/panel/finanzas/gastos/page.tsx",
  "app/panel/finanzas/gastos/actions.ts",
  "app/panel/finanzas/gastos/[id]/page.tsx",
  "app/panel/finanzas/gastos/categorias/page.tsx",
  // Cargos de Mercado Libre (vista previa, solo lectura): finanzas.consultar
  // acá y otra vez en lib/finanzas/cargos-ml-consulta.ts.
  "app/panel/finanzas/gastos/cargos-ml/page.tsx",
  "app/panel/finanzas/inventario/page.tsx",
  "app/panel/finanzas/maestra-sku/actions.ts",
  "app/panel/finanzas/maestra-sku/editar/page.tsx",
  "app/panel/finanzas/maestra-sku/alertas/page.tsx",
  "app/panel/finanzas/maestra-sku/importar/page.tsx",
  "app/panel/finanzas/maestra-sku/importar/actions.ts",
  // Issue #131 Parte A — ventas y utilidad, solo lectura: las dos piden
  // finanzas.consultar (y lib/finanzas/ventas-consulta.ts otra vez).
  "app/panel/finanzas/ventas/page.tsx",
  "app/panel/finanzas/ventas/[pedidoId]/page.tsx",
  // «Traer ventas de este mes» (también en /panel/pedidos) y, Parte C,
  // vista previa y confirmación del recálculo de costos: piden
  // finanzas.modificar, acá y en lib/finanzas/ (traer-ventas-mes.ts,
  // recalcular-costos.ts).
  "app/panel/finanzas/ventas/actions.ts",
  // Issue #126 (slice urgente) — valor Flex: ver pide finanzas.consultar;
  // guardar, finanzas.modificar (acá y en lib/configuracion-finanzas.ts).
  "app/panel/finanzas/configuracion/page.tsx",
  "app/panel/finanzas/configuracion/actions.ts",
  // Issue #422 — conciliación Falabella: ver la lista y un corte pide
  // finanzas.consultar; cargar el reporte, finanzas.modificar (acá y en
  // lib/falabella/conciliacion.ts).
  "app/panel/finanzas/falabella/page.tsx",
  "app/panel/finanzas/falabella/corte/page.tsx",
  "app/panel/finanzas/falabella/importar/page.tsx",
  "app/panel/finanzas/falabella/importar/actions.ts",
  // Fase A1 de stock en Falabella (Refs #847) — ver pide inventario.consultar;
  // «Actualizar desde Falabella», inventario.modificar (acá y en lib/falabella/panel-stock.ts).
  "app/panel/falabella/stock/page.tsx",
  "app/panel/falabella/stock/actions.ts",
  "app/panel/actividad/page.tsx",
  "app/panel/invitar/page.tsx",
  "app/panel/invitar/actions.ts",
  // Inicio (13-nov) — fijar la meta del mes: finanzas.modificar y
  // requiereDueno (acá y en lib/finanzas/meta-mes.ts).
  "app/panel/meta/actions.ts",
  // Issue #370 — ver pide personas.consultar; cambiar rol,
  // personas.modificar (acá y en lib/personas.ts).
  "app/panel/personas/page.tsx",
  "app/panel/personas/actions.ts",
  "app/panel/roles/page.tsx",
  "app/panel/roles/[rolId]/page.tsx",
  "app/panel/roles/[rolId]/actions.ts",
  "app/panel/roles/[rolId]/confirmar/page.tsx",
  "app/panel/soporte/page.tsx",
  "app/panel/soporte/actions.ts",
  "app/panel/conectar-ml/page.tsx",
  "app/panel/conectar-ml/[cuentaId]/desconectar/page.tsx",
  "app/panel/conectar-ml/[cuentaId]/desconectar/actions.ts",
  "app/panel/conectar-ml/confirmar-transferencia/page.tsx",
  "app/panel/conectar-ml/actions.ts",
  "app/panel/avisos-ml/page.tsx",
  // Módulo unificado «Crear producto (SKU)»: ver, inventario.consultar;
  // crear, inventario.crear; editar, «Definir kit» (actions.ts) y
  // Archivar/Desarchivar, inventario.modificar; Eliminar, inventario.anular.
  "app/panel/sku/page.tsx",
  "app/panel/sku/actions.ts",
  // Issue #280 (WMS Fase 1) — ver pide inventario.consultar; crear
  // bodegas, ingresos, OC y recepciones, inventario.crear; ajustes,
  // traslados y la alerta de última unidad, inventario.modificar;
  // anular una OC, inventario.anular; la configuración y el envío a
  // ML, inventario.autorizar.
  "app/panel/bodegas/page.tsx",
  "app/panel/bodegas/actions.ts",
  // Convenios entre empresas (28-nov) — Configuración: ver pide
  // configuracion.consultar; crear/editar bodegas, inventario.crear/modificar;
  // pedir o decidir un convenio, configuracion.autorizar (en cada acción).
  "app/panel/configuracion/actions.ts",
  "app/panel/configuracion/bodegas/page.tsx",
  "app/panel/configuracion/convenios/[bodegaId]/page.tsx",
  "app/panel/inventario/page.tsx",
  "app/panel/inventario/actions.ts",
  "app/panel/inventario/kardex/page.tsx",
  "app/panel/inventario/ingresos/page.tsx",
  "app/panel/inventario/ingresos/actions.ts",
  "app/panel/inventario/compras/page.tsx",
  "app/panel/inventario/compras/actions.ts",
  "app/panel/inventario/compras/[id]/page.tsx",
  "app/panel/inventario/configuracion/page.tsx",
  "app/panel/inventario/configuracion/actions.ts",
  // Submódulos de Productos en construcción: no leen datos, pero piden
  // inventario.consultar igual que el menú.
  "app/panel/inventario/devoluciones/page.tsx",
  "app/panel/inventario/devoluciones/actions.ts",
  "app/panel/notificaciones/page.tsx",
  "app/panel/notificaciones/actions.ts",
  // Inicio «En vivo» (29-nov): leer pide ventas.consultar; la meta, además, ser el Dueño.
  "app/panel/en-vivo/actions.ts",
  "app/panel/inventario/full/page.tsx",
  "app/panel/inventario/proyeccion/page.tsx",
  "app/panel/inventario/proyeccion/actions.ts",
  // «Descargar CSV» de inventario y kardex: mismo inventario.consultar
  // que ver las pantallas (401 sin sesión, 403 sin permiso).
  "app/api/inventario/exportar/route.ts",
  "app/api/inventario/kardex/exportar/route.ts",
  // «Descargar plantilla» de la carga masiva de /panel/sku: mismo
  // inventario.crear que la carga (401 sin sesión, 403 sin permiso).
  "app/api/sku/plantilla-carga/route.ts",
  // «Descargar productos para editar» de la actualización masiva de
  // /panel/sku: mismo inventario.modificar que la actualización; costo y
  // precio solo con finanzas.consultar (401 sin sesión, 403 sin permiso).
  "app/api/sku/exportar-para-editar/route.ts",
  "app/panel/sku/sin-vincular/page.tsx",
  "app/panel/sku/sin-vincular/actions.ts",
  "app/panel/sku/importar/page.tsx",
  // Issue #280 — Crear producto (SKU): las acciones de alta, edición,
  // carga masiva, archivar y eliminar (crear, inventario.crear; editar y
  // archivar/desarchivar, inventario.modificar; eliminar, inventario.anular)
  // siguen en esta carpeta; la pantalla es /panel/sku (arriba).
  "app/panel/sku/crear/actions.ts",
  "app/panel/pedidos/page.tsx",
  "app/panel/pedidos/[id]/page.tsx",
  "app/panel/despachos/page.tsx",
  // Fase 1 de Despachos (issue "Despachos") — Marcar/Deshacer piden
  // "ventas"/"modificar" (actions.ts); "Ver guía"/"Ver guía (sticker)"
  // de una sola tarjeta piden solo "ventas"/"consultar" (ver el
  // despacho no es la acción de "modificar" — eso es Marcar
  // despachado), aunque de paso guarde guia_vista_ts.
  "app/panel/despachos/actions.ts",
  // Preguntas y reclamos (Refs #51): ver pide ventas.consultar; responder,
  // ventas.modificar.
  "app/panel/preguntas/page.tsx",
  "app/panel/preguntas/actions.ts",
  // Reclamos-A (Refs #644): detalle de un reclamo y proxy de sus
  // adjuntos, ambos solo lectura — piden ventas.consultar y validan que
  // la cuenta sea de la empresa actual.
  "app/panel/posventa/reclamos/[cuentaId]/[reclamoId]/page.tsx",
  "app/panel/posventa/reclamos/[cuentaId]/[reclamoId]/accionesResolucion.ts",
  "app/api/ml/reclamos/[cuentaId]/[reclamoId]/adjuntos/[archivo]/route.ts",
  // Posventa-Mensajes (Refs #645): lista y chat piden ventas.consultar (solo
  // lectura, siempre con mark_as_read=false); responder y pedir sugerencias
  // de IA piden ventas.modificar (resolverContextoPosventa), incluido el
  // mensaje dentro de un reclamo. Todas validan la cuenta de la empresa.
  "app/panel/posventa/mensajes/page.tsx",
  "app/panel/posventa/mensajes/[cuentaId]/[packId]/page.tsx",
  "app/panel/posventa/mensajes/acciones.ts",
  "app/panel/posventa/reclamos/[cuentaId]/[reclamoId]/accionesMensaje.ts",
  "app/api/ml/mensajes/[cuentaId]/adjuntos/[archivo]/route.ts",
  // Posventa-0 (Refs #647): marco y lista de reclamos, solo lectura —
  // piden ventas.consultar (layout y página) y validan la cuenta por empresa.
  "app/panel/posventa/page.tsx",
  // Posventa-Devoluciones (#648) — solo lectura, ventas.consultar; la cuenta del URL se valida contra las de la empresa.
  "app/panel/posventa/devoluciones/page.tsx",
  "app/panel/posventa/devoluciones/metricas/page.tsx",
  "app/panel/posventa/devoluciones/[cuentaId]/[reclamoId]/page.tsx",
  // Optimización (Fase 1): ver pide inventario.consultar; pausar o
  // activar, inventario.modificar.
  "app/panel/optimizacion/page.tsx",
  "app/panel/optimizacion/actions.ts",
  // Optimización (Fase 2): detalle de una publicación. Ver pide
  // inventario.consultar; costos y ganancia, además finanzas.consultar.
  "app/panel/optimizacion/[itemId]/page.tsx",
  // Bitácora general de Optimización (refs #681): ver pide inventario.consultar.
  "app/panel/optimizacion/bitacora/page.tsx",
  // Análisis de ingresos de Optimización (refs #702): ver pide inventario.consultar,
  // montos ventas.consultar; la acción valida la cuenta contra la empresa.
  "app/panel/optimizacion/analisis/page.tsx",
  "app/panel/optimizacion/analisis/actions.ts",
  // Rendimiento de Optimización (refs #703): solo lectura, inventario.consultar; los montos, además ventas.consultar.
  "app/panel/optimizacion/rendimiento/page.tsx",
  "app/panel/optimizacion/rendimiento/actions.ts",
  "app/api/ml/despachos/etiqueta/route.ts",
  "app/api/ml/despachos/etiqueta-convenio/route.ts",
  "app/api/ml/despachos/etiquetas-convenio/route.ts",
  "app/panel/investigacion/page.tsx",
  "app/panel/investigacion/actions.ts",
  "app/api/extension/nicho/route.ts",
  "app/panel/investigacion/seguimiento/page.tsx",
  "app/panel/investigacion/seguimiento/actions.ts",
  "app/panel/investigacion/seguimiento/[id]/page.tsx",
  "app/api/ml/despachos/etiquetas/route.ts",
  "app/panel/publicar/page.tsx",
  "app/panel/publicar/actions.ts",
  // Publicar en Falabella: mismo permiso que publicar (inventario.consultar / crear).
  "app/panel/publicar/falabella-actions.ts",
  // «Crear con IA» (PR1, textos): mismo permiso que publicar (inventario/crear).
  "app/panel/publicar/ia/actions.ts",
  // «Generar con IA» (PR2, imágenes): mismo permiso que publicar.
  "app/panel/publicar/ia/imagenes/actions.ts",
  "app/panel/publicar/[id]/page.tsx",
  // Parte 3 ("importadores + permalink + fotos Cloudinary + botón
  // extensión") — buscarImportacionPorSkuAction/buscarImportacionPorLinkAction
  // piden "inventario","consultar": solo TRAEN datos para precargar el
  // formulario, nunca publican nada por su cuenta.
  "app/panel/publicar/importadores/actions.ts",
  // ADENDO UX de Publicar — mismo permiso que crear el producto en sí
  // ("inventario","crear"): estas 3 solo AYUDAN a elegir categoría/
  // atributos, nunca publican nada.
  "app/api/ml/publicar/categorias/buscar/route.ts",
  "app/api/ml/publicar/categorias/calentar/route.ts",
  "app/api/ml/publicar/categorias/arbol/route.ts",
  "app/api/ml/publicar/caracteristicas/route.ts",
  // Parte 3, punto C — sube una foto (de la PC o una URL de Canva ya
  // validada) a Cloudinary; mismo permiso que crear el producto en sí.
  "app/api/ml/publicar/fotos/route.ts",
  // Historial de Publicar — detalle in-place, botón "Ver estado real":
  // solo LEE el status actual de un ítem ya publicado, nunca publica
  // ni cambia nada; mismo permiso que ver el historial en sí.
  "app/api/ml/publicar/estado-item/route.ts",
  // Barra de avance del historial: solo LEE estado/hechos/total de UNA
  // publicación; mismo permiso que ver el historial.
  "app/api/ml/publicar/estado-publicacion/route.ts",
  "app/api/ml/callback/route.ts",
  "app/api/ml/conectar/route.ts",
  // Tarea "Publicar — conectar Canva" — cada usuario conecta SU propia
  // cuenta de Canva (OAuth+PKCE, mismo patrón que /api/ml/conectar y
  // /api/ml/callback); mismo permiso que ya exige GaleriaFotos.tsx
  // ("inventario","crear") — es parte del mismo flujo de Publicar, no
  // de Configuración (un Auxiliar/Operador puede publicar sin tener el
  // módulo "configuracion").
  "app/api/canva/conectar/route.ts",
  "app/api/canva/callback/route.ts",
  "app/api/canva/desconectar/route.ts",
  "app/api/canva/estado/route.ts",
  "app/api/canva/exportar-diseno/route.ts",
  // Issue #422 (Bloque 1) — conector OAuth de Mercado Pago, mismo permiso
  // que conectar Mercado Libre ("configuracion","crear").
  "app/api/mp/conectar/route.ts",
  "app/api/mp/callback/route.ts",
  "app/panel/publicidad/page.tsx",
  "app/panel/publicidad/actions.ts",
  // Rama feat-promociones — módulo nuevo "promociones"
  // (consultar/aprobar/ejecutar, lib/roles-plantillas.ts). "consultar"
  // para lo que solo LEE (buscar, el polling del trabajo, candidatos,
  // historial); "aprobar" para decidir el lote y editar las reglas de
  // una cuenta (ejecutar() mismo que decide, de una, también dentro
  // del handler, si quien llama además tiene "ejecutar").
  "app/api/ml/promociones/buscar/route.ts",
  "app/api/ml/promociones/trabajo/[jobId]/route.ts",
  "app/api/ml/promociones/candidatos/route.ts",
  "app/api/ml/promociones/reglas/route.ts",
  "app/api/ml/promociones/acciones/route.ts",
  // MED 7 (review de Pablo) — paso separado de "ejecutar": requiere
  // su propio requierePermiso("promociones","ejecutar"), nunca el
  // mismo "aprobar" que exige el POST combinado de arriba.
  "app/api/ml/promociones/acciones/ejecutar/route.ts",
  // Rama fix-promociones-aprobadas-participando, punto 3 — "Participando".
  // GET exige "consultar" (mismo criterio que .../candidatos); el POST
  // de salir exige "ejecutar" (escribe de verdad en Mercado Libre, un
  // DELETE real — mismo nivel que .../acciones/ejecutar, nunca "aprobar").
  "app/api/ml/promociones/participando/route.ts",
  "app/api/ml/promociones/participando/salir/route.ts",
  // Review de Pablo (PR #304) — count(*) real para "Lanzar aprobadas a
  // Mercado Libre (N)": mismo permiso de solo lectura que el resto de
  // lo que solo CONSULTA (buscar/trabajo/candidatos/historial).
  "app/api/ml/promociones/acciones/pendientes-lanzar/route.ts",
  "app/api/ml/promociones/historial/route.ts",
  "app/panel/promociones/page.tsx",
  // Tarea "Promociones real" (Refs #295) — lista por publicación, con
  // estado real leído en vivo. GET exige "consultar" (solo lee de
  // Mercado Libre, nunca escribe); los dos POST escriben de verdad
  // contra Mercado Libre (participar/modificar y el lote de reglas) —
  // mismo nivel que .../participando/salir, "ejecutar", nunca "aprobar"
  // (esta pantalla ya no tiene cola de aprobación separada).
  // PR 2 (feat-promociones-reglas-texto) — «Reglas adicionales».
  // interpretar: "aprobar" (no escribe nada, pero gasta la IA de la
  // empresa); GET: "consultar"; PUT: "aprobar" (guarda las reglas de la
  // cuenta, solo con confirmado:true).
  "app/api/ml/promociones/reglas-adicionales/interpretar/route.ts",
  "app/api/ml/promociones/reglas-adicionales/route.ts",
  "app/api/ml/promociones/publicaciones/route.ts",
  "app/api/ml/promociones/publicaciones/participar/route.ts",
  "app/api/ml/promociones/publicaciones/reglas-aplicar/route.ts",
  // "Conexión de IA" vive bajo el módulo "configuracion" que ya
  // existe (consultar/modificar) — nunca un permiso nuevo solo para
  // esto.
  "app/api/configuracion/ia-conexion/route.ts",
  // Conectar IA (Administración): consultar = GET y la página; modificar
  // = crear, editar, borrar, principal, módulos y probar.
  "app/api/configuracion/ia-conexion/[id]/route.ts",
  "app/api/configuracion/ia-conexion/[id]/principal/route.ts",
  "app/api/configuracion/ia-conexion/[id]/modulos/route.ts",
  "app/api/configuracion/ia-conexion/[id]/probar/route.ts",
  "app/api/configuracion/ia-conexion/modelos/route.ts",
  "app/panel/conectar-ia/page.tsx",
  // «Buscar por foto» de Investigación — mismo permiso que la página
  // (inventario/consultar); las 2 rutas llaman requierePermiso() desde
  // el helper compartido _ayudantes.ts (autorizar) y no leen la imagen
  // ni llaman a la IA sin pasar por él.
  "app/api/investigacion/buscar-por-foto/route.ts",
  "app/api/investigacion/buscar-por-foto/comparar/route.ts",
  "app/panel/configuracion/page.tsx",
]);

// Tarea 1.11 — eje de autorización APARTE: "¿esta cuenta es
// superadmin?" (plataforma entera, no un módulo de una empresa). Toda
// ruta bajo /superadmin tiene que llamar requiereSesionSuperadmin(), nunca
// requierePermiso() — son preguntas distintas.
const RUTAS_SUPERADMIN = new Set([
  "app/superadmin/(panel)/page.tsx",
  "app/superadmin/(panel)/metricas/page.tsx",
  "app/superadmin/(panel)/conexiones/page.tsx",
  "app/superadmin/(panel)/procesos/page.tsx",
  "app/superadmin/(panel)/anuncios/page.tsx",
  "app/superadmin/(panel)/anuncios/actions.ts",
  // Consejo Zilonix, Agentes y Oficina (5-dic): todo exige sesión de superadmin.
  "app/superadmin/(panel)/agentes/page.tsx",
  "app/superadmin/(panel)/agentes/actions.ts",
  "app/superadmin/(panel)/agentes/nuevo/page.tsx",
  "app/superadmin/(panel)/agentes/[id]/page.tsx",
  "app/superadmin/(panel)/agentes/claves/page.tsx",
  "app/superadmin/(panel)/consejo/page.tsx",
  "app/superadmin/(panel)/consejo/actions.ts",
  "app/superadmin/(panel)/consejo/[id]/page.tsx",
  "app/superadmin/(panel)/oficina/page.tsx",
  "app/superadmin/(panel)/ia-consumo/page.tsx",
  "app/superadmin/(panel)/ia-consumo/actions.ts",
  "app/superadmin/soporte-imagen/[ticketId]/[archivo]/route.ts",
  "app/superadmin/(panel)/empresas/page.tsx",
  "app/superadmin/(panel)/equipo/page.tsx",
  "app/superadmin/(panel)/auditoria/page.tsx",
  "app/superadmin/(panel)/configuracion/page.tsx",
  "app/superadmin/(panel)/[empresaId]/page.tsx",
  "app/superadmin/(panel)/[empresaId]/actions.ts",
  // Foro (14-nov) — moderar: esconder/mostrar publicaciones.
  "app/superadmin/(panel)/foro/page.tsx",
  "app/superadmin/(panel)/foro/actions.ts",
  // Bodegas 3PL (PR login-bodega-domiciliario) — alta, invitar admin, suspender.
  "app/superadmin/(panel)/bodegas/page.tsx",
  "app/superadmin/(panel)/bodegas/actions.ts",
  "app/superadmin/(panel)/bodegas/[bodegaId]/page.tsx",
  // Issue #623 parte 2 — soporte: el superadmin atiende tickets.
  "app/superadmin/(panel)/soporte/page.tsx",
  "app/superadmin/(panel)/soporte/actions.ts",
  "app/superadmin/(panel)/soporte/[ticketId]/page.tsx",
]);

// PR login-bodega-domiciliario — eje de autorización PROPIO de las
// bodegas 3PL: "¿esta persona es miembro activo de una bodega activa con
// el rol que pide esta pantalla?" Toda página y acción de /bodega y
// /domiciliario llama accesoBodega() (lib/bodega/contexto.ts), nunca
// requierePermiso() (empresa de vendedor) ni requiereSesionSuperadmin().
const RUTAS_BODEGA = new Set([
  "app/bodega/(panel)/page.tsx",
  "app/bodega/(panel)/domiciliarios/page.tsx",
  "app/bodega/(panel)/recepcion/page.tsx",
  "app/bodega/(panel)/recepcion/actions.ts",
  "app/bodega/(panel)/inventario/page.tsx",
  "app/bodega/(panel)/despachos/page.tsx",
  "app/bodega/(panel)/despachos/actions.ts",
  "app/bodega/(panel)/invitar/page.tsx",
  "app/bodega/(panel)/invitar/actions.ts",
  "app/bodega/(panel)/invitar/listo/page.tsx",
  "app/bodega/(panel)/personas/page.tsx",
  "app/bodega/(panel)/personas/actions.ts",
  "app/bodega/(panel)/permisos/page.tsx",
  "app/bodega/(panel)/configuracion/page.tsx",
  "app/bodega/(panel)/configuracion/actions.ts",
  "app/bodega/(panel)/sedes/page.tsx",
  "app/bodega/(panel)/sedes/actions.ts",
  "app/domiciliario/(panel)/page.tsx",
  "app/domiciliario/(panel)/entregas/page.tsx",
  "app/domiciliario/(panel)/entregas/actions.ts",
]);

// Rutas exentas, cada una con el motivo real por el que no necesita
// preguntar "¿puede [acción] en [módulo]?".
const RUTAS_EXENTAS: Record<string, string> = {
  "app/api/entregas/[entregaId]/foto/route.ts":
    "el permiso real (requierePermiso('ventas','consultar')) vive en responderFotoDeEmpresa (lib/entregas/responderFoto.ts), llamado ANTES de buscar la foto con RLS de la empresa (Domi-3)",
  "app/api/entregas/novedades/[novedadId]/foto/route.ts":
    "el permiso real (requierePermiso('ventas','consultar')) vive en responderFotoDeEmpresa (lib/entregas/responderFoto.ts), llamado ANTES de buscar la foto con RLS de la empresa (Domi-4)",
  "app/panel/preguntas/reclamos/[cuentaId]/[reclamoId]/page.tsx": "solo redirige los enlaces viejos a /panel/posventa/reclamos/... (que sí exige sesión y ventas.consultar); no lee ningún dato",
  "app/page.tsx": "solo lista las empresas propias del usuario para decidir a dónde mandarlo, no lee datos de negocio de ninguna empresa",
  "app/panel/actions.ts": "cambiar la empresa activa ya se revalida contra las membresías reales del usuario, no es un permiso por módulo",
  "app/crear-empresa/page.tsx": "cualquier usuario con cuenta puede crear su propia empresa — no hay membresía previa que comprobar",
  "app/crear-empresa/actions.ts": "idem",
  "app/crear-empresa/acciones-terminos.ts": "idem — solo envuelve crearEmpresaAction exigiendo la casilla de Términos",
  "app/panel/invitar/listo/page.tsx": "solo muestra un token que crearInvitacionAction ya generó, no vuelve a tocar la base",
  "app/invitacion/[token]/page.tsx": "el token en la URL es el permiso real (db/empresa-context.ts) — todavía no hay membresía que comprobar",
  "app/invitacion/[token]/actions.ts": "idem",
  "app/cuenta/[[...cuenta]]/page.tsx": "solo monta <UserProfile/> de Clerk; no lee ninguna tabla propia",
  "app/sign-in/[[...sign-in]]/page.tsx": "solo monta <SignIn/> de Clerk",
  "app/sign-up/[[...sign-up]]/page.tsx": "solo monta <SignUp/> de Clerk",
  "app/superadmin/iniciar-sesion/[[...iniciar-sesion]]/page.tsx": "solo monta <SignIn/> de Clerk (login aparte del superadmin); no lee datos de negocio",
  "app/superadmin/entrar/route.ts": "emite la cookie zx_superadmin SOLO tras repetir todos los chequeos de entrada (evaluarAccesoSuperadmin); sin ellos redirige al login",
  "app/superadmin/actions.ts": "cerrar sesión de superadmin: borra la cookie y la sesión de Clerk; debe funcionar también con la sesión vencida, no lee datos",
  "app/bodega/iniciar-sesion/[[...iniciar-sesion]]/page.tsx": "solo monta <SignIn/> de Clerk (login aparte de la bodega); no lee datos de negocio",
  "app/bodega/registro/[[...registro]]/page.tsx": "solo monta <SignUp/> de Clerk (registro aparte de la bodega); no lee datos de negocio",
  "app/bodega/crear/page.tsx": "exige sesión (redirige al login de bodega) pero no hay membresía previa que comprobar: crea la PROPIA bodega; solo lee si esa persona ya creó una (RLS por app.bodega_usuario_id)",
  "app/bodega/crear/actions.ts": "idem — límite de intentos por persona y por IP, y dbComoAutorregistroBodega (RLS: una bodega por persona, ella como único admin)",
  "app/domiciliario/iniciar-sesion/[[...iniciar-sesion]]/page.tsx": "solo monta <SignIn/> de Clerk (login aparte del domiciliario); no lee datos de negocio",
  "app/domiciliario/registro/[[...registro]]/page.tsx": "solo monta <SignUp/> de Clerk (registro aparte del domiciliario); no lee datos de negocio",
  "app/domiciliario/crear-perfil/page.tsx": "exige sesión de Clerk y solo lee el perfil y las membresías PROPIAS (RLS app.bodega_usuario_id); no hay membresía previa que comprobar",
  "app/domiciliario/crear-perfil/actions.ts": "exige sesión, límite de peticiones por usuario e IP, y escribe solo el perfil propio con dbComoUsuarioBodega (RLS); no hay membresía previa que comprobar",
  "app/invitacion-bodega/[token]/page.tsx": "el token en la URL es el permiso real (db/bodega-context.ts, dbComoInvitacionBodega) — todavía no hay membresía que comprobar",
  "app/invitacion-bodega/[token]/actions.ts": "idem — aceptar valida token vigente y no usado en la base (política miembro3pl_agregar_por_invitacion), con el usuario de la sesión",
  "app/api/version/route.ts": "expone solo el número de versión, nunca datos de ninguna empresa",
  "app/api/extension/config/route.ts":
    "pública a propósito: la extensión la pide sin sesión; solo devuelve interruptores y textos no sensibles (lib/extension/configuracion.ts), nunca datos de una empresa",
  "app/api/salud/route.ts":
    "monitoreo público: solo un select 1 y, cuando exista la cola, números de trabajos — nunca datos de negocio, nombres de empresa, cadenas de conexión ni el error del driver",
  "app/api/ml/webhooks/route.ts":
    "Mercado Libre llama esta ruta directo, sin sesión de usuario — el permiso real es dbComoAvisoWebhook() (db/empresa-context.ts), que solo deja ver la fila de cuentas_ml cuyo user_id coincide con el del aviso, nunca las de otra empresa",
  "app/api/ml/trabajador/route.ts":
    "la llama un cron, sin sesión de usuario — el permiso real es el secreto compartido x-trabajador-secret, y la conexión trabajador_user (db/trabajador-context.ts) solo puede tocar avisos_ml, ninguna otra tabla",
  "app/api/trabajos/seguimiento/route.ts":
    "la llama un cron, sin sesión de usuario (issue #175) — el permiso real es el secreto compartido x-seguimiento-trabajador-secret, y la conexión seguimiento_trabajador_user (db/trabajador-seguimiento-context.ts) solo puede tocar seguimientos_ml, ninguna otra tabla",
  "app/api/trabajos/publicidad/route.ts":
    "la llama un cron, sin sesión de usuario (issue #254) — el permiso real es el secreto compartido x-publicidad-trabajador-secret, y la conexión publicidad_trabajador_user (db/trabajador-publicidad-context.ts) solo puede listar columnas no secretas de cuentas_ml y leer publicidad_sincronizaciones, nunca los tokens",
  "app/api/trabajos/stock/route.ts":
    "la llama un cron, sin sesión de usuario (refs #855) — el permiso real es el secreto compartido x-stock-trabajador-secret, y la conexión stock_trabajador_user (db/trabajador-stock-context.ts) solo puede leer empresa_id y las marcas de espera de sync_stock_ml, nunca tokens ni escribir",
  "app/api/trabajos/falabella/route.ts":
    "la llama un cron, sin sesión de usuario (issue #422) — el permiso real es el secreto compartido x-falabella-trabajador-secret, y la conexión falabella_trabajador_user (db/trabajador-falabella-context.ts) solo puede listar id, empresa_id y desconectada_ts de cuentas_falabella, nunca la API Key",
  "app/panel/sku/importar/actions.ts":
    "el permiso real (requierePermiso('inventario','modificar')) vive en lib/ml/sku-importar.ts (previsualizarImportacionSkus/confirmarImportacionSkus), llamado ANTES de leer o escribir — este archivo solo adapta el formulario a esas dos funciones, nunca toca la base por su cuenta",
  "app/panel/conectar-ml/confirmar-transferencia/actions.ts":
    "el permiso real (requierePermiso('configuracion','crear')) vive en confirmarTransferenciaCuentaMl (lib/ml/transferencia.ts), llamado ANTES de transferir — este archivo solo resuelve usuario/empresa desde las cookies y borra el pendiente, nunca toca cuentas_ml por su cuenta",
  // Parte 2 (página única, estructura de Zilonix OS) — estas dos rutas
  // se retiraron a simples redirects hacia /panel/publicar (con el
  // ancla de la sección): nunca leen ni escriben nada — siguen
  // existiendo solo para no romper un link viejo guardado (el botón de
  // Investigación, un bookmark, una notificación ya mandada).
  "app/panel/sku/crear/page.tsx":
    "se retiró a un simple redirect hacia /panel/sku (el módulo unificado «Crear producto (SKU)», reenviando la query: q, editar, pagina) — nunca lee ni escribe nada, el permiso real se revisa en /panel/sku",
  "app/panel/publicar/nuevo/page.tsx": "se retiró a un simple redirect hacia /panel/publicar#formulario-publicar (reenviando titulo/precio/foto) — nunca lee ni escribe nada, el permiso real se revisa en /panel/publicar",
  // El módulo de Clip se retiró por completo (pedido de Mateo) — el
  // redirect sigue existiendo solo por compatibilidad con un link
  // viejo, nunca lee ni escribe nada.
  "app/panel/publicar/clip/page.tsx": "módulo de Clip retirado; queda solo un redirect hacia /panel/publicar — nunca lee ni escribe nada, el permiso real se revisa en /panel/publicar",
  // «Resumen» de Finanzas retirado (sus cifras ya están en Inicio).
  "app/panel/finanzas/page.tsx": "Resumen de Finanzas retirado; queda solo un redirect hacia /panel/finanzas/ventas — nunca lee ni escribe nada, el permiso real se revisa en /panel/finanzas/ventas",
  // Issue #318 (Ley 1581) — exportar o borrar los datos propios no es
  // un permiso de MÓDULO que un rol pueda dar o quitar (como
  // "inventario.crear"): es un derecho sobre los datos de la propia
  // persona, el mismo para cualquier rol. El candado real es que
  // ninguna de las dos funciones de lib/datos-personales.ts recibe un
  // id de usuario del cliente — SIEMPRE usan el usuario de la sesión
  // real (obtenerOCrearUsuarioActual), nunca el de otra persona.
  "app/panel/mis-datos/page.tsx": "solo resuelve la sesión (redirige a /sign-in si no hay) y renderiza — exportar/borrar son un derecho sobre los datos propios, no un permiso de módulo; el candado real es que lib/datos-personales.ts nunca recibe un id de usuario ajeno",
  "app/panel/mis-datos/actions.ts": "idem — las dos acciones resuelven el usuario con obtenerOCrearUsuarioActual(), nunca con un id que mande el cliente",
  // Tarea feat-portada-pagina-venta — páginas públicas estáticas
  // ("En preparación"), enlazadas desde el pie de la página de venta;
  // no leen ni escriben ninguna tabla.
  "app/terminos/page.tsx": "página estática pública ('En preparación'), no lee ni escribe ninguna tabla",
  "app/privacidad/page.tsx": "página estática pública ('En preparación'), no lee ni escribe ninguna tabla",
  "app/cookies/page.tsx": "página estática pública ('En preparación'), no lee ni escribe ninguna tabla",
  // Foro de la comunidad (14-nov) — compartido entre TODAS las
  // empresas (foro_preguntas/foro_respuestas no tienen empresa_id), así
  // que no hay un módulo de empresa al que pedirle permiso. El candado
  // real es tener al menos una empresa: obtenerContextoPanel() redirige
  // a /crear-empresa en las páginas, y requiereMiembroDeAlgunaEmpresa
  // (lib/foro.ts) en cada escritura, siempre con el usuario de la sesión.
  "app/panel/foro/page.tsx": "foro compartido entre empresas, sin datos de negocio — el candado es obtenerContextoPanel() (exige tener una empresa)",
  "app/panel/foro/[preguntaId]/page.tsx": "idem",
  // Issue #623 — tickets de soporte: los abre y lee cualquier miembro de
  // la empresa activa (no hay módulo "tickets" en los roles). El candado
  // es obtenerContextoPanel() + requiereMiembroActivo (lib/soporte/tickets.ts)
  // y la RLS por empresa_id de tickets_soporte.
  "app/panel/tickets/page.tsx": "tickets de la empresa activa para cualquier miembro — candado: obtenerContextoPanel() + RLS por empresa",
  "app/panel/tickets/[ticketId]/page.tsx": "idem — un ticket de otra empresa da 404 por la RLS",
  "app/panel/tickets/actions.ts": "idem — empresa y usuario salen de la sesión; lib/soporte/tickets.ts exige membresía en cada escritura",
  "app/api/soporte/imagen/[ticketId]/[archivo]/route.ts": "capturas de tickets para cualquier miembro (mismo permiso que los tickets) — candado: requiereMiembroActivo + imagenDeMiTicket (RLS por empresa y la captura tiene que estar en ese ticket, con el prefijo de esa empresa y ese ticket)",
  "app/panel/foro/actions.ts": "idem — cada escritura pasa por requiereMiembroDeAlgunaEmpresa (lib/foro.ts) con el usuario de la sesión",
  "app/api/foro/imagen/route.ts":
    "sube la imagen adjunta del foro (compartido entre empresas, sin datos de negocio) — el candado es requiereMiembroDeAlgunaEmpresa con el usuario de la sesión, más chequeo de origen y freno por usuario",
  // Rama mateo/promociones-visual-prueba — maqueta aislada del
  // rediseño de Promociones para que Débora la revise. Igual criterio
  // que app/panel/mis-datos/page.tsx: solo resuelve sesión (redirige a
  // /sign-in si falta); todos los datos (cuentas, publicaciones, tabla
  // maestra) son fijos en memoria (./datosEjemplo.ts), nunca de
  // Mercado Libre ni de la base — no hay ningún permiso de MÓDULO que
  // pedir porque no hay ninguna tabla de negocio de por medio.
  "app/panel/promociones-prueba/page.tsx": "maqueta de datos de ejemplo fijos en memoria (./datosEjemplo.ts) — no lee ni escribe ninguna tabla, solo resuelve la sesión",
};

// Una directiva "use server" (de archivo o dentro de una función) en su
// propia línea (puede llevar un comentario al final): ese archivo expone
// Server Actions, se llame como se llame.
const PATRON_USE_SERVER = /^\s*["']use server["'];?\s*(\/\/.*|\/\*.*\*\/\s*)?$/m;
// TypeScript y JavaScript: Next acepta los dos.
const EXTENSION_CODIGO = /\.(tsx?|jsx?|mjs)$/;
const EXTENSION_PRUEBA = /\.test\.(tsx?|jsx?|mjs)$/;

function tieneUseServer(nombre: string, ruta: string): boolean {
  return EXTENSION_CODIGO.test(nombre) && !EXTENSION_PRUEBA.test(nombre) && PATRON_USE_SERVER.test(readFileSync(ruta, "utf8"));
}

function listarArchivosDeRuta(dir: string): string[] {
  let resultado: string[] = [];
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) {
      resultado = resultado.concat(listarArchivosDeRuta(ruta));
    } else if (/^(page|route|actions)\.(tsx?|jsx?|mjs)$/.test(nombre) || tieneUseServer(nombre, ruta)) {
      // Hueco visto en #498: un archivo de acciones que no se llama
      // actions.ts quedaba fuera de esta revisión. Ahora entra cualquier
      // archivo con "use server".
      resultado.push(ruta);
    }
  }
  return resultado;
}

// Server Actions fuera de app/ (lib/, components/): también tienen que
// estar clasificadas.
function listarUseServer(dir: string): string[] {
  if (!existsSync(dir)) return [];
  let resultado: string[] = [];
  for (const nombre of readdirSync(dir)) {
    if (nombre === "node_modules") continue;
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) resultado = resultado.concat(listarUseServer(ruta));
    else if (tieneUseServer(nombre, ruta)) resultado.push(ruta);
  }
  return resultado;
}

const archivos = [...listarArchivosDeRuta(APP_DIR), ...listarUseServer(join(RAIZ, "lib")), ...listarUseServer(join(RAIZ, "components"))].map((a) =>
  relative(RAIZ, a).replace(/\\/g, "/")
);

describe("tarea 1.8/1.11 — toda ruta de app/ está clasificada y usa el candado que dice usar", () => {
  for (const relPath of archivos) {
    it(`${relPath} está en RUTAS_PROTEGIDAS, RUTAS_SUPERADMIN, RUTAS_BODEGA o RUTAS_EXENTAS`, () => {
      const clasificada = RUTAS_PROTEGIDAS.has(relPath) || RUTAS_SUPERADMIN.has(relPath) || RUTAS_BODEGA.has(relPath) || relPath in RUTAS_EXENTAS;
      expect(
        clasificada,
        `${relPath} no está clasificada en scripts/verificar-permisos.test.ts — agrégala a RUTAS_PROTEGIDAS (requierePermiso), RUTAS_SUPERADMIN (requiereSuperadmin) o RUTAS_EXENTAS con el motivo real.`
      ).toBe(true);
    });
  }

  for (const relPath of RUTAS_PROTEGIDAS) {
    it(`${relPath} (protegida) llama requierePermiso() de verdad`, () => {
      const contenido = readFileSync(join(RAIZ, relPath), "utf8");
      expect(/requierePermiso\(/.test(contenido), `${relPath} está en RUTAS_PROTEGIDAS pero no llama requierePermiso()`).toBe(true);
    });
  }

  for (const relPath of RUTAS_SUPERADMIN) {
    it(`${relPath} (superadmin) llama requiereSesionSuperadmin() de verdad`, () => {
      const contenido = readFileSync(join(RAIZ, relPath), "utf8");
      expect(/requiereSesionSuperadmin\(/.test(contenido), `${relPath} está en RUTAS_SUPERADMIN pero no llama requiereSesionSuperadmin()`).toBe(true);
    });
  }

  for (const relPath of RUTAS_BODEGA) {
    it(`${relPath} (bodega) llama accesoBodega() de verdad`, () => {
      const contenido = readFileSync(join(RAIZ, relPath), "utf8");
      expect(/accesoBodega\(/.test(contenido), `${relPath} está en RUTAS_BODEGA pero no llama accesoBodega()`).toBe(true);
    });
  }

  it("ninguna ruta listada (protegida, superadmin o exenta) quedó de un archivo que ya no existe", () => {
    const vigentes = new Set(archivos);
    for (const ruta of [...RUTAS_PROTEGIDAS, ...RUTAS_SUPERADMIN, ...RUTAS_BODEGA, ...Object.keys(RUTAS_EXENTAS)]) {
      expect(vigentes.has(ruta), `${ruta} está listada pero el archivo ya no existe — bórrala de scripts/verificar-permisos.test.ts`).toBe(true);
    }
  });
});

// Fix real (2026-10-21) — RUTAS_EXENTAS (exenta del permiso de MÓDULO,
// requierePermiso) y esRutaPublica de lib/rutas-publicas.ts (exenta de
// la SESIÓN de Clerk en el middleware) responden preguntas distintas:
// app/panel/actions.ts está exenta de permiso de módulo (cambiar de
// empresa se revalida contra las membresías reales) pero sí exige
// sesión, así que forzar que las dos listas coincidan completas estaría
// mal. /panel en sí ya no es el ejemplo: app/panel/page.tsx está en
// RUTAS_PROTEGIDAS y llama requierePermiso. La incoherencia real que
// causó el bug del 21/10 fue más angosta: una ruta de MÁQUINA (nadie
// navega ahí con sesión — un webhook, un cron) exenta de permiso de
// módulo tiene que estar TAMBIÉN en esRutaPublica sin excepción; si no,
// el middleware la protege con auth.protect() igual, y una máquina sin
// sesión se cuelga 30s contra el handshake de Clerk (ver
// lib/rutas-publicas.ts para el diagnóstico completo).
//
// Set EXPLÍCITO, no adivinado por texto — antes esto buscaba la
// substring "sin sesión de usuario" dentro del motivo de RUTAS_EXENTAS,
// que funcionaba solo porque esos dos motivos ya decían esa frase por
// casualidad. Un motivo nuevo redactado distinto (ej. "sin sesión,
// llamada por un cron") habría dejado una ruta de máquina real sin
// detectar, en silencio.
const RUTAS_DE_MAQUINA: Record<string, string> = {
  "app/api/ml/webhooks/route.ts": "/api/ml/webhooks",
  "app/api/ml/trabajador/route.ts": "/api/ml/trabajador",
  "app/api/salud/route.ts": "/api/salud",
  "app/api/extension/config/route.ts": "/api/extension/config",
  "app/api/trabajos/seguimiento/route.ts": "/api/trabajos/seguimiento",
  "app/api/trabajos/publicidad/route.ts": "/api/trabajos/publicidad",
  "app/api/trabajos/stock/route.ts": "/api/trabajos/stock",
  "app/api/trabajos/falabella/route.ts": "/api/trabajos/falabella",
};

// La única ruta pública en el middleware que NO está exenta de
// permisos de módulo: sigue en RUTAS_PROTEGIDAS (sí llama
// requierePermiso dentro de su propio handler) porque sí hay una
// persona real detrás con sesión de Clerk — solo deja de depender del
// auth.protect() del middleware para evitar el mismo bug de rewrite
// colgado. Ver lib/rutas-publicas.ts para la decisión completa.
const PUBLICAS_CON_AUTENTICACION_PROPIA: Record<string, string> = {
  "app/api/ml/callback/route.ts":
    'pública en el middleware (la abre el navegador al volver del OAuth de Mercado Libre, con o sin las cabeceras que dispararían el bug del rewrite) pero sigue protegida de verdad dentro de su propio handler: state+PKCE (lib/ml/pkce-cookie.ts) contra CSRF, sesión real de Clerk (redirige a /sign-in si falta) y requierePermiso("configuracion","crear") antes de guardar nada — por eso además sigue en RUTAS_PROTEGIDAS, no en RUTAS_EXENTAS.',
  "app/api/canva/callback/route.ts":
    'mismo motivo exacto que app/api/ml/callback/route.ts, mismo mecanismo (lib/canva/pkce-cookie.ts) — la abre el navegador al volver del OAuth de Canva; sigue protegida dentro de su propio handler: state+PKCE, sesión real de Clerk y requierePermiso("inventario","crear") antes de guardar nada.',
  "app/api/mp/callback/route.ts":
    'mismo motivo que app/api/ml/callback/route.ts — la abre el navegador al volver del OAuth de Mercado Pago; sigue protegida dentro de su propio handler: state de un solo uso (lib/mp/state-cookie.ts, comparado con timingSafeEqual) contra CSRF, sesión real de Clerk y requierePermiso("configuracion","crear") antes de guardar nada.',
};

describe("fix middleware (2026-10-21) — coherencia entre RUTAS_EXENTAS, RUTAS_DE_MAQUINA y lib/rutas-publicas.ts", () => {
  for (const [relPath, url] of Object.entries(RUTAS_DE_MAQUINA)) {
    it(`${relPath} (ruta de máquina) está exenta de permiso de módulo y es pública en el middleware`, () => {
      expect(relPath in RUTAS_EXENTAS, `${relPath} está en RUTAS_DE_MAQUINA pero no en RUTAS_EXENTAS — una ruta de máquina real sigue sin necesitar requierePermiso().`).toBe(true);
      expect(
        esRutaPublica(new NextRequest(`https://verificar-permisos.test${url}`)),
        `${relPath} (${url}) está en RUTAS_DE_MAQUINA pero NO es pública en lib/rutas-publicas.ts — el middleware la protegería con auth.protect() igual, que fue justo el bug real del 21/10 (se cuelga 30s y responde 500).`
      ).toBe(true);
    });
  }

  it("toda ruta de RUTAS_DE_MAQUINA sigue existiendo en RUTAS_EXENTAS", () => {
    for (const relPath of Object.keys(RUTAS_DE_MAQUINA)) {
      expect(relPath in RUTAS_EXENTAS, `${relPath} ya no está en RUTAS_EXENTAS — bórrala de RUTAS_DE_MAQUINA en esta prueba.`).toBe(true);
    }
  });

  // Dirección inversa: toda URL pública bajo /api tiene que
  // corresponder a una ruta ya clasificada (RUTAS_EXENTAS o
  // PUBLICAS_CON_AUTENTICACION_PROPIA) — nunca a un patrón abierto. Las
  // rutas públicas de páginas (/, /sign-in(.*), /invitacion(.*)...) no
  // entran acá a propósito: esas sí pueden traer comodines reales
  // (ej. "/sign-in(.*)" cubre las subrutas de Clerk), es solo bajo
  // /api donde un comodín sería peligroso (dejaría pública cualquier
  // ruta de negocio que empiece con ese prefijo).
  for (const patron of PATRONES_RUTAS_PUBLICAS) {
    if (!patron.startsWith("/api")) continue;
    it(`"${patron}" (pública bajo /api) es una URL exacta y corresponde a una ruta clasificada`, () => {
      expect(/[()*+?]/.test(patron), `"${patron}" es pública bajo /api y contiene un comodín — una ruta de máquina tiene que declararse como una URL exacta, nunca como un patrón abierto.`).toBe(false);

      const relPath = `app${patron}/route.ts`;
      const clasificada = relPath in RUTAS_EXENTAS || relPath in PUBLICAS_CON_AUTENTICACION_PROPIA;
      expect(
        clasificada,
        `"${patron}" es pública bajo /api pero "${relPath}" no está en RUTAS_EXENTAS ni en PUBLICAS_CON_AUTENTICACION_PROPIA — toda ruta pública de /api tiene que decir con qué se autentica de verdad.`
      ).toBe(true);
    });
  }

  it("toda ruta de PUBLICAS_CON_AUTENTICACION_PROPIA sigue existiendo como archivo real", () => {
    for (const relPath of Object.keys(PUBLICAS_CON_AUTENTICACION_PROPIA)) {
      expect(archivos.includes(relPath), `${relPath} está en PUBLICAS_CON_AUTENTICACION_PROPIA pero el archivo ya no existe — bórrala de esta prueba.`).toBe(true);
    }
  });
});

describe("Server Actions con cualquier nombre", () => {
  it("reconoce la directiva de archivo y la de función, con comillas simples o dobles", () => {
    expect(PATRON_USE_SERVER.test('"use server";\n\nexport async function a() {}')).toBe(true);
    expect(PATRON_USE_SERVER.test("export async function a() {\n  'use server'\n}")).toBe(true);
    expect(PATRON_USE_SERVER.test('// usa "use server" en un comentario\nconst x = 1;')).toBe(false);
    expect(PATRON_USE_SERVER.test('"use client";')).toBe(false);
  });

  it("reconoce la directiva con un comentario en la misma línea", () => {
    expect(PATRON_USE_SERVER.test('"use server"; // acciones de bodega\nexport async function a() {}')).toBe(true);
    expect(PATRON_USE_SERVER.test("'use server' /* acciones */\nexport async function a() {}")).toBe(true);
    expect(PATRON_USE_SERVER.test('const x = "use server"; // no es directiva')).toBe(false);
  });

  it('un archivo con "use server" que no se llama actions.ts igual queda en la revisión', () => {
    const dir = mkdtempSync(join(tmpdir(), "zx-use-server-"));
    try {
      mkdirSync(join(dir, "modulo"));
      writeFileSync(join(dir, "modulo", "imagenesActions.ts"), '"use server";\nexport async function x() {}\n');
      writeFileSync(join(dir, "modulo", "ayuda.ts"), "export const y = 1;\n");
      writeFileSync(join(dir, "modulo", "algo.test.ts"), '"use server";\n');
      writeFileSync(join(dir, "modulo", "legado.js"), '"use server"; // acciones viejas\nexport async function z() {}\n');
      writeFileSync(join(dir, "modulo", "otro.mjs"), "'use server'\nexport async function w() {}\n");
      writeFileSync(join(dir, "modulo", "algo.test.js"), '"use server";\n');
      writeFileSync(join(dir, "modulo", "page.jsx"), "export default function P() { return null; }\n");
      const vistos = listarArchivosDeRuta(dir)
        .map((a) => relative(dir, a).split("\\").join("/"))
        .sort();
      expect(vistos).toEqual(["modulo/imagenesActions.ts", "modulo/legado.js", "modulo/otro.mjs", "modulo/page.jsx"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
