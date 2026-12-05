-- Tarea 1.3 — seguridad por fila (RLS). Script REPETIBLE, corrido a
-- mano (no es una migración de Drizzle) porque crea un usuario de base
-- de datos con contraseña — un secreto que nunca debe quedar en un
-- archivo versionado en git. Se puede volver a correr completo sin
-- romper nada si ya se corrió antes (tarea 1.6: así es como se trae una
-- base ya armada al día con una política nueva, sin tener que acordarse
-- de borrar a mano la política vieja).
--
-- Cómo correrlo: con el túnel privado abierto (railway connect Postgres
-- --tunnel-only), conectarse con psql a la URL que imprime el túnel y
-- pegar este script completo, DESPUÉS de reemplazar
-- 'PONE_ACA_UNA_CONTRASEÑA_REAL' y 'PONE_ACA_OTRA_CONTRASEÑA_REAL' (tarea
-- 1.11, abajo) por contraseñas reales, DISTINTAS entre sí, elegidas por
-- quien lo corre (nunca por Claude Code). Si el usuario ya existe (porque
-- ya se corrió antes), esa contraseña nueva no se usa para nada — se
-- salta la creación y sigue derecho con los permisos y las políticas.

-- 1) Usuario de base de datos restringido — el que usa la app para
-- TODO el tráfico normal (no el superusuario que da Railway en
-- DATABASE_URL, que puede saltarse cualquier política de RLS).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user WITH LOGIN PASSWORD 'PONE_ACA_UNA_CONTRASEÑA_REAL';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  empresas, usuarios, roles, membresias, permisos_rol, invitaciones, accesos_temporales, cuentas_ml, avisos_ml,
  cuentas_falabella, pedidos_falabella, publicaciones_falabella,
  -- Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — listados importados con GetProducts.
  listados_falabella,
  -- Constelación de En vivo (1-dic-2026) — historial de estados de Falabella.
  pedidos_falabella_eventos,
  -- Issue #422 (Bloque 1) — conector OAuth de Mercado Pago.
  cuentas_mp,
  pedidos, publicaciones, importaciones_ml, skus, kit_componentes, pedido_eventos, despachos_ml, productos_ml,
  -- Issue #128 — variaciones de una publicación de ML con su SKU (se
  -- reemplazan completas en cada lectura: por eso DELETE).
  publicaciones_variaciones,
  seguimientos_ml, seguimiento_fotos, seguimiento_alertas,
  titulares, configuracion_finanzas, metas_mensuales,
  -- Inicio «En vivo» (29-nov) — meta de ventas del día.
  metas_ventas_dia,
  publicidad_anunciantes, publicidad_campanas, publicidad_anuncios, publicidad_metricas_diarias, publicidad_costos_item, publicidad_sincronizaciones,
  publicidad_campanas_cambios
  TO app_user;
-- Issue #127 (Z-FIN-05) — terceros sin DELETE: un tercero se desactiva,
-- nunca se borra.
GRANT SELECT, INSERT, UPDATE ON terceros TO app_user;
-- costos_sku sí tiene DELETE (rama sharel/maestra-eliminar-sku): un
-- comercio puede quitar de la maestra un SKU que no usa. Solo lo borra
-- lib/costos-sku.ts (eliminarCostoSku), que antes comprueba que no
-- tenga ventas, publicaciones ni sea base de un combo; las ventas ya
-- congeladas guardan su propio costo y no dependen de esta fila.
GRANT SELECT, INSERT, UPDATE, DELETE ON costos_sku TO app_user;
-- Issue #422 (fase 6, Disponible) — sin DELETE: una cuenta solo se
-- desactiva (UPDATE de activa, nada más) y un saldo nunca se edita ni
-- se borra; corregir es registrar otro con su fecha de corte.
GRANT SELECT, INSERT ON cuentas_disponible, saldos_disponible TO app_user;
GRANT UPDATE (activa) ON cuentas_disponible TO app_user;
-- Issue #422 (por cobrar) — foto de pagos de Mercado Pago sin liberar:
-- se reemplaza completa en cada sincronización (DELETE + INSERT), nunca
-- se edita fila por fila.
GRANT SELECT, INSERT, DELETE ON pagos_mp_por_cobrar TO app_user;
-- Issue #129 (Z-FIN-07) — ventas: sin DELETE. La cabecera y las
-- líneas solo se borran en cascada con su pedido. Una corrección no se
-- edita ni se borra: el único UPDATE permitido es anularla
-- (anulada_ts), y la política de abajo no deja des-anularla.
GRANT SELECT, INSERT, UPDATE ON pedidos_finanzas, pedido_items TO app_user;
GRANT SELECT, INSERT ON ventas_correcciones TO app_user;
GRANT UPDATE (anulada_ts) ON ventas_correcciones TO app_user;
-- Issue #280 (WMS Fase 1) — nada de inventario se borra: una bodega se
-- desactiva, un saldo cambia solo por un movimiento y el kardex es de
-- solo inserción (ni UPDATE ni DELETE: la historia no se reescribe).
-- Una recepción tampoco se edita: si llegó mal, se corrige con un
-- ajuste, que queda en el kardex.
GRANT SELECT, INSERT, UPDATE ON bodegas, stock_bodega, ordenes_compra, orden_compra_items,
  configuracion_inventario, sync_stock_ml, alertas_ultima_unidad TO app_user;
GRANT SELECT, INSERT ON kardex_movimientos, recepciones, recepcion_items TO app_user;
-- Productos → Devoluciones (28-nov): se crea, se recibe o se anula; nunca
-- se borra (la recepción ya movió el kardex).
GRANT SELECT, INSERT, UPDATE ON devoluciones_inventario TO app_user;
REVOKE DELETE ON devoluciones_inventario FROM app_user;
-- Proyección de inventarios: reglas y días de entrega editables por la
-- empresa. Se editan (UPDATE) pero no se borran: sin fila vale el
-- valor por defecto.
GRANT SELECT, INSERT, UPDATE ON proyeccion_configuracion, proyeccion_sku TO app_user;
REVOKE UPDATE, DELETE ON kardex_movimientos, recepciones, recepcion_items FROM app_user;
-- Issue #125 (Z-FIN-03) — auditoria queda de solo inserción para
-- app_user: puede dejar el rastro y leer el de su empresa, no
-- reescribirlo ni borrarlo. REVOKE porque este script es repetible:
-- sacar la tabla de la lista de arriba no le quita un GRANT que ya
-- se había corrido en staging o producción. La pregunta 8 del
-- borrador (el issue la pone como condición) no aparece resuelta en
-- docs/ ni en los issues enlazados — en #124 "pregunta 8" es la de
-- los roles, ya contestada, y no habla de este GRANT. Se aplica igual
-- porque es criterio de aceptación de #125; queda pendiente de
-- confirmación de Sharel/Mateo.
GRANT SELECT, INSERT ON auditoria TO app_user;
REVOKE UPDATE, DELETE ON auditoria FROM app_user;
-- Rama feat-promociones — promociones_candidatos es un snapshot que se
-- UPSERTea (nunca se borra fila por fila, siempre ON CONFLICT DO
-- UPDATE); promociones_acciones es historial/auditoría, solo se agrega
-- y se actualiza su propio estado, nunca se borra. ia_conexiones sí
-- necesita DELETE real: desconectar la IA de una empresa es una acción
-- legítima de un clic, sin ningún motivo para guardar la fila vieja.
GRANT SELECT, INSERT, UPDATE ON promociones_reglas, promociones_candidatos, promociones_acciones TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ia_conexiones TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ia_conexion_modulos TO app_user;
-- Publicar → «Crear con IA» (PR2): historial de imágenes por empresa.
-- Sin DELETE: el historial no se borra (decisión de la tarea, aprobada
-- por Mateo el 19-nov-2026).
GRANT SELECT, INSERT, UPDATE ON publicaciones_ia_trabajos TO app_user;
GRANT SELECT, INSERT, UPDATE ON publicaciones_ia_imagenes TO app_user;
-- Optimización → bitácora (migración 0035, aprobada por Mateo): notas a
-- mano y revisión de cada cambio. Sin DELETE: es un historial.
GRANT SELECT, INSERT, UPDATE ON optimizacion_notas TO app_user;
GRANT SELECT, INSERT, UPDATE ON optimizacion_revisiones TO app_user;
-- Competidores leídos con la extensión (migración 0055). Sin DELETE: cada lectura reemplaza la anterior.
GRANT SELECT, INSERT, UPDATE ON optimizacion_competidores_ext TO app_user;
-- Issue #422 (fase 4 de Finanzas, migraciones 0037-0038) — gastos
-- externos y sus categorías. Sin DELETE: una categoría se desactiva y un
-- gasto se corrige editándolo (cada cambio queda en auditoria).
GRANT SELECT, INSERT, UPDATE ON categorias_gasto, gastos TO app_user;
-- Por pagar automático (28-nov, migración 0064) — pagos a terceros de lo
-- que deben las ventas. Solo SELECT e INSERT: un pago es historia, no se
-- edita ni se borra (cada uno queda en auditoria).
GRANT SELECT, INSERT ON pagos_terceros_ventas TO app_user;
REVOKE UPDATE, DELETE ON pagos_terceros_ventas FROM app_user;
-- Tarea "Publicar — conectar Canva" — a diferencia de ia_conexiones,
-- desconectar Canva NUNCA borra la fila (decisión explícita de
-- Pablo/Mateo: queda desconectada_ts como histórico, los tokens se
-- limpian con UPDATE, no con DELETE) — por eso sin DELETE acá.
GRANT SELECT, INSERT, UPDATE ON canva_conexiones TO app_user;
-- Notificaciones de venta nueva (28-nov): cada persona guarda y borra la
-- suscripción de su propio navegador.
GRANT SELECT, INSERT, UPDATE, DELETE ON suscripciones_push TO app_user;
-- Issue #422 (conciliación Falabella) — los movimientos del reporte de
-- transacciones se UPSERTean al reimportar (solo cambian estado de pago
-- y estado de cuenta) y nunca se borran: sin DELETE.
GRANT SELECT, INSERT, UPDATE ON movimientos_marketplace TO app_user;
-- Foro de la comunidad (14-nov) — compartido entre TODAS las empresas
-- por diseño (sin empresa_id ni política por empresa, igual que
-- usuarios). Desde /panel solo se lee y se publica: nadie edita ni
-- borra lo de otro, ni lo propio. REVOKE porque el script es repetible.
GRANT SELECT, INSERT ON foro_preguntas, foro_respuestas TO app_user;
REVOKE UPDATE, DELETE ON foro_preguntas, foro_respuestas FROM app_user;
-- No hay GRANT de secuencias a propósito: todas las tablas usan uuid()
-- con defaultRandom() como llave primaria, no hay ninguna columna
-- "serial" en el esquema — no existe ninguna secuencia que otorgar.

-- 1b) Tarea 1.11 (decisión D8) — segundo usuario de base, aparte y más
-- limitado: el panel superadmin NUNCA se conecta con app_user. Solo
-- lectura de lo agregado (nunca INSERT/UPDATE/DELETE de datos de una
-- empresa) + permiso de ESCRIBIR su propio rastro en auditoria (nunca
-- de leerlo de vuelta — ver detalle con permiso queda registrado, pero
-- el superadmin no puede revisar ni borrar ese registro él mismo).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'superadmin_user') THEN
    CREATE ROLE superadmin_user WITH LOGIN PASSWORD 'PONE_ACA_OTRA_CONTRASEÑA_REAL';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO superadmin_user;
GRANT USAGE ON SCHEMA public TO superadmin_user;
GRANT SELECT ON empresas, membresias, roles, usuarios, accesos_temporales TO superadmin_user;
GRANT INSERT ON auditoria TO superadmin_user;
-- PR B (Empresas y planes) — plan/estado/suspensión/notas son de Zilonix,
-- no de la empresa: UPDATE por columna, solo para superadmin_user. app_user
-- conserva UPDATE únicamente sobre nombre y nit (REVOKE de tabla primero:
-- un REVOKE por columna no le quita un GRANT que se dio sobre la tabla
-- entera). Script repetible: ambos pasos son idempotentes.
REVOKE UPDATE ON empresas FROM app_user;
GRANT UPDATE (nombre, nit) ON empresas TO app_user;
GRANT UPDATE (plan, estado, suspendida_motivo, suspendida_ts, notas_internas) ON empresas TO superadmin_user;
-- Foro (14-nov) — moderar es esconder, nunca borrar ni reescribir: el
-- superadmin solo puede marcar oculta_ts/oculta_por. El foro no es
-- dato de negocio de ninguna empresa, así que verlo no rompe D8.
GRANT SELECT ON foro_preguntas, foro_respuestas TO superadmin_user;
GRANT UPDATE (oculta_ts, oculta_por) ON foro_preguntas, foro_respuestas TO superadmin_user;

-- 1c) Tarea 2.4 — tercer usuario de base, el más limitado de los tres:
-- el trabajador de cola necesita ver avisos de CUALQUIER empresa (no
-- sabe de antemano cuál hasta leer la fila) y marcarlos procesados,
-- pero nunca tiene que tocar ninguna otra tabla de negocio.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'trabajador_user') THEN
    CREATE ROLE trabajador_user WITH LOGIN PASSWORD 'PONE_ACA_UNA_TERCERA_CONTRASEÑA_REAL';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO trabajador_user;
GRANT USAGE ON SCHEMA public TO trabajador_user;
GRANT SELECT, UPDATE ON avisos_ml TO trabajador_user;

-- 1d) Issue #175 — cuarto usuario de base, mismo criterio que
-- trabajador_user (1c): la revisión diaria de seguimientos necesita
-- ver seguimientos_ml de CUALQUIER empresa (no sabe de antemano cuál
-- hasta leer la fila), pero nunca tiene que tocar cuentas_ml,
-- seguimiento_fotos ni seguimiento_alertas directamente — esas
-- escrituras de negocio pasan por dbComoEmpresa()/app_user una vez que
-- ya se sabe a qué empresa pertenece el seguimiento (mismo patrón
-- exacto que procesarUnAviso() en lib/ml/trabajador.ts, que tampoco usa
-- trabajador_user para nada más que avisos_ml).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'seguimiento_trabajador_user') THEN
    CREATE ROLE seguimiento_trabajador_user WITH LOGIN PASSWORD 'PONE_ACA_UNA_CUARTA_CONTRASEÑA_REAL';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO seguimiento_trabajador_user;
GRANT USAGE ON SCHEMA public TO seguimiento_trabajador_user;
-- Mínimo privilegio real: SELECT de la fila completa (necesita ver
-- tipo/recurso_ml/ml_id_externo para saber qué revisar), pero el único
-- UPDATE que de verdad hace falta es marcar ultima_revision_ts — un
-- GRANT de columna, no de la fila completa, para que ni un bug ni una
-- consulta armada a mano con esta conexión pueda tocar nombre,
-- es_competidor, eliminado_ts ni ninguna otra columna de negocio.
GRANT SELECT ON seguimientos_ml TO seguimiento_trabajador_user;
GRANT UPDATE (ultima_revision_ts) ON seguimientos_ml TO seguimiento_trabajador_user;

-- 1e) Issue #254 — quinto usuario de base. El nombre es exacto:
-- publicidad_trabajador_user. Lo crea Mateo a mano, después del merge,
-- al correr este script contra el Postgres del ambiente (el deploy no
-- lo crea). La contraseña la elige él al reemplazar el placeholder;
-- nunca queda en el repo. Después carga DATABASE_URL_PUBLICIDAD en
-- Railway. El cron de Product Ads
-- lista las cuentas conectadas de CUALQUIER empresa (no
-- sabe de antemano cuál) sin poder leer ni escribir tokens. El token
-- y todas las escrituras de publicidad pasan por dbComoEmpresa()/
-- app_user cuando ya se sabe la empresa. Las columnas del GRANT son
-- exactamente las que usa el SELECT de lib/trabajos/sincronizarPublicidad.ts
-- (id, empresa_id, desconectada_ts, creado_ts). La última sincronización
-- sale de publicidad_sincronizaciones, que sí se lee entera. Sumar una
-- columna de cuentas_ml a esa consulta sin sumarla acá hace fallar el
-- cron con permission denied.
-- publicidad_sincronizaciones sí se puede leer entera: es la bitácora
-- técnica (estado, rango, texto corto de error). Nunca trae el token.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'publicidad_trabajador_user') THEN
    CREATE ROLE publicidad_trabajador_user WITH LOGIN PASSWORD 'PONE_ACA_UNA_QUINTA_CONTRASEÑA_REAL';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO publicidad_trabajador_user;
GRANT USAGE ON SCHEMA public TO publicidad_trabajador_user;
GRANT SELECT (id, empresa_id, desconectada_ts, creado_ts) ON cuentas_ml TO publicidad_trabajador_user;
GRANT SELECT ON publicidad_sincronizaciones TO publicidad_trabajador_user;

-- 1g) Refs #855 — séptimo usuario de base: stock_trabajador_user. Lo crea
-- Mateo a mano, una vez en staging y otra en producción, al correr este
-- script (el deploy no lo crea; CAMBIAR_EN_RAILWAY es un marcador, nunca
-- una contraseña). Después carga DATABASE_URL_STOCK en Railway. El cron de
-- stock a Mercado Libre solo necesita saber QUÉ empresas tienen SKU
-- pendientes (empresa_id y pendiente_desde_ts / proximo_intento_ts de
-- sync_stock_ml): nada de tokens, nada de escrituras. Todo lo demás pasa por
-- dbComoEmpresa()/app_user cuando ya se sabe la empresa. Sumar una columna al
-- SELECT de lib/trabajos/sincronizarStockMlProgramada.ts sin sumarla acá da
-- permission denied. No lee `empresas`: la suspensión se revisa con
-- empresaEstaSuspendida() ya con la empresa en mano.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'stock_trabajador_user') THEN
    CREATE ROLE stock_trabajador_user WITH LOGIN PASSWORD 'CAMBIAR_EN_RAILWAY';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO stock_trabajador_user;
GRANT USAGE ON SCHEMA public TO stock_trabajador_user;
GRANT SELECT (empresa_id, pendiente_desde_ts, proximo_intento_ts) ON sync_stock_ml TO stock_trabajador_user;
DROP POLICY IF EXISTS stock_trabajador_lee_pendientes ON sync_stock_ml;
CREATE POLICY stock_trabajador_lee_pendientes ON sync_stock_ml FOR SELECT TO stock_trabajador_user USING (true);

-- 1f) Issue #422 — sexto usuario de base: falabella_trabajador_user.
-- Lo crea Mateo a mano al correr este script contra el Postgres del
-- ambiente (el deploy no lo crea). CAMBIAR_EN_RAILWAY es un marcador,
-- nunca una contraseña: se reemplaza al correrlo y el valor real no
-- queda en el repo. Después se carga DATABASE_URL_FALABELLA en Railway.
-- El cron de pedidos Falabella solo enumera las cuentas conectadas de
-- CUALQUIER empresa: id, empresa_id y desconectada_ts. Nada de
-- user_id, api_key_cifrada ni escrituras. Credenciales, pedidos y
-- auditoría pasan por dbComoEmpresa()/app_user cuando ya se sabe la
-- empresa. Sumar una columna al SELECT de
-- lib/trabajos/sincronizarFalabella.ts sin sumarla acá da permission denied.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'falabella_trabajador_user') THEN
    CREATE ROLE falabella_trabajador_user WITH LOGIN PASSWORD 'CAMBIAR_EN_RAILWAY';
  END IF;
END $$;
GRANT CONNECT ON DATABASE railway TO falabella_trabajador_user;
GRANT USAGE ON SCHEMA public TO falabella_trabajador_user;
GRANT SELECT (id, empresa_id, desconectada_ts) ON cuentas_falabella TO falabella_trabajador_user;

-- 2) Seguridad por fila — se activa por tabla, y se FUERZA también para
-- el dueño de la tabla (sin el FORCE, el dueño de la tabla se salta la
-- política igual que un superusuario, que es justo el agujero que
-- queremos cerrar).
ALTER TABLE empresas ENABLE ROW LEVEL SECURITY;
ALTER TABLE empresas FORCE ROW LEVEL SECURITY;
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
ALTER TABLE membresias ENABLE ROW LEVEL SECURITY;
ALTER TABLE membresias FORCE ROW LEVEL SECURITY;
ALTER TABLE permisos_rol ENABLE ROW LEVEL SECURITY;
ALTER TABLE permisos_rol FORCE ROW LEVEL SECURITY;
ALTER TABLE invitaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitaciones FORCE ROW LEVEL SECURITY;
ALTER TABLE auditoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE auditoria FORCE ROW LEVEL SECURITY;
-- Issue #125 — mismas tres tablas nuevas. Sin FORCE, el dueño de la
-- tabla se salta la política igual que un superusuario.
ALTER TABLE titulares ENABLE ROW LEVEL SECURITY;
ALTER TABLE titulares FORCE ROW LEVEL SECURITY;
ALTER TABLE configuracion_finanzas ENABLE ROW LEVEL SECURITY;
ALTER TABLE configuracion_finanzas FORCE ROW LEVEL SECURITY;
ALTER TABLE metas_mensuales ENABLE ROW LEVEL SECURITY;
ALTER TABLE metas_mensuales FORCE ROW LEVEL SECURITY;
ALTER TABLE metas_ventas_dia ENABLE ROW LEVEL SECURITY;
ALTER TABLE metas_ventas_dia FORCE ROW LEVEL SECURITY;
-- Issue #127.
ALTER TABLE terceros ENABLE ROW LEVEL SECURITY;
ALTER TABLE terceros FORCE ROW LEVEL SECURITY;
ALTER TABLE costos_sku ENABLE ROW LEVEL SECURITY;
ALTER TABLE costos_sku FORCE ROW LEVEL SECURITY;
-- Issue #422 (fase 6, Disponible).
ALTER TABLE cuentas_disponible ENABLE ROW LEVEL SECURITY;
ALTER TABLE cuentas_disponible FORCE ROW LEVEL SECURITY;
ALTER TABLE saldos_disponible ENABLE ROW LEVEL SECURITY;
ALTER TABLE saldos_disponible FORCE ROW LEVEL SECURITY;
-- Issue #129.
ALTER TABLE pedidos_finanzas ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos_finanzas FORCE ROW LEVEL SECURITY;
ALTER TABLE pedido_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_items FORCE ROW LEVEL SECURITY;
ALTER TABLE ventas_correcciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE ventas_correcciones FORCE ROW LEVEL SECURITY;
-- Issue #280.
ALTER TABLE bodegas ENABLE ROW LEVEL SECURITY;
ALTER TABLE bodegas FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_bodega ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_bodega FORCE ROW LEVEL SECURITY;
ALTER TABLE kardex_movimientos ENABLE ROW LEVEL SECURITY;
ALTER TABLE kardex_movimientos FORCE ROW LEVEL SECURITY;
ALTER TABLE ordenes_compra ENABLE ROW LEVEL SECURITY;
ALTER TABLE ordenes_compra FORCE ROW LEVEL SECURITY;
ALTER TABLE orden_compra_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE orden_compra_items FORCE ROW LEVEL SECURITY;
ALTER TABLE devoluciones_inventario ENABLE ROW LEVEL SECURITY;
ALTER TABLE devoluciones_inventario FORCE ROW LEVEL SECURITY;
ALTER TABLE recepciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE recepciones FORCE ROW LEVEL SECURITY;
ALTER TABLE recepcion_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE recepcion_items FORCE ROW LEVEL SECURITY;
ALTER TABLE configuracion_inventario ENABLE ROW LEVEL SECURITY;
ALTER TABLE configuracion_inventario FORCE ROW LEVEL SECURITY;
ALTER TABLE proyeccion_configuracion ENABLE ROW LEVEL SECURITY;
ALTER TABLE proyeccion_configuracion FORCE ROW LEVEL SECURITY;
ALTER TABLE proyeccion_sku ENABLE ROW LEVEL SECURITY;
ALTER TABLE proyeccion_sku FORCE ROW LEVEL SECURITY;
ALTER TABLE sync_stock_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_stock_ml FORCE ROW LEVEL SECURITY;
ALTER TABLE alertas_ultima_unidad ENABLE ROW LEVEL SECURITY;
ALTER TABLE alertas_ultima_unidad FORCE ROW LEVEL SECURITY;
-- Rama feat-promociones.
ALTER TABLE promociones_reglas ENABLE ROW LEVEL SECURITY;
ALTER TABLE promociones_reglas FORCE ROW LEVEL SECURITY;
ALTER TABLE promociones_candidatos ENABLE ROW LEVEL SECURITY;
ALTER TABLE promociones_candidatos FORCE ROW LEVEL SECURITY;
ALTER TABLE promociones_acciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE promociones_acciones FORCE ROW LEVEL SECURITY;
ALTER TABLE ia_conexiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE ia_conexiones FORCE ROW LEVEL SECURITY;
ALTER TABLE ia_conexion_modulos ENABLE ROW LEVEL SECURITY;
ALTER TABLE ia_conexion_modulos FORCE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_ia_trabajos ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_ia_trabajos FORCE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_ia_imagenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_ia_imagenes FORCE ROW LEVEL SECURITY;
ALTER TABLE optimizacion_notas ENABLE ROW LEVEL SECURITY;
ALTER TABLE optimizacion_notas FORCE ROW LEVEL SECURITY;
ALTER TABLE optimizacion_revisiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE optimizacion_revisiones FORCE ROW LEVEL SECURITY;
ALTER TABLE optimizacion_competidores_ext ENABLE ROW LEVEL SECURITY;
ALTER TABLE optimizacion_competidores_ext FORCE ROW LEVEL SECURITY;
ALTER TABLE categorias_gasto ENABLE ROW LEVEL SECURITY;
ALTER TABLE categorias_gasto FORCE ROW LEVEL SECURITY;
ALTER TABLE gastos ENABLE ROW LEVEL SECURITY;
ALTER TABLE gastos FORCE ROW LEVEL SECURITY;
ALTER TABLE pagos_terceros_ventas ENABLE ROW LEVEL SECURITY;
ALTER TABLE pagos_terceros_ventas FORCE ROW LEVEL SECURITY;
ALTER TABLE canva_conexiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE canva_conexiones FORCE ROW LEVEL SECURITY;
ALTER TABLE suscripciones_push ENABLE ROW LEVEL SECURITY;
ALTER TABLE suscripciones_push FORCE ROW LEVEL SECURITY;
ALTER TABLE accesos_temporales ENABLE ROW LEVEL SECURITY;
ALTER TABLE accesos_temporales FORCE ROW LEVEL SECURITY;
ALTER TABLE cuentas_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE cuentas_ml FORCE ROW LEVEL SECURITY;
-- Conector Falabella (15/11) — mismo criterio simple que cuentas_ml/pedidos,
-- sin las políticas de transferencia/webhook (no hay OAuth ni aviso
-- entrante que resolver, es un primer corte más chico).
ALTER TABLE cuentas_falabella ENABLE ROW LEVEL SECURITY;
ALTER TABLE cuentas_falabella FORCE ROW LEVEL SECURITY;
ALTER TABLE pedidos_falabella ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos_falabella FORCE ROW LEVEL SECURITY;
ALTER TABLE pedidos_falabella_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos_falabella_eventos FORCE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_falabella ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_falabella FORCE ROW LEVEL SECURITY;
-- Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — mismo patrón que pedidos_falabella.
ALTER TABLE listados_falabella ENABLE ROW LEVEL SECURITY;
ALTER TABLE listados_falabella FORCE ROW LEVEL SECURITY;
-- Issue #422 (Bloque 1) — conector OAuth de Mercado Pago, mismo criterio
-- simple que cuentas_falabella.
ALTER TABLE cuentas_mp ENABLE ROW LEVEL SECURITY;
ALTER TABLE cuentas_mp FORCE ROW LEVEL SECURITY;
ALTER TABLE pagos_mp_por_cobrar ENABLE ROW LEVEL SECURITY;
ALTER TABLE pagos_mp_por_cobrar FORCE ROW LEVEL SECURITY;
ALTER TABLE movimientos_marketplace ENABLE ROW LEVEL SECURITY;
ALTER TABLE movimientos_marketplace FORCE ROW LEVEL SECURITY;
ALTER TABLE avisos_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE avisos_ml FORCE ROW LEVEL SECURITY;
ALTER TABLE pedidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos FORCE ROW LEVEL SECURITY;
ALTER TABLE publicaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicaciones FORCE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_variaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicaciones_variaciones FORCE ROW LEVEL SECURITY;
ALTER TABLE importaciones_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE importaciones_ml FORCE ROW LEVEL SECURITY;
ALTER TABLE skus ENABLE ROW LEVEL SECURITY;
ALTER TABLE skus FORCE ROW LEVEL SECURITY;
ALTER TABLE kit_componentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE kit_componentes FORCE ROW LEVEL SECURITY;
ALTER TABLE pedido_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_eventos FORCE ROW LEVEL SECURITY;
ALTER TABLE despachos_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE despachos_ml FORCE ROW LEVEL SECURITY;
ALTER TABLE productos_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE productos_ml FORCE ROW LEVEL SECURITY;
ALTER TABLE seguimientos_ml ENABLE ROW LEVEL SECURITY;
ALTER TABLE seguimientos_ml FORCE ROW LEVEL SECURITY;
ALTER TABLE seguimiento_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE seguimiento_fotos FORCE ROW LEVEL SECURITY;
ALTER TABLE seguimiento_alertas ENABLE ROW LEVEL SECURITY;
ALTER TABLE seguimiento_alertas FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_anunciantes ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_anunciantes FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_campanas ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_campanas FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_anuncios ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_anuncios FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_metricas_diarias ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_metricas_diarias FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_costos_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_costos_item FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_sincronizaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_sincronizaciones FORCE ROW LEVEL SECURITY;
ALTER TABLE publicidad_campanas_cambios ENABLE ROW LEVEL SECURITY;
ALTER TABLE publicidad_campanas_cambios FORCE ROW LEVEL SECURITY;

-- La tabla "usuarios" NO lleva RLS por empresa: una persona puede estar
-- en varias empresas (decisión D2), así que no tiene una sola
-- "empresa dueña". No guarda datos de negocio, solo identidad
-- (email, nombre, vínculo con Clerk) — queda fuera del alcance de esta
-- tarea a propósito.

-- 3) Las políticas en sí. Todas comparan contra una variable de sesión
-- (app.empresa_actual) que la app fija al principio de cada petición
-- con el helper db/empresa-context.ts — si nadie la fija, la comparación
-- falla sola y no se ve ninguna fila (cerrado por defecto).
--
-- DROP POLICY IF EXISTS antes de cada CREATE: para que este script se
-- pueda volver a correr completo cuando una política cambia (como acá
-- abajo, en la tarea 1.6) sin tener que editar a mano la base real
-- primero.

DROP POLICY IF EXISTS aislamiento_empresas ON empresas;
CREATE POLICY aislamiento_empresas ON empresas
  USING (
    id = current_setting('app.empresa_actual', true)::uuid
    -- Tarea 1.6: además de la empresa activa, un usuario siempre ve las
    -- empresas donde tiene membresía — lo necesita el selector de
    -- cambio de empresa para listarlas ANTES de elegir cuál activar.
    -- No es una fuga entre empresas: cada quien solo ve su PROPIA lista
    -- de membresías (política de membresias, debajo), nunca la de otra
    -- persona. NULLIF(...,'') en vez del cast directo: a propósito NO
    -- revienta cuando nadie fijó un usuario (el tráfico normal, que
    -- solo fija empresa_actual) — simplemente no aporta ninguna fila
    -- extra, y la primera mitad de este OR sigue intacta tal cual la
    -- probó la tarea 1.4.
    OR id IN (
      SELECT empresa_id FROM membresias
      WHERE usuario_id = NULLIF(current_setting('app.usuario_actual', true), '')::uuid
    )
  );

-- Issue #181 — la pantalla de confirmación de transferencia necesita
-- mostrar el NOMBRE de la empresa que hoy tiene la cuenta de Mercado
-- Libre ("ya está conectada a la empresa «sawii»"), antes de que quien
-- confirma sea parte de esa empresa. El subselect sobre cuentas_ml
-- queda sujeto, a su vez, a la política cuentas_ml_por_transferencia_leer
-- de arriba (misma variable de sesión) — nunca expone más que la fila
-- puntual que el propio OAuth ya confirmó.
DROP POLICY IF EXISTS empresas_por_transferencia_cuenta_ml ON empresas;
CREATE POLICY empresas_por_transferencia_cuenta_ml ON empresas FOR SELECT
  USING (
    id IN (
      SELECT empresa_id FROM cuentas_ml
      WHERE cuenta_id_externa = current_setting('app.cuenta_ml_transferencia_actual', true)
    )
  );

DROP POLICY IF EXISTS aislamiento_roles ON roles;
CREATE POLICY aislamiento_roles ON roles
  -- empresa_id vacío = plantilla de fábrica, visible para cualquier
  -- empresa (nunca editable por ellas, eso lo controla la capa de
  -- permisos, no esta política).
  USING (empresa_id IS NULL OR empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_membresias ON membresias;
CREATE POLICY aislamiento_membresias ON membresias
  USING (
    empresa_id = current_setting('app.empresa_actual', true)::uuid
    -- Tarea 1.6: un usuario siempre ve sus PROPIAS membresías (en
    -- cualquier empresa) — nunca la membresía de otra persona, salvo
    -- que además coincida con la empresa activa (primera mitad del OR,
    -- sin cambios). Mismo NULLIF que arriba, mismo motivo.
    OR usuario_id = NULLIF(current_setting('app.usuario_actual', true), '')::uuid
  );

DROP POLICY IF EXISTS aislamiento_permisos_rol ON permisos_rol;
CREATE POLICY aislamiento_permisos_rol ON permisos_rol
  -- permisos_rol no tiene empresa_id propio — se resuelve mirando el
  -- rol al que pertenece.
  USING (
    rol_id IN (
      SELECT id FROM roles
      WHERE empresa_id IS NULL OR empresa_id = current_setting('app.empresa_actual', true)::uuid
    )
  );

DROP POLICY IF EXISTS aislamiento_invitaciones ON invitaciones;
CREATE POLICY aislamiento_invitaciones ON invitaciones
  USING (
    empresa_id = current_setting('app.empresa_actual', true)::uuid
    -- Tarea 1.7: quien tiene el token de una invitación puede ver y
    -- aceptar esa fila puntual, sin ser todavía miembro de la empresa
    -- (dbComoInvitacion(), db/empresa-context.ts). `token` es texto, no
    -- uuid — a diferencia de la mitad "usuario_actual" de empresas/
    -- membresias (tarea 1.6), acá NO hace falta NULLIF: comparar contra
    -- '' (lo que devuelve current_setting cuando nadie fijó el token)
    -- nunca revienta, solo da falso, porque nunca es un cast a uuid.
    OR token = current_setting('app.invitacion_token_actual', true)
  );

DROP POLICY IF EXISTS aislamiento_auditoria ON auditoria;
CREATE POLICY aislamiento_auditoria ON auditoria
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #125 — mismo patrón que el resto de las tablas de negocio.
DROP POLICY IF EXISTS aislamiento_titulares ON titulares;
CREATE POLICY aislamiento_titulares ON titulares
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_configuracion_finanzas ON configuracion_finanzas;
CREATE POLICY aislamiento_configuracion_finanzas ON configuracion_finanzas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_metas_mensuales ON metas_mensuales;
CREATE POLICY aislamiento_metas_mensuales ON metas_mensuales
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Inicio «En vivo» (29-nov) — mismo patrón que metas_mensuales.
DROP POLICY IF EXISTS aislamiento_metas_ventas_dia ON metas_ventas_dia;
CREATE POLICY aislamiento_metas_ventas_dia ON metas_ventas_dia
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #127 — mismo patrón: una empresa nunca ve ni toca los
-- proveedores ni la tabla maestra de otra.
DROP POLICY IF EXISTS aislamiento_terceros ON terceros;
CREATE POLICY aislamiento_terceros ON terceros
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_costos_sku ON costos_sku;
CREATE POLICY aislamiento_costos_sku ON costos_sku
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #422 (fase 6) — mismo patrón: una empresa nunca ve ni toca las
-- cuentas ni los saldos de otra.
DROP POLICY IF EXISTS aislamiento_cuentas_disponible ON cuentas_disponible;
CREATE POLICY aislamiento_cuentas_disponible ON cuentas_disponible
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_saldos_disponible ON saldos_disponible;
CREATE POLICY aislamiento_saldos_disponible ON saldos_disponible
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #129 — mismo patrón para la cabecera y las líneas de venta.
DROP POLICY IF EXISTS aislamiento_pedidos_finanzas ON pedidos_finanzas;
CREATE POLICY aislamiento_pedidos_finanzas ON pedidos_finanzas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_pedido_items ON pedido_items;
CREATE POLICY aislamiento_pedido_items ON pedido_items
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- ventas_correcciones: una política por comando. Se inserta activa
-- (sin anulada_ts) y el UPDATE (que el GRANT ya limita a anulada_ts)
-- solo toma una corrección activa y la deja anulada: no se des-anula
-- ni se cambia la fecha de una ya anulada.
DROP POLICY IF EXISTS aislamiento_ventas_correcciones ON ventas_correcciones;
DROP POLICY IF EXISTS ventas_correcciones_ver ON ventas_correcciones;
CREATE POLICY ventas_correcciones_ver ON ventas_correcciones FOR SELECT
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS ventas_correcciones_crear ON ventas_correcciones;
CREATE POLICY ventas_correcciones_crear ON ventas_correcciones FOR INSERT
  WITH CHECK (empresa_id = current_setting('app.empresa_actual', true)::uuid AND anulada_ts IS NULL);
DROP POLICY IF EXISTS ventas_correcciones_anular ON ventas_correcciones;
CREATE POLICY ventas_correcciones_anular ON ventas_correcciones FOR UPDATE
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid AND anulada_ts IS NULL)
  WITH CHECK (empresa_id = current_setting('app.empresa_actual', true)::uuid AND anulada_ts IS NOT NULL);

-- Issue #280 — mismo patrón en las tablas de inventario: una empresa
-- nunca ve ni mueve el stock, el kardex ni las compras de otra. Las
-- FK compuestas (empresa_id, ...) cierran el otro hueco: una fila de A
-- no puede apuntar a una bodega o un SKU de B.
DROP POLICY IF EXISTS aislamiento_bodegas ON bodegas;
CREATE POLICY aislamiento_bodegas ON bodegas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_stock_bodega ON stock_bodega;
CREATE POLICY aislamiento_stock_bodega ON stock_bodega
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_kardex_movimientos ON kardex_movimientos;
CREATE POLICY aislamiento_kardex_movimientos ON kardex_movimientos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_devoluciones_inventario ON devoluciones_inventario;
CREATE POLICY aislamiento_devoluciones_inventario ON devoluciones_inventario
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_ordenes_compra ON ordenes_compra;
CREATE POLICY aislamiento_ordenes_compra ON ordenes_compra
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_orden_compra_items ON orden_compra_items;
CREATE POLICY aislamiento_orden_compra_items ON orden_compra_items
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_recepciones ON recepciones;
CREATE POLICY aislamiento_recepciones ON recepciones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_recepcion_items ON recepcion_items;
CREATE POLICY aislamiento_recepcion_items ON recepcion_items
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_configuracion_inventario ON configuracion_inventario;
CREATE POLICY aislamiento_configuracion_inventario ON configuracion_inventario
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_proyeccion_configuracion ON proyeccion_configuracion;
CREATE POLICY aislamiento_proyeccion_configuracion ON proyeccion_configuracion
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_proyeccion_sku ON proyeccion_sku;
CREATE POLICY aislamiento_proyeccion_sku ON proyeccion_sku
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_sync_stock_ml ON sync_stock_ml;
CREATE POLICY aislamiento_sync_stock_ml ON sync_stock_ml
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_alertas_ultima_unidad ON alertas_ultima_unidad;
CREATE POLICY aislamiento_alertas_ultima_unidad ON alertas_ultima_unidad
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Rama feat-promociones.
DROP POLICY IF EXISTS aislamiento_promociones_reglas ON promociones_reglas;
CREATE POLICY aislamiento_promociones_reglas ON promociones_reglas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_promociones_candidatos ON promociones_candidatos;
CREATE POLICY aislamiento_promociones_candidatos ON promociones_candidatos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_promociones_acciones ON promociones_acciones;
CREATE POLICY aislamiento_promociones_acciones ON promociones_acciones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_ia_conexiones ON ia_conexiones;
CREATE POLICY aislamiento_ia_conexiones ON ia_conexiones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_ia_conexion_modulos ON ia_conexion_modulos;
CREATE POLICY aislamiento_ia_conexion_modulos ON ia_conexion_modulos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Publicar → «Crear con IA» (PR2): cada empresa solo ve su historial.
DROP POLICY IF EXISTS aislamiento_publicaciones_ia_trabajos ON publicaciones_ia_trabajos;
CREATE POLICY aislamiento_publicaciones_ia_trabajos ON publicaciones_ia_trabajos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_publicaciones_ia_imagenes ON publicaciones_ia_imagenes;
CREATE POLICY aislamiento_publicaciones_ia_imagenes ON publicaciones_ia_imagenes
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Optimización → bitácora: cada empresa solo ve sus notas y revisiones.
DROP POLICY IF EXISTS aislamiento_optimizacion_notas ON optimizacion_notas;
CREATE POLICY aislamiento_optimizacion_notas ON optimizacion_notas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_optimizacion_revisiones ON optimizacion_revisiones;
CREATE POLICY aislamiento_optimizacion_revisiones ON optimizacion_revisiones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);
DROP POLICY IF EXISTS aislamiento_optimizacion_competidores_ext ON optimizacion_competidores_ext;
CREATE POLICY aislamiento_optimizacion_competidores_ext ON optimizacion_competidores_ext
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #422 — gastos externos: una empresa nunca ve ni toca los gastos
-- ni las categorías de otra.
DROP POLICY IF EXISTS aislamiento_categorias_gasto ON categorias_gasto;
CREATE POLICY aislamiento_categorias_gasto ON categorias_gasto
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_gastos ON gastos;
CREATE POLICY aislamiento_gastos ON gastos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Por pagar automático (28-nov) — una empresa nunca ve ni registra pagos
-- a terceros de otra.
DROP POLICY IF EXISTS aislamiento_pagos_terceros_ventas ON pagos_terceros_ventas;
CREATE POLICY aislamiento_pagos_terceros_ventas ON pagos_terceros_ventas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Tarea "Publicar — conectar Canva" — a diferencia de TODAS las demás
-- políticas de arriba (que filtran solo por empresa_id), esta filtra
-- por empresa_id Y usuario_id a la vez: una persona de la empresa
-- nunca ve ni usa la conexión de Canva de otra persona de la MISMA
-- empresa, aunque comparta rol o permisos (pedido explícito — el link
-- de "Compartir" de un diseño de Canva es personal). Requiere el
-- contexto nuevo dbComoEmpresaYUsuario (db/empresa-context.ts), que
-- fija los dos current_setting reales a la vez — dbComoEmpresa() solo
-- fija empresa_actual, así que con ese contexto esta política nunca
-- deja ver ninguna fila (usuario_actual queda sin fijar → NULL).
DROP POLICY IF EXISTS aislamiento_canva_conexiones ON canva_conexiones;
CREATE POLICY aislamiento_canva_conexiones ON canva_conexiones
  USING (
    empresa_id = current_setting('app.empresa_actual', true)::uuid
    AND usuario_id = NULLIF(current_setting('app.usuario_actual', true), '')::uuid
  );

-- Igual que canva_conexiones: una persona nunca ve ni borra la suscripción
-- de otra persona de la misma empresa.
DROP POLICY IF EXISTS aislamiento_suscripciones_push ON suscripciones_push;
CREATE POLICY aislamiento_suscripciones_push ON suscripciones_push
  USING (
    empresa_id = current_setting('app.empresa_actual', true)::uuid
    AND usuario_id = NULLIF(current_setting('app.usuario_actual', true), '')::uuid
  );

DROP POLICY IF EXISTS aislamiento_accesos_temporales ON accesos_temporales;
CREATE POLICY aislamiento_accesos_temporales ON accesos_temporales
  -- Tráfico normal (app_user, Dueño gestionando sus propios accesos
  -- concedidos): mismo patrón que toda tabla de negocio.
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_cuentas_ml ON cuentas_ml;
CREATE POLICY aislamiento_cuentas_ml ON cuentas_ml
  -- Tarea 2.3 — mismo patrón de siempre, nada especial: una empresa
  -- nunca ve ni toca la cuenta de Mercado Libre de otra.
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Tarea 2.4 — un aviso de Mercado Libre llega con el user_id de la
-- cuenta, sin decir a qué empresa de Zilonix pertenece. Política APARTE
-- (FOR SELECT nada más — un webhook nunca debe poder escribir ni
-- borrar cuentas_ml), que expone UNA sola fila: la que coincide con el
-- user_id que mandó Mercado Libre, sin importar de qué empresa sea.
-- Mismo principio que la política de invitaciones por token (tarea
-- 1.7): el dato puntual correcto ES el permiso para verlo, no hace
-- falta ya ser parte de esa empresa.
DROP POLICY IF EXISTS cuentas_ml_por_aviso_webhook ON cuentas_ml;
CREATE POLICY cuentas_ml_por_aviso_webhook ON cuentas_ml FOR SELECT
  USING (cuenta_id_externa = current_setting('app.cuenta_ml_externa_actual', true));

-- Issue #181 — transferir una cuenta ya conectada en OTRA empresa:
-- política APARTE de la de aviso_webhook (trust boundary distinto —
-- este camino sí exige sesión real + requierePermiso('configuracion',
-- 'crear'), un webhook no tiene ninguno de los dos), con su propia
-- variable de sesión (dbComoTransferenciaCuentaMl, db/empresa-context.ts).
-- Mismo principio que siempre: el cuenta_id_externa puntual (que
-- Mercado Libre ya confirmó real en el propio OAuth) ES el permiso
-- para ver/actualizar esa fila nada más, nunca las de otra cuenta.
-- FOR UPDATE sin WITH CHECK explícito: cuenta_id_externa nunca cambia
-- en la transferencia (solo empresa_id, tokens, nickname), así que la
-- fila nueva sigue cumpliendo el mismo USING — comportamiento estándar
-- de Postgres (sin WITH CHECK, se reusa el USING también para la fila
-- resultante).
DROP POLICY IF EXISTS cuentas_ml_por_transferencia_leer ON cuentas_ml;
CREATE POLICY cuentas_ml_por_transferencia_leer ON cuentas_ml FOR SELECT
  USING (cuenta_id_externa = current_setting('app.cuenta_ml_transferencia_actual', true));
DROP POLICY IF EXISTS cuentas_ml_por_transferencia_actualizar ON cuentas_ml;
CREATE POLICY cuentas_ml_por_transferencia_actualizar ON cuentas_ml FOR UPDATE
  USING (cuenta_id_externa = current_setting('app.cuenta_ml_transferencia_actual', true));

DROP POLICY IF EXISTS aislamiento_avisos_ml ON avisos_ml;
CREATE POLICY aislamiento_avisos_ml ON avisos_ml
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_pedidos ON pedidos;
CREATE POLICY aislamiento_pedidos ON pedidos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_cuentas_falabella ON cuentas_falabella;
CREATE POLICY aislamiento_cuentas_falabella ON cuentas_falabella
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicaciones_falabella ON publicaciones_falabella;
CREATE POLICY aislamiento_publicaciones_falabella ON publicaciones_falabella
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_cuentas_mp ON cuentas_mp;
CREATE POLICY aislamiento_cuentas_mp ON cuentas_mp
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_pagos_mp_por_cobrar ON pagos_mp_por_cobrar;
CREATE POLICY aislamiento_pagos_mp_por_cobrar ON pagos_mp_por_cobrar
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_pedidos_falabella ON pedidos_falabella;
CREATE POLICY aislamiento_pedidos_falabella ON pedidos_falabella
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — mismo patrón que pedidos_falabella.
DROP POLICY IF EXISTS aislamiento_listados_falabella ON listados_falabella;
CREATE POLICY aislamiento_listados_falabella ON listados_falabella
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Constelación de En vivo (1-dic-2026) — mismo patrón que pedidos_falabella.
DROP POLICY IF EXISTS aislamiento_pedidos_falabella_eventos ON pedidos_falabella_eventos;
CREATE POLICY aislamiento_pedidos_falabella_eventos ON pedidos_falabella_eventos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_movimientos_marketplace ON movimientos_marketplace;
CREATE POLICY aislamiento_movimientos_marketplace ON movimientos_marketplace
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicaciones ON publicaciones;
CREATE POLICY aislamiento_publicaciones ON publicaciones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_importaciones_ml ON importaciones_ml;
CREATE POLICY aislamiento_importaciones_ml ON importaciones_ml
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_skus ON skus;
CREATE POLICY aislamiento_skus ON skus
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicaciones_variaciones ON publicaciones_variaciones;
CREATE POLICY aislamiento_publicaciones_variaciones ON publicaciones_variaciones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_kit_componentes ON kit_componentes;
CREATE POLICY aislamiento_kit_componentes ON kit_componentes
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_pedido_eventos ON pedido_eventos;
CREATE POLICY aislamiento_pedido_eventos ON pedido_eventos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_despachos_ml ON despachos_ml;
CREATE POLICY aislamiento_despachos_ml ON despachos_ml
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_productos_ml ON productos_ml;
CREATE POLICY aislamiento_productos_ml ON productos_ml
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #175 — mismo patrón de siempre: tráfico normal de app_user,
-- nunca ve ni toca el seguimiento/foto/alerta de otra empresa.
DROP POLICY IF EXISTS aislamiento_seguimientos_ml ON seguimientos_ml;
CREATE POLICY aislamiento_seguimientos_ml ON seguimientos_ml
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_seguimiento_fotos ON seguimiento_fotos;
CREATE POLICY aislamiento_seguimiento_fotos ON seguimiento_fotos
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_seguimiento_alertas ON seguimiento_alertas;
CREATE POLICY aislamiento_seguimiento_alertas ON seguimiento_alertas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Issue #175 — política APARTE, con TO seguimiento_trabajador_user:
-- la revisión diaria ve y marca ultima_revision_ts de CUALQUIER
-- seguimiento, de cualquier empresa (mismo criterio que
-- trabajador_procesa_avisos_ml más arriba) — nunca ninguna otra
-- tabla (ver GRANT, solo seguimientos_ml). No reemplaza la política de
-- arriba, que sigue aplicando igual al tráfico normal de app_user.
DROP POLICY IF EXISTS seguimiento_trabajador_lee_seguimientos_ml ON seguimientos_ml;
CREATE POLICY seguimiento_trabajador_lee_seguimientos_ml ON seguimientos_ml FOR SELECT TO seguimiento_trabajador_user USING (true);
DROP POLICY IF EXISTS seguimiento_trabajador_marca_revision_seguimientos_ml ON seguimientos_ml;
CREATE POLICY seguimiento_trabajador_marca_revision_seguimientos_ml ON seguimientos_ml FOR UPDATE TO seguimiento_trabajador_user USING (true);

-- Issue #254 — app_user solo ve la publicidad de la empresa activa.
DROP POLICY IF EXISTS aislamiento_publicidad_anunciantes ON publicidad_anunciantes;
CREATE POLICY aislamiento_publicidad_anunciantes ON publicidad_anunciantes
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicidad_campanas ON publicidad_campanas;
CREATE POLICY aislamiento_publicidad_campanas ON publicidad_campanas
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicidad_anuncios ON publicidad_anuncios;
CREATE POLICY aislamiento_publicidad_anuncios ON publicidad_anuncios
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicidad_metricas_diarias ON publicidad_metricas_diarias;
CREATE POLICY aislamiento_publicidad_metricas_diarias ON publicidad_metricas_diarias
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicidad_costos_item ON publicidad_costos_item;
CREATE POLICY aislamiento_publicidad_costos_item ON publicidad_costos_item
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicidad_sincronizaciones ON publicidad_sincronizaciones;
CREATE POLICY aislamiento_publicidad_sincronizaciones ON publicidad_sincronizaciones
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

DROP POLICY IF EXISTS aislamiento_publicidad_campanas_cambios ON publicidad_campanas_cambios;
CREATE POLICY aislamiento_publicidad_campanas_cambios ON publicidad_campanas_cambios
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- El cron lista cuentas y la bitácora de cualquier empresa. No
-- reemplaza el aislamiento de app_user: el TO limita estas políticas
-- a publicidad_trabajador_user.
DROP POLICY IF EXISTS publicidad_trabajador_lee_cuentas_ml ON cuentas_ml;
CREATE POLICY publicidad_trabajador_lee_cuentas_ml ON cuentas_ml FOR SELECT TO publicidad_trabajador_user USING (true);
DROP POLICY IF EXISTS publicidad_trabajador_lee_sincronizaciones ON publicidad_sincronizaciones;
CREATE POLICY publicidad_trabajador_lee_sincronizaciones ON publicidad_sincronizaciones FOR SELECT TO publicidad_trabajador_user USING (true);

-- Issue #422 — el cron de pedidos Falabella lista las cuentas de
-- cualquier empresa (solo las columnas del GRANT de 1f). El TO limita
-- la política a falabella_trabajador_user; app_user sigue aislado.
DROP POLICY IF EXISTS falabella_trabajador_lee_cuentas ON cuentas_falabella;
CREATE POLICY falabella_trabajador_lee_cuentas ON cuentas_falabella FOR SELECT TO falabella_trabajador_user USING (true);

-- Tarea 2.4 — política APARTE, con TO trabajador_user: el trabajador de
-- cola ve y marca procesado cualquier aviso pendiente, de cualquier
-- empresa — nunca ninguna otra tabla (ver GRANT más arriba, solo
-- avisos_ml). No reemplaza la política de arriba, que sigue aplicando
-- igual al tráfico normal de app_user.
DROP POLICY IF EXISTS trabajador_procesa_avisos_ml ON avisos_ml;
CREATE POLICY trabajador_procesa_avisos_ml ON avisos_ml FOR SELECT TO trabajador_user USING (true);
DROP POLICY IF EXISTS trabajador_marca_procesado_avisos_ml ON avisos_ml;
CREATE POLICY trabajador_marca_procesado_avisos_ml ON avisos_ml FOR UPDATE TO trabajador_user USING (true);

-- 4) Tarea 1.11 (decisión D8) — políticas de superadmin_user. Son
-- políticas APARTE, con TO superadmin_user: no reemplazan ni debilitan
-- ninguna de arriba (esas siguen aplicando igual a app_user, que nunca
-- las cumple si se conecta como superadmin_user por error, porque
-- jamás fija app.empresa_actual). Con RLS, dos políticas permisivas se
-- combinan con OR — por eso alcanza con agregar la de superadmin_user
-- sin tocar la de app_user.
--
-- A propósito, solo SELECT y solo sobre lo que ya es agregado o es
-- metadato de permiso (no hay ninguna tabla de "comprador final"
-- todavía — llega en Fase 2; cuando llegue, esa tabla NO entra en esta
-- lista hasta que se decida cómo aplica el acceso temporal sobre ella).
DROP POLICY IF EXISTS superadmin_ve_empresas ON empresas;
CREATE POLICY superadmin_ve_empresas ON empresas FOR SELECT TO superadmin_user USING (true);

-- PR B — la única política de UPDATE de superadmin_user; lo que puede
-- tocar lo limita el GRANT por columna de arriba, no esta política.
DROP POLICY IF EXISTS superadmin_edita_empresas ON empresas;
CREATE POLICY superadmin_edita_empresas ON empresas FOR UPDATE TO superadmin_user USING (true);

-- PR B — conteos por empresa para la lista de /superadmin. superadmin_user
-- NO tiene SELECT sobre cuentas_ml, cuentas_falabella ni auditoria (y no
-- se le da): esta función SECURITY DEFINER devuelve SOLO números y una
-- fecha por empresa — nunca una fila de cuenta, de pedido ni de comprador.
-- search_path fijo: sin eso una función SECURITY DEFINER es secuestrable
-- con un objeto del mismo nombre en otro esquema.
CREATE OR REPLACE FUNCTION superadmin_resumen_empresas()
RETURNS TABLE (empresa_id uuid, miembros bigint, cuentas_ml bigint, cuentas_falabella bigint, ultima_actividad timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT e.id,
    (SELECT count(*) FROM membresias m WHERE m.empresa_id = e.id),
    (SELECT count(*) FROM cuentas_ml c WHERE c.empresa_id = e.id AND c.desconectada_ts IS NULL),
    (SELECT count(*) FROM cuentas_falabella f WHERE f.empresa_id = e.id AND f.desconectada_ts IS NULL),
    (SELECT max(a.ts) FROM auditoria a WHERE a.empresa_id = e.id)
  FROM empresas e
$fn$;
REVOKE ALL ON FUNCTION superadmin_resumen_empresas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION superadmin_resumen_empresas() TO superadmin_user;

-- Salud de conexiones (25-nov) para /superadmin/conexiones: mismo patrón
-- que superadmin_resumen_empresas — SOLO conteos por empresa, nunca una
-- fila de cuenta, aviso ni sincronización (decisión D8). Umbrales:
--   ml_sin_renovar: cuenta conectada cuyo token venció hace más de 24 h.
--     Los procesos lo renuevan solos al usarlo (publicidad, avisos), así
--     que si sigue vencido es señal de que la renovación está fallando.
--   avisos_atrasados: avisos de ML sin procesar con más de 1 h.
--   publicidad_con_error: cuentas conectadas cuya ÚLTIMA sincronización
--     de publicidad terminó en 'error'.
CREATE OR REPLACE FUNCTION superadmin_salud_conexiones()
RETURNS TABLE (
  empresa_id uuid,
  ml_conectadas bigint,
  ml_desconectadas bigint,
  ml_sin_renovar bigint,
  avisos_atrasados bigint,
  publicidad_con_error bigint,
  falabella_desconectadas bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT e.id,
    (SELECT count(*) FROM cuentas_ml c WHERE c.empresa_id = e.id AND c.desconectada_ts IS NULL),
    (SELECT count(*) FROM cuentas_ml c WHERE c.empresa_id = e.id AND c.desconectada_ts IS NOT NULL),
    (SELECT count(*) FROM cuentas_ml c WHERE c.empresa_id = e.id AND c.desconectada_ts IS NULL AND c.token_expira_ts < now() - interval '24 hours'),
    (SELECT count(*) FROM avisos_ml a WHERE a.empresa_id = e.id AND a.procesado_ts IS NULL AND a.recibido_ts < now() - interval '1 hour'),
    (SELECT count(*) FROM cuentas_ml c WHERE c.empresa_id = e.id AND c.desconectada_ts IS NULL
       AND (SELECT s.estado FROM publicidad_sincronizaciones s WHERE s.cuenta_ml_id = c.id ORDER BY s.iniciada_ts DESC LIMIT 1) = 'error'),
    (SELECT count(*) FROM cuentas_falabella f WHERE f.empresa_id = e.id AND f.desconectada_ts IS NOT NULL)
  FROM empresas e
$fn$;
REVOKE ALL ON FUNCTION superadmin_salud_conexiones() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION superadmin_salud_conexiones() TO superadmin_user;

-- Auditoría del superadmin (solo lectura en /superadmin/auditoria). superadmin_user
-- no tiene SELECT sobre auditoria: esta función SECURITY DEFINER devuelve solo las
-- filas cuyo autor es una cuenta superadmin, y solo ts/accion/entidad/nombre de
-- empresa/detalle (nunca valor_anterior/valor_nuevo). Límite acotado a 1..200.
CREATE OR REPLACE FUNCTION superadmin_acciones_recientes(limite integer DEFAULT 100)
RETURNS TABLE (ts timestamptz, accion text, entidad text, empresa_nombre text, detalle text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT a.ts, a.accion, a.entidad, coalesce(e.nombre, b.nombre), a.detalle
  FROM auditoria a
  JOIN usuarios u ON u.id = a.usuario_id AND u.es_superadmin
  LEFT JOIN empresas e ON e.id = a.empresa_id
  LEFT JOIN bodegas_3pl b ON b.id = a.bodega_id
  ORDER BY a.ts DESC
  LIMIT greatest(1, least(coalesce(limite, 100), 200))
$fn$;
REVOKE ALL ON FUNCTION superadmin_acciones_recientes(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION superadmin_acciones_recientes(integer) TO superadmin_user;

-- Estado de los procesos (25-nov, migración 0047). ejecuciones_procesos no
-- tiene GRANT para ningún usuario de la app: cada proceso escribe SOLO su
-- propia fila con registrar_ejecucion_proceso() (el usuario de base que
-- llama decide qué proceso puede anotar — trabajador_user nunca puede
-- anotar una corrida de publicidad, ni al revés), y el superadmin la lee
-- con superadmin_estado_procesos(). RLS forzado y sin políticas: aunque un
-- GRANT se colara por error, ninguna fila sería visible.
ALTER TABLE ejecuciones_procesos ENABLE ROW LEVEL SECURITY;
ALTER TABLE ejecuciones_procesos FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ejecuciones_procesos FROM PUBLIC;

-- Guarda 14 días por proceso (avisos corre cada 5 min ≈ 4.000 filas) y
-- borra lo más viejo en la misma llamada, sin cron aparte. session_user
-- (no current_user, que dentro de SECURITY DEFINER es el dueño de la
-- función) es el usuario con el que se conectó el proceso.
CREATE OR REPLACE FUNCTION registrar_ejecucion_proceso(p_proceso text, p_inicio timestamptz, p_ok boolean, p_resumen jsonb, p_error text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  permitido text := CASE session_user
    WHEN 'trabajador_user' THEN 'avisos_ml'
    WHEN 'publicidad_trabajador_user' THEN 'publicidad'
    WHEN 'seguimiento_trabajador_user' THEN 'seguimiento'
  END;
BEGIN
  IF permitido IS NULL OR permitido IS DISTINCT FROM p_proceso THEN
    RAISE EXCEPTION 'El usuario % no puede registrar corridas de %', session_user, p_proceso;
  END IF;
  INSERT INTO ejecuciones_procesos (proceso, inicio_ts, ok, resumen, error)
  VALUES (
    p_proceso,
    p_inicio,
    p_ok,
    CASE WHEN jsonb_typeof(p_resumen) = 'object' THEN p_resumen ELSE '{}'::jsonb END,
    left(p_error, 300)
  );
  DELETE FROM ejecuciones_procesos WHERE proceso = p_proceso AND inicio_ts < now() - interval '14 days';
END
$fn$;
REVOKE ALL ON FUNCTION registrar_ejecucion_proceso(text, timestamptz, boolean, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION registrar_ejecucion_proceso(text, timestamptz, boolean, jsonb, text)
  TO trabajador_user, publicidad_trabajador_user, seguimiento_trabajador_user;

-- Una fila por proceso, aunque nunca haya corrido (ultima_ts NULL).
CREATE OR REPLACE FUNCTION superadmin_estado_procesos()
RETURNS TABLE (
  proceso text,
  ultima_ts timestamptz,
  ultima_ok boolean,
  ultimo_resumen jsonb,
  ultimo_error text,
  ultima_exitosa_ts timestamptz,
  corridas_24h bigint,
  fallidas_24h bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT p.proceso, u.inicio_ts, u.ok, u.resumen, u.error,
    (SELECT max(e.inicio_ts) FROM ejecuciones_procesos e WHERE e.proceso = p.proceso AND e.ok),
    (SELECT count(*) FROM ejecuciones_procesos e WHERE e.proceso = p.proceso AND e.inicio_ts > now() - interval '24 hours'),
    (SELECT count(*) FROM ejecuciones_procesos e WHERE e.proceso = p.proceso AND e.inicio_ts > now() - interval '24 hours' AND NOT e.ok)
  FROM (VALUES ('avisos_ml'), ('publicidad'), ('seguimiento')) AS p(proceso)
  LEFT JOIN LATERAL (
    SELECT e.inicio_ts, e.ok, e.resumen, e.error FROM ejecuciones_procesos e
    WHERE e.proceso = p.proceso ORDER BY e.inicio_ts DESC LIMIT 1
  ) u ON true
$fn$;
REVOKE ALL ON FUNCTION superadmin_estado_procesos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION superadmin_estado_procesos() TO superadmin_user;

-- Cola de avisos de toda la plataforma: solo dos números.
CREATE OR REPLACE FUNCTION superadmin_avisos_en_cola()
RETURNS TABLE (pendientes bigint, atrasados bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT count(*), count(*) FILTER (WHERE recibido_ts < now() - interval '1 hour')
  FROM avisos_ml WHERE procesado_ts IS NULL
$fn$;
REVOKE ALL ON FUNCTION superadmin_avisos_en_cola() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION superadmin_avisos_en_cola() TO superadmin_user;

DROP POLICY IF EXISTS superadmin_ve_membresias ON membresias;
CREATE POLICY superadmin_ve_membresias ON membresias FOR SELECT TO superadmin_user USING (true);

DROP POLICY IF EXISTS superadmin_ve_roles ON roles;
CREATE POLICY superadmin_ve_roles ON roles FOR SELECT TO superadmin_user USING (true);

DROP POLICY IF EXISTS superadmin_ve_accesos_temporales ON accesos_temporales;
CREATE POLICY superadmin_ve_accesos_temporales ON accesos_temporales FOR SELECT TO superadmin_user USING (true);

-- El detalle de quién trabaja en una empresa (usuarios.nombre/email)
-- SÍ exige el acceso temporal de la empresa — pero ese candado vive en
-- la aplicación (lib/superadmin.ts, requiereAccesoTemporal()), no
-- acá: `usuarios` nunca tuvo RLS (tarea 1.3, puede estar en varias
-- empresas) y no le vamos a agregar ahora solo para esto. El límite
-- real que SÍ pone la base es que superadmin_user nunca puede
-- escribir nada de negocio (solo tiene SELECT, nunca INSERT/UPDATE/
-- DELETE en ninguna tabla de empresas) y que cada vista de detalle
-- queda escrita en auditoria sin que superadmin_user pueda editarla
-- ni borrarla después.
DROP POLICY IF EXISTS superadmin_escribe_auditoria ON auditoria;
CREATE POLICY superadmin_escribe_auditoria ON auditoria FOR INSERT TO superadmin_user WITH CHECK (true);

-- Issue #623 (SA-Soporte, migración 0043) — tickets de soporte. La
-- empresa solo ve y abre los suyos; nadie borra nada. app_user solo
-- puede tocar actualizado_ts del ticket (al responder): el estado lo
-- cambia únicamente superadmin_user, y solo estado/actualizado_ts. El
-- superadmin lee el ticket y su conversación — lo que el vendedor
-- escribió a propósito — y ninguna otra tabla de la empresa (D8).
GRANT SELECT, INSERT ON tickets_soporte, mensajes_ticket_soporte TO app_user;
GRANT UPDATE (actualizado_ts) ON tickets_soporte TO app_user;
REVOKE DELETE ON tickets_soporte, mensajes_ticket_soporte FROM app_user;
GRANT SELECT ON tickets_soporte, mensajes_ticket_soporte TO superadmin_user;
GRANT INSERT ON mensajes_ticket_soporte TO superadmin_user;
GRANT UPDATE (estado, actualizado_ts) ON tickets_soporte TO superadmin_user;

ALTER TABLE tickets_soporte ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets_soporte FORCE ROW LEVEL SECURITY;
ALTER TABLE mensajes_ticket_soporte ENABLE ROW LEVEL SECURITY;
ALTER TABLE mensajes_ticket_soporte FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS aislamiento_tickets_soporte ON tickets_soporte;
CREATE POLICY aislamiento_tickets_soporte ON tickets_soporte
  USING (empresa_id = current_setting('app.empresa_actual', true)::uuid);

-- Un ticket nuevo siempre nace abierto, lo mande quien lo mande.
DROP POLICY IF EXISTS tickets_soporte_nace_abierto ON tickets_soporte;
CREATE POLICY tickets_soporte_nace_abierto ON tickets_soporte AS RESTRICTIVE FOR INSERT TO app_user
  WITH CHECK (estado = 'abierto');

-- Sin empresa_id propio: el mensaje se ve si su ticket se ve (la
-- subconsulta ya pasa por la política de tickets_soporte).
DROP POLICY IF EXISTS aislamiento_mensajes_ticket_soporte ON mensajes_ticket_soporte;
CREATE POLICY aislamiento_mensajes_ticket_soporte ON mensajes_ticket_soporte TO app_user
  USING (EXISTS (SELECT 1 FROM tickets_soporte t WHERE t.id = ticket_id));

-- Un mensaje de la empresa nunca se hace pasar por el del superadmin.
DROP POLICY IF EXISTS mensajes_ticket_soporte_no_superadmin ON mensajes_ticket_soporte;
CREATE POLICY mensajes_ticket_soporte_no_superadmin ON mensajes_ticket_soporte AS RESTRICTIVE FOR INSERT TO app_user
  WITH CHECK (es_superadmin = false);

DROP POLICY IF EXISTS sa_tickets_soporte_ver ON tickets_soporte;
CREATE POLICY sa_tickets_soporte_ver ON tickets_soporte FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS sa_tickets_soporte_estado ON tickets_soporte;
CREATE POLICY sa_tickets_soporte_estado ON tickets_soporte FOR UPDATE TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sa_mensajes_ticket_soporte_ver ON mensajes_ticket_soporte;
CREATE POLICY sa_mensajes_ticket_soporte_ver ON mensajes_ticket_soporte FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS sa_mensajes_ticket_soporte_responder ON mensajes_ticket_soporte;
CREATE POLICY sa_mensajes_ticket_soporte_responder ON mensajes_ticket_soporte FOR INSERT TO superadmin_user
  WITH CHECK (es_superadmin = true);

-- ---------------------------------------------------------------------
-- PR login-bodega-domiciliario — bodegas 3PL (operador logístico) y sus
-- domiciliarios. Mundo APARTE de las empresas de vendedores: variables de
-- sesión propias (app.bodega_id, app.bodega_usuario_id,
-- app.bodega_invitacion_token, db/bodega-context.ts) que NINGÚN contexto
-- de vendedor fija, y todas las políticas con NULLIF(...)::uuid: sin la
-- variable no hay filas (nunca un error de cast). En el sentido
-- contrario, db/bodega-context.ts fija app.empresa_actual al UUID
-- centinela: una bodega no lee nada de empresas de vendedores.
-- ---------------------------------------------------------------------
ALTER TABLE bodegas_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE bodegas_3pl FORCE ROW LEVEL SECURITY;
ALTER TABLE miembros_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE miembros_bodega_3pl FORCE ROW LEVEL SECURITY;
ALTER TABLE invitaciones_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitaciones_bodega_3pl FORCE ROW LEVEL SECURITY;

-- app_user: la bodega solo edita nombre y NIT de la suya; estado lo cambia
-- únicamente el superadmin. Un miembro solo cambia rol/activo (nunca a qué
-- bodega ni a qué persona pertenece); nada se borra.
GRANT SELECT ON bodegas_3pl TO app_user;
REVOKE INSERT, DELETE ON bodegas_3pl FROM app_user;
REVOKE UPDATE ON bodegas_3pl FROM app_user;
GRANT UPDATE (nombre, nit) ON bodegas_3pl TO app_user;
GRANT SELECT, INSERT ON miembros_bodega_3pl TO app_user;
REVOKE UPDATE, DELETE ON miembros_bodega_3pl FROM app_user;
GRANT UPDATE (rol, activo) ON miembros_bodega_3pl TO app_user;
GRANT SELECT, INSERT ON invitaciones_bodega_3pl TO app_user;
REVOKE UPDATE, DELETE ON invitaciones_bodega_3pl FROM app_user;
GRANT UPDATE (aceptada_ts) ON invitaciones_bodega_3pl TO app_user;

-- bodegas_3pl: ve la bodega activa y aquellas donde es miembro (el selector).
-- Editar nombre/NIT: solo admin_bodega (app.bodega_rol) de la bodega activa.
DROP POLICY IF EXISTS bodega3pl_ver ON bodegas_3pl;
CREATE POLICY bodega3pl_ver ON bodegas_3pl FOR SELECT TO app_user
  USING (
    id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    OR id IN (
      SELECT bodega_id FROM miembros_bodega_3pl
      WHERE usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
    )
  );
DROP POLICY IF EXISTS bodega3pl_editar ON bodegas_3pl;
CREATE POLICY bodega3pl_editar ON bodegas_3pl FOR UPDATE TO app_user
  USING (
    id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  );

-- miembros_bodega_3pl: ve los de la bodega activa y las filas propias; cambia
-- rol/activo solo dentro de la bodega activa Y solo si la sesión declara
-- app.bodega_rol = 'admin_bodega' (vacío = sin permiso); se agrega UNA fila propia solo
-- con el token de una invitación vigente, de esa bodega y de ese rol.
DROP POLICY IF EXISTS miembro3pl_ver ON miembros_bodega_3pl;
CREATE POLICY miembro3pl_ver ON miembros_bodega_3pl FOR SELECT TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    OR usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
  );
DROP POLICY IF EXISTS miembro3pl_editar ON miembros_bodega_3pl;
CREATE POLICY miembro3pl_editar ON miembros_bodega_3pl FOR UPDATE TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  )
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  );
DROP POLICY IF EXISTS miembro3pl_agregar_por_invitacion ON miembros_bodega_3pl;
CREATE POLICY miembro3pl_agregar_por_invitacion ON miembros_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM invitaciones_bodega_3pl i
      WHERE i.token = current_setting('app.bodega_invitacion_token', true)
        AND i.bodega_id = miembros_bodega_3pl.bodega_id
        AND i.rol = miembros_bodega_3pl.rol
        AND i.aceptada_ts IS NULL
        AND i.expira_ts > now()
    )
  );

-- invitaciones_bodega_3pl: la bodega activa ve las suyas y quien tiene el
-- token ve esa fila; el admin_bodega solo invita operario o domiciliario
-- (admin_bodega lo invita el superadmin); aceptar = marcar aceptada_ts.
DROP POLICY IF EXISTS inv3pl_ver ON invitaciones_bodega_3pl;
CREATE POLICY inv3pl_ver ON invitaciones_bodega_3pl FOR SELECT TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    OR token = current_setting('app.bodega_invitacion_token', true)
  );
DROP POLICY IF EXISTS inv3pl_crear ON invitaciones_bodega_3pl;
CREATE POLICY inv3pl_crear ON invitaciones_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND rol IN ('operario', 'domiciliario')
  );
DROP POLICY IF EXISTS inv3pl_aceptar ON invitaciones_bodega_3pl;
CREATE POLICY inv3pl_aceptar ON invitaciones_bodega_3pl FOR UPDATE TO app_user
  USING (token = current_setting('app.bodega_invitacion_token', true))
  WITH CHECK (token = current_setting('app.bodega_invitacion_token', true));

-- auditoria: las acciones de una bodega llevan bodega_id (empresa_id vacío).
-- Solo se escribe y se lee dentro de la bodega activa; la política de
-- empresas (aislamiento_auditoria) no ve estas filas porque su empresa_id
-- es nulo.
DROP POLICY IF EXISTS auditoria_bodega_escribir ON auditoria;
CREATE POLICY auditoria_bodega_escribir ON auditoria FOR INSERT TO app_user
  WITH CHECK (bodega_id IS NOT NULL AND bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);
DROP POLICY IF EXISTS auditoria_bodega_leer ON auditoria;
CREATE POLICY auditoria_bodega_leer ON auditoria FOR SELECT TO app_user
  USING (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);

-- Autorregistro (Registro-0): una persona crea SU bodega y se vuelve su único
-- admin_bodega. El INSERT exige origen autorregistro, estado activa,
-- creado_por = la persona e id = la bodega fijada por
-- dbComoAutorregistroBodega. No depender de RETURNING (el id se genera en
-- código). Una sola por persona: índice único parcial.
GRANT INSERT ON bodegas_3pl TO app_user;
DROP POLICY IF EXISTS bodega3pl_autorregistro ON bodegas_3pl;
CREATE POLICY bodega3pl_autorregistro ON bodegas_3pl FOR INSERT TO app_user
  WITH CHECK (
    origen = 'autorregistro'
    AND estado = 'activa'
    AND creado_por = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
    AND id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
  );

-- Primer admin de una bodega autorregistrada: solo ella misma, solo admin y
-- solo mientras la bodega no tenga ningún miembro (nadie se hace admin de una
-- bodega ajena ni agrega un segundo admin por esta vía).
-- La comprobación lee bodegas_3pl y miembros_bodega_3pl. Hecha como subconsulta
-- dentro de la política de miembros_bodega_3pl, Postgres detecta recursión
-- infinita (la propia tabla, y bodega3pl_ver que vuelve a miembros). Por eso va
-- en una función SECURITY DEFINER mínima: solo lectura, devuelve un booleano,
-- search_path fijo y sin GRANT a PUBLIC (mismo patrón que las funciones de
-- superadmin_*; el dueño no queda sujeto a las políticas).
CREATE OR REPLACE FUNCTION bodega3pl_autorregistro_sin_miembros(p_bodega uuid, p_usuario uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT EXISTS (
      SELECT 1 FROM bodegas_3pl b
      WHERE b.id = p_bodega AND b.origen = 'autorregistro' AND b.creado_por = p_usuario
    )
    AND NOT EXISTS (SELECT 1 FROM miembros_bodega_3pl m WHERE m.bodega_id = p_bodega)
$fn$;
REVOKE ALL ON FUNCTION bodega3pl_autorregistro_sin_miembros(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bodega3pl_autorregistro_sin_miembros(uuid, uuid) TO app_user;

DROP POLICY IF EXISTS miembro3pl_admin_autorregistro ON miembros_bodega_3pl;
CREATE POLICY miembro3pl_admin_autorregistro ON miembros_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    rol = 'admin_bodega'
    AND usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
    AND bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND bodega3pl_autorregistro_sin_miembros(bodega_id, usuario_id)
  );

-- perfiles_domiciliario: cada persona solo ve, crea y edita (nombre, teléfono,
-- ciudad) SU fila; nada se borra. El superadmin solo cuenta (SELECT).
ALTER TABLE perfiles_domiciliario ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfiles_domiciliario FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON perfiles_domiciliario TO app_user;
REVOKE UPDATE, DELETE ON perfiles_domiciliario FROM app_user;
GRANT UPDATE (nombre, telefono, ciudad) ON perfiles_domiciliario TO app_user;
GRANT SELECT ON perfiles_domiciliario TO superadmin_user;
DROP POLICY IF EXISTS perfil_domiciliario_ver ON perfiles_domiciliario;
CREATE POLICY perfil_domiciliario_ver ON perfiles_domiciliario FOR SELECT TO app_user
  USING (usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid);
DROP POLICY IF EXISTS perfil_domiciliario_crear ON perfiles_domiciliario;
CREATE POLICY perfil_domiciliario_crear ON perfiles_domiciliario FOR INSERT TO app_user
  WITH CHECK (usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid);
DROP POLICY IF EXISTS perfil_domiciliario_editar ON perfiles_domiciliario;
CREATE POLICY perfil_domiciliario_editar ON perfiles_domiciliario FOR UPDATE TO app_user
  USING (usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid);
DROP POLICY IF EXISTS sa_perfil_domiciliario_ver ON perfiles_domiciliario;
CREATE POLICY sa_perfil_domiciliario_ver ON perfiles_domiciliario FOR SELECT TO superadmin_user USING (true);

-- sedes_bodega: varias sedes por bodega. Todos los miembros de la bodega las
-- leen; solo el admin_bodega crea y edita (nombre, dirección, ciudad, activa);
-- nada se borra. El superadmin solo cuenta (SELECT).
ALTER TABLE sedes_bodega ENABLE ROW LEVEL SECURITY;
ALTER TABLE sedes_bodega FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON sedes_bodega TO app_user;
REVOKE UPDATE, DELETE ON sedes_bodega FROM app_user;
GRANT UPDATE (nombre, direccion, ciudad, activa) ON sedes_bodega TO app_user;
GRANT SELECT ON sedes_bodega TO superadmin_user;
DROP POLICY IF EXISTS sede_bodega_ver ON sedes_bodega;
CREATE POLICY sede_bodega_ver ON sedes_bodega FOR SELECT TO app_user
  USING (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);
DROP POLICY IF EXISTS sede_bodega_crear ON sedes_bodega;
CREATE POLICY sede_bodega_crear ON sedes_bodega FOR INSERT TO app_user
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  );
DROP POLICY IF EXISTS sede_bodega_editar ON sedes_bodega;
CREATE POLICY sede_bodega_editar ON sedes_bodega FOR UPDATE TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  )
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'admin_bodega'
  );
DROP POLICY IF EXISTS sa_sede_bodega_ver ON sedes_bodega;
CREATE POLICY sa_sede_bodega_ver ON sedes_bodega FOR SELECT TO superadmin_user USING (true);

-- auditoria del perfil de domiciliario: aún no pertenece a ninguna bodega ni
-- empresa; solo se escribe la propia acción de la persona.
DROP POLICY IF EXISTS auditoria_perfil_domiciliario_escribir ON auditoria;
CREATE POLICY auditoria_perfil_domiciliario_escribir ON auditoria FOR INSERT TO app_user
  WITH CHECK (
    bodega_id IS NULL AND empresa_id IS NULL
    AND entidad = 'perfil_domiciliario'
    AND usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
  );

-- superadmin_user: crea y suspende/reactiva bodegas, ve sus miembros (conteos)
-- e invita SOLO al admin_bodega. No edita miembros ni lee auditoria.
GRANT SELECT, INSERT ON bodegas_3pl TO superadmin_user;
GRANT UPDATE (estado) ON bodegas_3pl TO superadmin_user;
GRANT SELECT ON miembros_bodega_3pl TO superadmin_user;
GRANT SELECT, INSERT ON invitaciones_bodega_3pl TO superadmin_user;
DROP POLICY IF EXISTS sa_bodegas_ver ON bodegas_3pl;
CREATE POLICY sa_bodegas_ver ON bodegas_3pl FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS sa_bodegas_crear ON bodegas_3pl;
CREATE POLICY sa_bodegas_crear ON bodegas_3pl FOR INSERT TO superadmin_user WITH CHECK (true);
DROP POLICY IF EXISTS sa_bodegas_estado ON bodegas_3pl;
CREATE POLICY sa_bodegas_estado ON bodegas_3pl FOR UPDATE TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sa_miembros_bodega_ver ON miembros_bodega_3pl;
CREATE POLICY sa_miembros_bodega_ver ON miembros_bodega_3pl FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS sa_inv_bodega_ver ON invitaciones_bodega_3pl;
CREATE POLICY sa_inv_bodega_ver ON invitaciones_bodega_3pl FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS sa_inv_bodega_crear_admin ON invitaciones_bodega_3pl;
CREATE POLICY sa_inv_bodega_crear_admin ON invitaciones_bodega_3pl FOR INSERT TO superadmin_user WITH CHECK (rol = 'admin_bodega');

-- ---------------------------------------------------------------------
-- Issue #625 (Bodega-1, migración 0044) — bodegas 3PL ligadas a las
-- empresas que atienden, y las tablas de Bodega-2 (recepción e
-- inventario). La bodega ve solo filas con su app.bodega_id; la empresa,
-- solo filas con su app.empresa_actual (NULLIF: sin variable no hay
-- filas, nunca un error de cast). Ligar y pausar solo lo hace el
-- superadmin: app_user no tiene INSERT/UPDATE/DELETE sobre el vínculo.
-- ---------------------------------------------------------------------
ALTER TABLE bodegas_3pl_empresas ENABLE ROW LEVEL SECURITY;
ALTER TABLE bodegas_3pl_empresas FORCE ROW LEVEL SECURITY;
ALTER TABLE recepciones_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE recepciones_bodega_3pl FORCE ROW LEVEL SECURITY;
ALTER TABLE recepcion_items_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE recepcion_items_bodega_3pl FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_bodega_3pl FORCE ROW LEVEL SECURITY;

GRANT SELECT ON bodegas_3pl_empresas TO app_user;
REVOKE INSERT, UPDATE, DELETE ON bodegas_3pl_empresas FROM app_user;
GRANT SELECT, INSERT ON recepciones_bodega_3pl, recepcion_items_bodega_3pl TO app_user;
REVOKE UPDATE, DELETE ON recepciones_bodega_3pl, recepcion_items_bodega_3pl FROM app_user;
GRANT SELECT, INSERT ON stock_bodega_3pl TO app_user;
GRANT UPDATE (cantidad) ON stock_bodega_3pl TO app_user;
REVOKE DELETE ON stock_bodega_3pl FROM app_user;
GRANT SELECT, INSERT ON bodegas_3pl_empresas TO superadmin_user;
GRANT UPDATE (estado) ON bodegas_3pl_empresas TO superadmin_user;

DROP POLICY IF EXISTS vinculo3pl_bodega_ver ON bodegas_3pl_empresas;
CREATE POLICY vinculo3pl_bodega_ver ON bodegas_3pl_empresas FOR SELECT TO app_user
  USING (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);
DROP POLICY IF EXISTS vinculo3pl_empresa_ver ON bodegas_3pl_empresas;
CREATE POLICY vinculo3pl_empresa_ver ON bodegas_3pl_empresas FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);
DROP POLICY IF EXISTS sa_vinculo3pl_ver ON bodegas_3pl_empresas;
CREATE POLICY sa_vinculo3pl_ver ON bodegas_3pl_empresas FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS sa_vinculo3pl_ligar ON bodegas_3pl_empresas;
CREATE POLICY sa_vinculo3pl_ligar ON bodegas_3pl_empresas FOR INSERT TO superadmin_user WITH CHECK (true);
DROP POLICY IF EXISTS sa_vinculo3pl_pausar ON bodegas_3pl_empresas;
CREATE POLICY sa_vinculo3pl_pausar ON bodegas_3pl_empresas FOR UPDATE TO superadmin_user USING (true) WITH CHECK (true);

-- El vendedor ve el nombre de la bodega que lo atiende (solo la ligada) y
-- la bodega ve el nombre de las empresas que atiende (solo las ligadas).
-- Los subselects pasan por las políticas del vínculo, de arriba. La
-- aplicación (lib/bodega/empresas.ts) lee únicamente id y nombre.
DROP POLICY IF EXISTS bodega3pl_ver_empresa_ligada ON bodegas_3pl;
CREATE POLICY bodega3pl_ver_empresa_ligada ON bodegas_3pl FOR SELECT TO app_user
  USING (id IN (SELECT bodega_id FROM bodegas_3pl_empresas WHERE empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid));
DROP POLICY IF EXISTS empresas_ver_por_bodega_ligada ON empresas;
CREATE POLICY empresas_ver_por_bodega_ligada ON empresas FOR SELECT TO app_user
  USING (id IN (SELECT empresa_id FROM bodegas_3pl_empresas WHERE bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid));

-- Recepciones y stock: la bodega las crea y ve solo con su bodega_id y
-- una empresa ligada ACTIVA; la empresa solo las lee.
DROP POLICY IF EXISTS recepcion3pl_bodega_ver ON recepciones_bodega_3pl;
CREATE POLICY recepcion3pl_bodega_ver ON recepciones_bodega_3pl FOR SELECT TO app_user
  USING (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);
DROP POLICY IF EXISTS recepcion3pl_empresa_ver ON recepciones_bodega_3pl;
CREATE POLICY recepcion3pl_empresa_ver ON recepciones_bodega_3pl FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);
DROP POLICY IF EXISTS recepcion3pl_bodega_crear ON recepciones_bodega_3pl;
CREATE POLICY recepcion3pl_bodega_crear ON recepciones_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM bodegas_3pl_empresas v
      WHERE v.bodega_id = recepciones_bodega_3pl.bodega_id
        AND v.empresa_id = recepciones_bodega_3pl.empresa_id
        AND v.estado = 'activa'
    )
  );

-- Sin bodega_id propio: el ítem se ve si su recepción se ve, y solo se
-- agrega a una recepción de la bodega activa.
DROP POLICY IF EXISTS recepcion_item3pl_ver ON recepcion_items_bodega_3pl;
CREATE POLICY recepcion_item3pl_ver ON recepcion_items_bodega_3pl FOR SELECT TO app_user
  USING (EXISTS (SELECT 1 FROM recepciones_bodega_3pl r WHERE r.id = recepcion_id));
DROP POLICY IF EXISTS recepcion_item3pl_crear ON recepcion_items_bodega_3pl;
CREATE POLICY recepcion_item3pl_crear ON recepcion_items_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (EXISTS (
    SELECT 1 FROM recepciones_bodega_3pl r
    WHERE r.id = recepcion_id AND r.bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
  ));

DROP POLICY IF EXISTS stock3pl_bodega_ver ON stock_bodega_3pl;
CREATE POLICY stock3pl_bodega_ver ON stock_bodega_3pl FOR SELECT TO app_user
  USING (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);
DROP POLICY IF EXISTS stock3pl_empresa_ver ON stock_bodega_3pl;
CREATE POLICY stock3pl_empresa_ver ON stock_bodega_3pl FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);
DROP POLICY IF EXISTS stock3pl_bodega_crear ON stock_bodega_3pl;
CREATE POLICY stock3pl_bodega_crear ON stock_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM bodegas_3pl_empresas v
      WHERE v.bodega_id = stock_bodega_3pl.bodega_id AND v.empresa_id = stock_bodega_3pl.empresa_id AND v.estado = 'activa'
    )
  );
DROP POLICY IF EXISTS stock3pl_bodega_editar ON stock_bodega_3pl;
CREATE POLICY stock3pl_bodega_editar ON stock_bodega_3pl FOR UPDATE TO app_user
  USING (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid)
  WITH CHECK (bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid);

-- ---------------------------------------------------------------------
-- Issue #628 (Bodega-3, migración 0046) — despachos de la bodega 3PL.
-- La bodega NO lee pedidos ni despachos_ml (RLS filtra filas, no columnas, y
-- ahí hay precios, comisiones, guía y SLA). Lee solo esta copia mínima que
-- el vendedor llena al enviar el pedido a su bodega: número de pedido, tipo
-- de envío, SKU y cantidad. Nada del comprador.
-- · La empresa crea (hacia una bodega con vínculo ACTIVO, siempre 'pendiente')
--   y lee los suyos.
-- · La bodega lee los de su bodega_id y solo cambia estado/preparado_*:
--   de 'pendiente' a 'preparado', una sola vez (USING exige 'pendiente').
-- · Sin DELETE para nadie. Items: solo se agregan junto a una cabecera
--   pendiente de la empresa.
-- ---------------------------------------------------------------------
ALTER TABLE despachos_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE despachos_bodega_3pl FORCE ROW LEVEL SECURITY;
ALTER TABLE despacho_items_bodega_3pl ENABLE ROW LEVEL SECURITY;
ALTER TABLE despacho_items_bodega_3pl FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON despachos_bodega_3pl, despacho_items_bodega_3pl TO app_user;
REVOKE UPDATE, DELETE ON despachos_bodega_3pl, despacho_items_bodega_3pl FROM app_user;
GRANT UPDATE (estado, preparado_ts, preparado_por) ON despachos_bodega_3pl TO app_user;

DROP POLICY IF EXISTS despacho3pl_bodega_ver ON despachos_bodega_3pl;
CREATE POLICY despacho3pl_bodega_ver ON despachos_bodega_3pl FOR SELECT TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) IN ('admin_bodega', 'operario')
  );
DROP POLICY IF EXISTS despacho3pl_empresa_ver ON despachos_bodega_3pl;
CREATE POLICY despacho3pl_empresa_ver ON despachos_bodega_3pl FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);
DROP POLICY IF EXISTS despacho3pl_empresa_crear ON despachos_bodega_3pl;
CREATE POLICY despacho3pl_empresa_crear ON despachos_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND estado = 'pendiente'
    AND EXISTS (
      SELECT 1 FROM bodegas_3pl_empresas v
      WHERE v.bodega_id = despachos_bodega_3pl.bodega_id
        AND v.empresa_id = despachos_bodega_3pl.empresa_id
        AND v.estado = 'activa'
    )
  );
DROP POLICY IF EXISTS despacho3pl_bodega_preparar ON despachos_bodega_3pl;
CREATE POLICY despacho3pl_bodega_preparar ON despachos_bodega_3pl FOR UPDATE TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) IN ('admin_bodega', 'operario')
    AND estado = 'pendiente'
  )
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) IN ('admin_bodega', 'operario')
    AND estado = 'preparado'
    AND EXISTS (
      SELECT 1 FROM bodegas_3pl_empresas v
      WHERE v.bodega_id = despachos_bodega_3pl.bodega_id
        AND v.empresa_id = despachos_bodega_3pl.empresa_id
        AND v.estado = 'activa'
    )
  );

-- Sin bodega_id propio: el ítem se ve si su cabecera se ve (por bodega o por
-- empresa; el EXISTS pasa por la política de la cabecera, que ya exige rol
-- admin_bodega/operario del lado de la bodega: un domiciliario no ve items), y solo se agrega a una cabecera pendiente de la empresa activa.
DROP POLICY IF EXISTS despacho_item3pl_ver ON despacho_items_bodega_3pl;
CREATE POLICY despacho_item3pl_ver ON despacho_items_bodega_3pl FOR SELECT TO app_user
  USING (EXISTS (SELECT 1 FROM despachos_bodega_3pl d WHERE d.id = despacho_id));
DROP POLICY IF EXISTS despacho_item3pl_crear ON despacho_items_bodega_3pl;
CREATE POLICY despacho_item3pl_crear ON despacho_items_bodega_3pl FOR INSERT TO app_user
  WITH CHECK (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM despachos_bodega_3pl d
      WHERE d.id = despacho_id AND d.empresa_id = despacho_items_bodega_3pl.empresa_id AND d.estado = 'pendiente'
    )
  );

-- ---------------------------------------------------------------------
-- Issue #627 (Domi-1, migración 0045) — entregas del domiciliario.
-- · La empresa ve y crea las suyas (solo hacia una bodega ligada ACTIVA y un
--   domiciliario ACTIVO de esa bodega: se comprueba también en WITH CHECK),
--   cambia o quita el domiciliario solo mientras esté 'asignada'.
-- · La bodega ve las de su bodega_id.
-- · El domiciliario (app.bodega_usuario_id, fijado por dbComoBodega con
--   usuarioId) ve SOLO las suyas (cualquier estado: un UPDATE exige que la
--   fila nueva también pase el SELECT, y así tiene historial) y las cierra
--   mientras estén abiertas.
-- · Los datos de quien recibe viven en entregas_domiciliario_contacto: el
--   domiciliario solo los lee mientras la entrega esté abierta
--   (asignada|en_camino) y nunca los escribe. La empresa los conserva.
-- ---------------------------------------------------------------------
ALTER TABLE entregas_domiciliario ENABLE ROW LEVEL SECURITY;
ALTER TABLE entregas_domiciliario FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON entregas_domiciliario TO app_user;
REVOKE UPDATE ON entregas_domiciliario FROM app_user;
GRANT UPDATE (miembro_domiciliario_id, estado, motivo, actualizada_ts) ON entregas_domiciliario TO app_user;
-- Domi-3 (migración 0048): la foto la escribe el domiciliario al cerrar.
GRANT UPDATE (foto_public_id, foto_ts) ON entregas_domiciliario TO app_user;

-- Domi-3: pasar a 'entregada' exige foto. RESTRICTIVE: se suma (AND) a
-- cualquier otra política de UPDATE, así que vale para el domiciliario y
-- para cualquier otro camino. Solo mira la fila NUEVA: las entregadas antes
-- de Domi-3 no se actualizan nunca más (una cerrada no pasa el USING de
-- entrega_domiciliario_cerrar).
DROP POLICY IF EXISTS entrega_entregada_con_foto ON entregas_domiciliario;
CREATE POLICY entrega_entregada_con_foto ON entregas_domiciliario AS RESTRICTIVE FOR UPDATE TO app_user
  USING (true)
  WITH CHECK (estado <> 'entregada' OR foto_public_id IS NOT NULL);

-- El vendedor necesita ver a los domiciliarios ACTIVOS de la bodega que lo
-- atiende (solo vínculo activo). Solo filas de rol domiciliario. NO consulta
-- bodegas_3pl: sus políticas leen miembros_bodega_3pl y se formaría un ciclo
-- ("infinite recursion detected in policy"). Que la bodega esté activa se
-- comprueba en el WITH CHECK de entregas_domiciliario.
DROP POLICY IF EXISTS miembro3pl_ver_domiciliarios_empresa ON miembros_bodega_3pl;
CREATE POLICY miembro3pl_ver_domiciliarios_empresa ON miembros_bodega_3pl FOR SELECT TO app_user
  USING (
    rol = 'domiciliario' AND activo
    AND bodega_id IN (
      SELECT v.bodega_id FROM bodegas_3pl_empresas v
      WHERE v.empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
        AND v.estado = 'activa'
    )
  );

DROP POLICY IF EXISTS entrega_empresa_ver ON entregas_domiciliario;
CREATE POLICY entrega_empresa_ver ON entregas_domiciliario FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);

DROP POLICY IF EXISTS entrega_empresa_crear ON entregas_domiciliario;
CREATE POLICY entrega_empresa_crear ON entregas_domiciliario FOR INSERT TO app_user
  WITH CHECK (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND estado = 'asignada'
    AND EXISTS (
      SELECT 1 FROM bodegas_3pl_empresas v JOIN bodegas_3pl b ON b.id = v.bodega_id
      WHERE v.bodega_id = entregas_domiciliario.bodega_id AND v.empresa_id = entregas_domiciliario.empresa_id
        AND v.estado = 'activa' AND b.estado = 'activa'
    )
    AND EXISTS (
      SELECT 1 FROM miembros_bodega_3pl m
      WHERE m.id = entregas_domiciliario.miembro_domiciliario_id
        AND m.bodega_id = entregas_domiciliario.bodega_id AND m.rol = 'domiciliario' AND m.activo
    )
  );

-- Reasignar: solo mientras esté 'asignada' (si ya va en camino, no se le
-- quita al domiciliario), y el nuevo domiciliario cumple lo mismo que al crear.
DROP POLICY IF EXISTS entrega_empresa_reasignar ON entregas_domiciliario;
CREATE POLICY entrega_empresa_reasignar ON entregas_domiciliario FOR UPDATE TO app_user
  USING (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND estado = 'asignada'
  )
  WITH CHECK (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND estado = 'asignada'
    AND EXISTS (
      SELECT 1 FROM bodegas_3pl_empresas v JOIN bodegas_3pl b ON b.id = v.bodega_id
      WHERE v.bodega_id = entregas_domiciliario.bodega_id AND v.empresa_id = entregas_domiciliario.empresa_id
        AND v.estado = 'activa' AND b.estado = 'activa'
    )
    AND EXISTS (
      SELECT 1 FROM miembros_bodega_3pl m
      WHERE m.id = entregas_domiciliario.miembro_domiciliario_id
        AND m.bodega_id = entregas_domiciliario.bodega_id AND m.rol = 'domiciliario' AND m.activo
    )
  );

DROP POLICY IF EXISTS entrega_empresa_quitar ON entregas_domiciliario;
CREATE POLICY entrega_empresa_quitar ON entregas_domiciliario FOR DELETE TO app_user
  USING (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND estado = 'asignada'
  );

DROP POLICY IF EXISTS entrega_bodega_ver ON entregas_domiciliario;
CREATE POLICY entrega_bodega_ver ON entregas_domiciliario FOR SELECT TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    -- dbComoBodega fija app.bodega_id también para el domiciliario: sin esta
    -- condición vería todas las entregas de su bodega (OR de políticas).
    AND current_setting('app.bodega_rol', true) IN ('admin_bodega', 'operario')
  );

-- Domiciliario: miembro ACTIVO y rol domiciliario de la bodega activa, que
-- además es la persona de la sesión (app.bodega_usuario_id).
DROP POLICY IF EXISTS entrega_domiciliario_ver ON entregas_domiciliario;
CREATE POLICY entrega_domiciliario_ver ON entregas_domiciliario FOR SELECT TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'domiciliario'
    AND miembro_domiciliario_id IN (
      SELECT m.id FROM miembros_bodega_3pl m
      WHERE m.usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
        AND m.bodega_id = entregas_domiciliario.bodega_id AND m.rol = 'domiciliario' AND m.activo
    )
  );
DROP POLICY IF EXISTS entrega_domiciliario_cerrar ON entregas_domiciliario;
CREATE POLICY entrega_domiciliario_cerrar ON entregas_domiciliario FOR UPDATE TO app_user
  USING (
    estado IN ('asignada', 'en_camino')
    AND bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'domiciliario'
    AND miembro_domiciliario_id IN (
      SELECT m.id FROM miembros_bodega_3pl m
      WHERE m.usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
        AND m.bodega_id = entregas_domiciliario.bodega_id AND m.rol = 'domiciliario' AND m.activo
    )
  )
  WITH CHECK (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) = 'domiciliario'
    AND miembro_domiciliario_id IN (
      SELECT m.id FROM miembros_bodega_3pl m
      WHERE m.usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
        AND m.bodega_id = entregas_domiciliario.bodega_id AND m.rol = 'domiciliario' AND m.activo
    )
  );

-- Contacto de la entrega (datos del comprador). Solo la empresa escribe.
ALTER TABLE entregas_domiciliario_contacto ENABLE ROW LEVEL SECURITY;
ALTER TABLE entregas_domiciliario_contacto FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON entregas_domiciliario_contacto TO app_user;
REVOKE UPDATE ON entregas_domiciliario_contacto FROM app_user;
GRANT UPDATE (receptor_nombre, direccion, barrio, ciudad, telefono, nota) ON entregas_domiciliario_contacto TO app_user;

DROP POLICY IF EXISTS contacto_empresa_ver ON entregas_domiciliario_contacto;
CREATE POLICY contacto_empresa_ver ON entregas_domiciliario_contacto FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);

DROP POLICY IF EXISTS contacto_empresa_crear ON entregas_domiciliario_contacto;
CREATE POLICY contacto_empresa_crear ON entregas_domiciliario_contacto FOR INSERT TO app_user
  WITH CHECK (
    empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND EXISTS (SELECT 1 FROM entregas_domiciliario e WHERE e.id = entregas_domiciliario_contacto.entrega_id)
  );

DROP POLICY IF EXISTS contacto_empresa_editar ON entregas_domiciliario_contacto;
CREATE POLICY contacto_empresa_editar ON entregas_domiciliario_contacto FOR UPDATE TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);

DROP POLICY IF EXISTS contacto_empresa_borrar ON entregas_domiciliario_contacto;
CREATE POLICY contacto_empresa_borrar ON entregas_domiciliario_contacto FOR DELETE TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);

-- Bodega (admin_bodega u operario): solo si la entrega es de su bodega.
DROP POLICY IF EXISTS contacto_bodega_ver ON entregas_domiciliario_contacto;
CREATE POLICY contacto_bodega_ver ON entregas_domiciliario_contacto FOR SELECT TO app_user
  USING (
    current_setting('app.bodega_rol', true) IN ('admin_bodega', 'operario')
    AND EXISTS (
      SELECT 1 FROM entregas_domiciliario e
      WHERE e.id = entregas_domiciliario_contacto.entrega_id
        AND e.bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    )
  );

-- Domiciliario: solo si la entrega es SUYA y sigue ABIERTA. El EXISTS pasa
-- por entrega_domiciliario_ver (la cabecera), que ya exige miembro activo.
DROP POLICY IF EXISTS contacto_domiciliario_ver ON entregas_domiciliario_contacto;
CREATE POLICY contacto_domiciliario_ver ON entregas_domiciliario_contacto FOR SELECT TO app_user
  USING (
    current_setting('app.bodega_rol', true) = 'domiciliario'
    AND EXISTS (
      SELECT 1 FROM entregas_domiciliario e
      WHERE e.id = entregas_domiciliario_contacto.entrega_id
        AND e.estado IN ('asignada', 'en_camino')
    )
  );

-- ---------------------------------------------------------------------
-- Domi-4 (migración 0049) — novedades de una entrega, sin cerrarla.
-- · Solo se AGREGAN: app_user tiene SELECT e INSERT, nunca UPDATE ni
--   DELETE (historial; se van solas si se borra la entrega).
-- · Crea: solo el domiciliario dueño de la entrega, mientras siga ABIERTA,
--   a su nombre y con la misma empresa y bodega de la entrega. El EXISTS
--   pasa por entrega_domiciliario_ver, que ya exige que sea suya y activo.
-- · Ven: la empresa (las suyas), la bodega (admin/operario, las de su
--   bodega) y el domiciliario (las de sus entregas abiertas).
-- ---------------------------------------------------------------------
ALTER TABLE entregas_novedades ENABLE ROW LEVEL SECURITY;
ALTER TABLE entregas_novedades FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON entregas_novedades TO app_user;
REVOKE UPDATE, DELETE ON entregas_novedades FROM app_user;

DROP POLICY IF EXISTS novedad_empresa_ver ON entregas_novedades;
CREATE POLICY novedad_empresa_ver ON entregas_novedades FOR SELECT TO app_user
  USING (empresa_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);

DROP POLICY IF EXISTS novedad_bodega_ver ON entregas_novedades;
CREATE POLICY novedad_bodega_ver ON entregas_novedades FOR SELECT TO app_user
  USING (
    bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND current_setting('app.bodega_rol', true) IN ('admin_bodega', 'operario')
  );

DROP POLICY IF EXISTS novedad_domiciliario_ver ON entregas_novedades;
CREATE POLICY novedad_domiciliario_ver ON entregas_novedades FOR SELECT TO app_user
  USING (
    current_setting('app.bodega_rol', true) = 'domiciliario'
    AND EXISTS (
      SELECT 1 FROM entregas_domiciliario e
      WHERE e.id = entregas_novedades.entrega_id
        AND e.estado IN ('asignada', 'en_camino')
    )
  );

DROP POLICY IF EXISTS novedad_domiciliario_crear ON entregas_novedades;
CREATE POLICY novedad_domiciliario_crear ON entregas_novedades FOR INSERT TO app_user
  WITH CHECK (
    current_setting('app.bodega_rol', true) = 'domiciliario'
    AND usuario_id = NULLIF(current_setting('app.bodega_usuario_id', true), '')::uuid
    AND bodega_id = NULLIF(current_setting('app.bodega_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM entregas_domiciliario e
      WHERE e.id = entregas_novedades.entrega_id
        AND e.empresa_id = entregas_novedades.empresa_id
        AND e.bodega_id = entregas_novedades.bodega_id
        AND e.estado IN ('asignada', 'en_camino')
    )
  );

-- ---------------------------------------------------------------------
-- Anuncios de la plataforma (25-nov, migración 0050).
-- · superadmin_user: ve todos, crea, y solo puede escribir retirado_ts
--   (retirar). Nunca borra ni edita el texto: historial.
-- · app_user (panel del vendedor): solo LEE los vigentes — ya empezaron,
--   no vencieron y no se retiraron. No escribe nada.
-- ---------------------------------------------------------------------
ALTER TABLE anuncios_plataforma ENABLE ROW LEVEL SECURITY;
ALTER TABLE anuncios_plataforma FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anuncios_plataforma FROM PUBLIC;
GRANT SELECT, INSERT ON anuncios_plataforma TO superadmin_user;
GRANT UPDATE (retirado_ts) ON anuncios_plataforma TO superadmin_user;
GRANT SELECT ON anuncios_plataforma TO app_user;

DROP POLICY IF EXISTS anuncio_superadmin_ver ON anuncios_plataforma;
CREATE POLICY anuncio_superadmin_ver ON anuncios_plataforma FOR SELECT TO superadmin_user USING (true);
DROP POLICY IF EXISTS anuncio_superadmin_crear ON anuncios_plataforma;
CREATE POLICY anuncio_superadmin_crear ON anuncios_plataforma FOR INSERT TO superadmin_user WITH CHECK (retirado_ts IS NULL);
-- Retirar una sola vez: una fila ya retirada no se vuelve a tocar.
DROP POLICY IF EXISTS anuncio_superadmin_retirar ON anuncios_plataforma;
CREATE POLICY anuncio_superadmin_retirar ON anuncios_plataforma FOR UPDATE TO superadmin_user
  USING (retirado_ts IS NULL) WITH CHECK (retirado_ts IS NOT NULL);

DROP POLICY IF EXISTS anuncio_vendedor_ver_vigentes ON anuncios_plataforma;
CREATE POLICY anuncio_vendedor_ver_vigentes ON anuncios_plataforma FOR SELECT TO app_user
  USING (retirado_ts IS NULL AND inicio_ts <= now() AND (fin_ts IS NULL OR fin_ts > now()));

-- ---------------------------------------------------------------------
-- Empresas inactivas (25-nov, migración 0051) — último ingreso al panel.
-- app_user NO tiene UPDATE sobre empresas.ultimo_ingreso_ts: lo escribe esta
-- función, y solo en la empresa de la sesión (app.empresa_actual, que fija
-- dbComoEmpresa después de comprobar la membresía). Como mucho una vez por
-- hora: el resto de llamadas no escribe nada. superadmin_user ya lee
-- empresas (GRANT SELECT de arriba).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION registrar_ingreso_empresa()
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  UPDATE empresas SET ultimo_ingreso_ts = now()
  WHERE id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND (ultimo_ingreso_ts IS NULL OR ultimo_ingreso_ts < now() - interval '1 hour')
$fn$;
REVOKE ALL ON FUNCTION registrar_ingreso_empresa() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION registrar_ingreso_empresa() TO app_user;

-- ---------------------------------------------------------------------
-- Convenios entre empresas (28-nov, migración 0065). Es la ÚNICA excepción
-- al aislamiento por empresa y es de dos partes, nunca de terceros: una
-- fila de convenios_bodega / despachos_convenio / despacho_convenio_items
-- la ven la empresa dueña de la bodega y la empresa vendedora, y nadie más.
--   · convenios_bodega: la dueña decide (UPDATE de estado); la vendedora
--     solo lee. Nace por solicitar_convenio() (SECURITY DEFINER), nunca
--     por INSERT directo: así nadie pide convenio sobre una bodega
--     privada ni a nombre de otra empresa. El GRANT UPDATE NO incluye
--     modo, tercero_id ni tercero_nombre (0075, Refs #830): solo los
--     escribe solicitar_convenio(), y nadie los cambia después.
--   · despachos_convenio: solo se crea si existe un convenio ACTIVO de esa
--     empresa vendedora con esa bodega (el WITH CHECK lo comprueba). La
--     dueña lo marca despachado (estado, guía, quién y cuándo) y nada más.
--   · Catálogo público: bodegas_publicas() y catalogo_bodega_publica()
--     devuelven solo nombre, ciudad, dueña, SKU, nombre del producto y
--     disponible de bodegas PÚBLICAS y activas — nunca costos, kardex ni
--     ventas de la dueña.
-- ---------------------------------------------------------------------
ALTER TABLE convenios_bodega ENABLE ROW LEVEL SECURITY;
ALTER TABLE convenios_bodega FORCE ROW LEVEL SECURITY;
ALTER TABLE despachos_convenio ENABLE ROW LEVEL SECURITY;
ALTER TABLE despachos_convenio FORCE ROW LEVEL SECURITY;
ALTER TABLE despacho_convenio_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE despacho_convenio_items FORCE ROW LEVEL SECURITY;

REVOKE ALL ON convenios_bodega, despachos_convenio, despacho_convenio_items FROM PUBLIC;
GRANT SELECT ON convenios_bodega, despachos_convenio, despacho_convenio_items TO app_user;
GRANT INSERT ON despachos_convenio, despacho_convenio_items TO app_user;
GRANT UPDATE (estado, decidido_por, decidido_ts, actualizado_ts) ON convenios_bodega TO app_user;
GRANT UPDATE (estado, guia, despachado_por, despachado_ts) ON despachos_convenio TO app_user;

DROP POLICY IF EXISTS convenio_ver ON convenios_bodega;
CREATE POLICY convenio_ver ON convenios_bodega FOR SELECT TO app_user
  USING (
    empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    OR empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
  );
DROP POLICY IF EXISTS convenio_decidir ON convenios_bodega;
CREATE POLICY convenio_decidir ON convenios_bodega FOR UPDATE TO app_user
  USING (empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid)
  WITH CHECK (empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid);

DROP POLICY IF EXISTS despacho_convenio_ver ON despachos_convenio;
CREATE POLICY despacho_convenio_ver ON despachos_convenio FOR SELECT TO app_user
  USING (
    empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    OR empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
  );
DROP POLICY IF EXISTS despacho_convenio_crear ON despachos_convenio;
CREATE POLICY despacho_convenio_crear ON despachos_convenio FOR INSERT TO app_user
  WITH CHECK (
    empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND estado = 'pendiente'
    AND EXISTS (
      SELECT 1 FROM convenios_bodega c
      WHERE c.id = despachos_convenio.convenio_id
        AND c.bodega_id = despachos_convenio.bodega_id
        AND c.empresa_duena_id = despachos_convenio.empresa_duena_id
        AND c.empresa_vendedora_id = despachos_convenio.empresa_vendedora_id
        AND c.estado = 'activo'
    )
  );
DROP POLICY IF EXISTS despacho_convenio_despachar ON despachos_convenio;
CREATE POLICY despacho_convenio_despachar ON despachos_convenio FOR UPDATE TO app_user
  USING (empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid AND estado = 'pendiente')
  WITH CHECK (empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid AND estado = 'despachado');

DROP POLICY IF EXISTS despacho_convenio_items_ver ON despacho_convenio_items;
CREATE POLICY despacho_convenio_items_ver ON despacho_convenio_items FOR SELECT TO app_user
  USING (
    empresa_duena_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    OR empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
  );
DROP POLICY IF EXISTS despacho_convenio_items_crear ON despacho_convenio_items;
CREATE POLICY despacho_convenio_items_crear ON despacho_convenio_items FOR INSERT TO app_user
  WITH CHECK (
    empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM despachos_convenio d
      WHERE d.id = despacho_convenio_items.despacho_id
        AND d.empresa_vendedora_id = despacho_convenio_items.empresa_vendedora_id
        AND d.empresa_duena_id = despacho_convenio_items.empresa_duena_id
    )
  );

-- Solicitar convenio: la empresa de la sesión (la vendedora) pide vender
-- desde una bodega PÚBLICA y activa de OTRA empresa. Si ya hubo una
-- solicitud rechazada o revocada, se reabre como pendiente; si está
-- pendiente, activa o pausada no se toca (devuelve esa misma fila).
--
-- Modo proveedor (Refs #830, migración 0075): con p_tercero_id el convenio
-- nace en modo 'proveedor' enlazado a ese tercero. Se valida AQUÍ, no solo
-- en la app: el tercero existe, está activo, es proveedor_producto y es de
-- la empresa de la sesión (la FK compuesta lo vuelve a exigir). Al reabrir
-- un rechazado o revocado se escriben el modo y el tercero pedidos, así un
-- convenio de proveedor reabierto sigue siendo de proveedor. Modo, tercero
-- y su nombre solo los escribe esta función: no están en el GRANT UPDATE,
-- ni la vendedora ni la dueña los cambian después.
-- Antes la firma era (uuid, uuid): se borra para que la de 3 argumentos
-- (con default) no quede ambigua frente a la vieja.
DROP FUNCTION IF EXISTS solicitar_convenio(uuid, uuid);
CREATE OR REPLACE FUNCTION solicitar_convenio(p_bodega_id uuid, p_usuario_id uuid, p_tercero_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_vendedora uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
  v_bodega bodegas%ROWTYPE;
  v_modo text := CASE WHEN p_tercero_id IS NULL THEN 'bodega' ELSE 'proveedor' END;
  v_tercero_nombre text;
  v_existente convenios_bodega%ROWTYPE;
  v_id uuid;
BEGIN
  IF v_vendedora IS NULL THEN
    RAISE EXCEPTION 'Sin empresa activa';
  END IF;
  SELECT * INTO v_bodega FROM bodegas WHERE id = p_bodega_id AND visibilidad = 'publica' AND activa;
  IF NOT FOUND OR v_bodega.empresa_id = v_vendedora THEN
    RAISE EXCEPTION 'Esa bodega no está disponible para convenio';
  END IF;
  IF p_tercero_id IS NOT NULL THEN
    SELECT nombre INTO v_tercero_nombre FROM terceros
    WHERE id = p_tercero_id AND empresa_id = v_vendedora AND activo AND tipo = 'proveedor_producto';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ese proveedor no es válido para el convenio';
    END IF;
    IF EXISTS (
      SELECT 1 FROM convenios_bodega
      WHERE empresa_vendedora_id = v_vendedora AND tercero_id = p_tercero_id AND modo = 'proveedor'
        AND estado IN ('pendiente', 'activo', 'pausado') AND bodega_id <> v_bodega.id
    ) THEN
      RAISE EXCEPTION 'Ese proveedor ya tiene un convenio vigente';
    END IF;
  END IF;
  SELECT * INTO v_existente FROM convenios_bodega WHERE bodega_id = v_bodega.id AND empresa_vendedora_id = v_vendedora;
  IF FOUND AND v_existente.estado IN ('pendiente', 'activo', 'pausado')
     AND (v_existente.modo <> v_modo OR v_existente.tercero_id IS DISTINCT FROM p_tercero_id) THEN
    RAISE EXCEPTION 'Ya tienes un convenio vigente con esa bodega en otro modo';
  END IF;
  INSERT INTO convenios_bodega (bodega_id, empresa_duena_id, empresa_vendedora_id, bodega_nombre, duena_nombre, vendedora_nombre, solicitado_por, modo, tercero_id, tercero_nombre)
  VALUES (
    v_bodega.id, v_bodega.empresa_id, v_vendedora, v_bodega.nombre,
    (SELECT nombre FROM empresas WHERE id = v_bodega.empresa_id),
    (SELECT nombre FROM empresas WHERE id = v_vendedora),
    p_usuario_id, v_modo, p_tercero_id, v_tercero_nombre
  )
  ON CONFLICT (bodega_id, empresa_vendedora_id) DO UPDATE
    SET estado = 'pendiente', solicitado_por = EXCLUDED.solicitado_por, decidido_por = NULL, decidido_ts = NULL,
        modo = EXCLUDED.modo, tercero_id = EXCLUDED.tercero_id, tercero_nombre = EXCLUDED.tercero_nombre,
        creado_ts = now(), actualizado_ts = now()
    WHERE convenios_bodega.estado IN ('rechazado', 'revocado')
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM convenios_bodega WHERE bodega_id = v_bodega.id AND empresa_vendedora_id = v_vendedora;
  END IF;
  RETURN v_id;
END
$fn$;
REVOKE ALL ON FUNCTION solicitar_convenio(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION solicitar_convenio(uuid, uuid, uuid) TO app_user;

-- Catálogo de bodegas públicas de OTRAS empresas (nunca las propias).
CREATE OR REPLACE FUNCTION bodegas_publicas()
RETURNS TABLE (bodega_id uuid, nombre text, ciudad text, duena_nombre text, productos bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT b.id, b.nombre, b.ciudad, e.nombre,
    (SELECT count(*) FROM stock_bodega s WHERE s.bodega_id = b.id AND s.empresa_id = b.empresa_id AND s.disponible > 0)
  FROM bodegas b
  JOIN empresas e ON e.id = b.empresa_id
  WHERE b.visibilidad = 'publica' AND b.activa
    AND b.empresa_id IS DISTINCT FROM NULLIF(current_setting('app.empresa_actual', true), '')::uuid
  ORDER BY e.nombre, b.nombre
$fn$;
REVOKE ALL ON FUNCTION bodegas_publicas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bodegas_publicas() TO app_user;

-- Productos de una bodega pública (SKU, nombre y disponible; nada más).
CREATE OR REPLACE FUNCTION catalogo_bodega_publica(p_bodega_id uuid)
RETURNS TABLE (sku text, nombre text, disponible integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT k.codigo, k.nombre, s.disponible
  FROM bodegas b
  JOIN stock_bodega s ON s.bodega_id = b.id AND s.empresa_id = b.empresa_id
  JOIN skus k ON k.id = s.sku_id AND k.empresa_id = b.empresa_id
  WHERE b.id = p_bodega_id AND b.visibilidad = 'publica' AND b.activa
    AND b.empresa_id IS DISTINCT FROM NULLIF(current_setting('app.empresa_actual', true), '')::uuid
  ORDER BY k.nombre
  LIMIT 500
$fn$;
REVOKE ALL ON FUNCTION catalogo_bodega_publica(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalogo_bodega_publica(uuid) TO app_user;

-- Stock de la bodega con convenio, visto por la VENDEDORA (1-dic, Refs #830).
-- En modo 'bodega' el despacho descuenta stock de la dueña y, si no alcanza,
-- la dueña ve «No alcanza el stock…»; la vendedora no tenía cómo ver ese
-- saldo antes de vender. Solo convenios ACTIVOS en modo 'bodega' de la
-- empresa de la sesión (en modo proveedor no se controla stock: nada).
-- Solo SUS SKU: los códigos de su maestra (costos_sku, ya en upper(btrim))
-- más los que ya mandó en despachos de ESE convenio, cruzados por
-- upper(skus.codigo) de la dueña como hace el despacho. Así lo ve ANTES del
-- primer envío. Si la dueña tiene el SKU pero no hay saldo en esa bodega,
-- sale con 0. Sin kits (no se despachan por convenio) ni archivados.
-- Devuelve solo bodega, dueña, SKU, nombre, disponible y foto: nunca costos,
-- reservado, en tránsito, kardex, otras bodegas ni otros vendedores. NO
-- afloja aislamiento_stock_bodega: la vendedora sigue sin leer stock_bodega
-- de la dueña por SELECT directo.
CREATE OR REPLACE FUNCTION stock_bodega_convenio()
RETURNS TABLE (bodega_id uuid, bodega_nombre text, duena_nombre text, sku text, nombre text, disponible integer, foto_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  WITH conv AS (
    SELECT c.id, c.bodega_id, c.empresa_duena_id, c.empresa_vendedora_id
    FROM convenios_bodega c
    WHERE c.empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
      AND c.estado = 'activo'
      AND c.modo = 'bodega'
  ),
  codigos AS (
    SELECT cv.id AS convenio_id, cs.sku_codigo AS codigo
    FROM conv cv
    JOIN costos_sku cs ON cs.empresa_id = cv.empresa_vendedora_id
    UNION
    SELECT cv.id, upper(btrim(i.sku))
    FROM conv cv
    JOIN despachos_convenio d ON d.convenio_id = cv.id AND d.empresa_vendedora_id = cv.empresa_vendedora_id
    JOIN despacho_convenio_items i ON i.despacho_id = d.id AND i.empresa_vendedora_id = cv.empresa_vendedora_id
  )
  SELECT b.id, b.nombre, e.nombre, k.codigo, k.nombre, COALESCE(s.disponible, 0), k.foto_url
  FROM conv cv
  JOIN bodegas b ON b.id = cv.bodega_id AND b.empresa_id = cv.empresa_duena_id
  JOIN empresas e ON e.id = cv.empresa_duena_id
  JOIN codigos co ON co.convenio_id = cv.id
  JOIN skus k ON k.empresa_id = cv.empresa_duena_id AND upper(k.codigo) = co.codigo
    AND NOT k.es_kit AND k.archivado_en IS NULL
  LEFT JOIN stock_bodega s ON s.empresa_id = cv.empresa_duena_id AND s.bodega_id = cv.bodega_id AND s.sku_id = k.id
  ORDER BY b.nombre, k.nombre, k.codigo
  LIMIT 2000
$fn$;
REVOKE ALL ON FUNCTION stock_bodega_convenio() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stock_bodega_convenio() TO app_user;

-- Stock de los SKU de UN pedido en la bodega de UN convenio, visto por la
-- VENDEDORA (4-dic, Refs #855). Orden 2000019998006962 de Mango, SKU
-- FULFAR6020: la dueña lo tenía con 10 en su bodega, pero como Mango no lo
-- tenía en su maestra, stock_bodega_convenio() no lo devolvía y la tarjeta
-- dijo «el SKU no está en el convenio» (y luego «SKU no existe en la bodega»,
-- que era falso). Esta función busca el SKU directo en los skus de la DUEÑA
-- (upper(btrim(codigo)), sin kits ni archivados), sin pasar por la maestra.
-- Acotada: solo un convenio ACTIVO en modo 'bodega' cuya vendedora es la
-- empresa de la sesión, y solo los códigos pedidos (máx. 200). Devuelve
-- bodega, SKU y disponible: nunca costos, reservado, en tránsito, kardex,
-- otras bodegas ni otros vendedores. Un SKU que la dueña no tiene no sale;
-- si lo tiene sin saldo en esa bodega, sale con 0. stock_bodega_convenio()
-- no cambia (sigue alimentando la tabla y la publicación).
CREATE OR REPLACE FUNCTION stock_convenio_para_lineas(p_convenio_id uuid, p_skus text[])
RETURNS TABLE (bodega_id uuid, sku text, disponible integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  WITH conv AS (
    SELECT c.bodega_id, c.empresa_duena_id
    FROM convenios_bodega c
    WHERE c.id = p_convenio_id
      AND c.empresa_vendedora_id = NULLIF(current_setting('app.empresa_actual', true), '')::uuid
      AND c.estado = 'activo'
      AND c.modo = 'bodega'
  ),
  pedidos_sku AS (
    SELECT DISTINCT upper(btrim(x)) AS codigo
    FROM unnest(p_skus[1:200]) AS x
    WHERE btrim(coalesce(x, '')) <> ''
  )
  -- Kits (Refs #855, regla de Sharel 5-dic): un kit no archivado de la
  -- dueña cuenta como existente; el convenio lo despieza con sus
  -- kit_componentes. Su disponible es cuántos kits alcanzan a armarse con
  -- las piezas de la bodega (0 si no tiene componentes). Una fila con
  -- cantidad <= 0 se ignora (nunca divide por cero); un kit con otro kit
  -- adentro no se despieza (disponible 0, la tarjeta avisa).
  SELECT DISTINCT ON (p.codigo) cv.bodega_id, p.codigo,
    CASE WHEN k.es_kit THEN COALESCE((
      SELECT CASE WHEN bool_or(kk.es_kit) THEN 0 ELSE min(floor(COALESCE(sc.disponible, 0)::numeric / kc.cantidad))::integer END
      FROM kit_componentes kc
      JOIN skus kk ON kk.id = kc.sku_componente_id AND kk.empresa_id = cv.empresa_duena_id
      LEFT JOIN stock_bodega sc ON sc.empresa_id = cv.empresa_duena_id AND sc.bodega_id = cv.bodega_id AND sc.sku_id = kc.sku_componente_id
      WHERE kc.empresa_id = cv.empresa_duena_id AND kc.sku_kit_id = k.id AND kc.cantidad > 0
    ), 0) ELSE COALESCE(s.disponible, 0) END
  FROM conv cv
  JOIN bodegas b ON b.id = cv.bodega_id AND b.empresa_id = cv.empresa_duena_id
  JOIN skus k ON k.empresa_id = cv.empresa_duena_id AND k.archivado_en IS NULL
  JOIN pedidos_sku p ON p.codigo = upper(btrim(k.codigo))
  LEFT JOIN stock_bodega s ON s.empresa_id = cv.empresa_duena_id AND s.bodega_id = cv.bodega_id AND s.sku_id = k.id
  ORDER BY p.codigo, k.es_kit, k.id
$fn$;
REVOKE ALL ON FUNCTION stock_convenio_para_lineas(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stock_convenio_para_lineas(uuid, text[]) TO app_user;

-- Notificaciones de venta nueva (28-nov). El envío corre dentro de los
-- procesos de ventas (avisos de ML, importación de Falabella), sin sesión
-- de una persona: esta función devuelve las suscripciones de UNA empresa
-- activa, solo de personas que hoy tienen permiso de ver ventas (si se lo
-- quitan, dejan de recibir sin borrar nada). Solo para app_user.
CREATE OR REPLACE FUNCTION suscripciones_push_venta(p_empresa uuid)
RETURNS TABLE (endpoint text, p256dh text, auth text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT s.endpoint, s.p256dh, s.auth
  FROM suscripciones_push s
  JOIN empresas e ON e.id = s.empresa_id AND e.estado = 'activa'
  WHERE s.empresa_id = p_empresa
    AND EXISTS (
      SELECT 1 FROM membresias m
      JOIN permisos_rol p ON p.rol_id = m.rol_id
      WHERE m.usuario_id = s.usuario_id AND m.empresa_id = s.empresa_id
        AND p.modulo = 'ventas' AND p.accion = 'consultar'
    )
  LIMIT 200
$fn$;
REVOKE ALL ON FUNCTION suscripciones_push_venta(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION suscripciones_push_venta(uuid) TO app_user;

-- El servicio de push respondió que esa suscripción ya no existe (404/410:
-- desinstalaron la app o quitaron el permiso): se borra en todas las
-- empresas. Solo el endpoint exacto.
CREATE OR REPLACE FUNCTION borrar_suscripcion_push_vencida(p_endpoint text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  DELETE FROM suscripciones_push WHERE endpoint = p_endpoint
$fn$;
REVOKE ALL ON FUNCTION borrar_suscripcion_push_vencida(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION borrar_suscripcion_push_vencida(text) TO app_user;


-- ============================================================
-- Refs #855 — reserva de stock de convenio y sync a todas las tiendas
-- ============================================================
-- Un SKU pendiente de enviar a Mercado Libre en la dueña Y en cada
-- vendedora con convenio de bodega activo que lo tenga (mismo código, sin
-- kits ni archivados): la vendedora publica lo que hay en la bodega de la
-- dueña (stock_bodega_convenio()), así que cuando ese saldo cambia hay que
-- repasar sus publicaciones. Interna: no se concede a nadie. La dueña sale
-- del argumento SOLO para las funciones de abajo, que la derivan de la sesión
-- o del despacho; nunca de lo que mande la petición.
CREATE OR REPLACE FUNCTION _marcar_sync_stock_convenio(p_duena uuid, p_sku_ids uuid[])
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF p_sku_ids IS NULL OR cardinality(p_sku_ids) = 0 THEN RETURN; END IF;
  INSERT INTO sync_stock_ml (empresa_id, sku_id, pendiente_desde_ts)
  SELECT s.empresa_id, s.id, now() FROM skus s
  WHERE s.empresa_id = p_duena AND s.id = ANY (p_sku_ids)
  ON CONFLICT (empresa_id, sku_id) DO UPDATE SET
    pendiente_desde_ts = coalesce(sync_stock_ml.pendiente_desde_ts, now()),
    -- Marca nueva (estaba limpia): no hereda un backoff viejo de hasta 6 h.
    proximo_intento_ts = CASE WHEN sync_stock_ml.pendiente_desde_ts IS NULL THEN NULL ELSE sync_stock_ml.proximo_intento_ts END,
    intentos = CASE WHEN sync_stock_ml.pendiente_desde_ts IS NULL THEN 0 ELSE sync_stock_ml.intentos END;

  INSERT INTO sync_stock_ml (empresa_id, sku_id, pendiente_desde_ts)
  SELECT DISTINCT vs.empresa_id, vs.id, now()
  FROM skus ds
  JOIN convenios_bodega c ON c.empresa_duena_id = ds.empresa_id AND c.estado = 'activo' AND c.modo = 'bodega'
  JOIN skus vs ON vs.empresa_id = c.empresa_vendedora_id AND upper(vs.codigo) = upper(ds.codigo)
    AND NOT vs.es_kit AND vs.archivado_en IS NULL
  WHERE ds.empresa_id = p_duena AND ds.id = ANY (p_sku_ids)
  ON CONFLICT (empresa_id, sku_id) DO UPDATE SET
    pendiente_desde_ts = coalesce(sync_stock_ml.pendiente_desde_ts, now()),
    -- Marca nueva (estaba limpia): no hereda un backoff viejo de hasta 6 h.
    proximo_intento_ts = CASE WHEN sync_stock_ml.pendiente_desde_ts IS NULL THEN NULL ELSE sync_stock_ml.proximo_intento_ts END,
    intentos = CASE WHEN sync_stock_ml.pendiente_desde_ts IS NULL THEN 0 ELSE sync_stock_ml.intentos END;
END
$fn$;
REVOKE ALL ON FUNCTION _marcar_sync_stock_convenio(uuid, uuid[]) FROM PUBLIC;

-- Reposición (cualquier entrada o ajuste de la dueña): lo llama
-- aplicarMovimientosTx con los SKU que movió. La dueña ES la empresa de la
-- sesión; nunca un id que mande la petición.
CREATE OR REPLACE FUNCTION marcar_sync_stock_convenio(p_sku_ids uuid[])
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
BEGIN
  IF actual IS NULL THEN RAISE EXCEPTION 'Sin empresa en la sesión.'; END IF;
  PERFORM _marcar_sync_stock_convenio(actual, p_sku_ids);
END
$fn$;
REVOKE ALL ON FUNCTION marcar_sync_stock_convenio(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marcar_sync_stock_convenio(uuid[]) TO app_user;

-- Aparta (reserva) el stock de un despacho pendiente en la bodega de la
-- dueña. Interna (sin chequeo de sesión: la usa el wrapper y el backfill).
-- Idempotente por despacho (stock_reserva + clave del kardex). Bloquea la
-- fila del despacho y luego las filas de saldo en orden de SKU, así dos
-- órdenes simultáneas del mismo SKU se serializan y la segunda ve el saldo
-- ya descontado. Regla de Sharel (4-dic, orden 2000019990142964): la falta
-- de stock YA NO impide reservar; el disponible queda en negativo y la
-- tarjeta avisa «Sin stock, escalar a la tienda». Devuelve: reservado |
-- ya_reservado | sin_sku | no_aplica. Nunca aparta a medias.
-- Clave de kardex de una reserva/liberación de convenio. La 1.ª ronda
-- conserva la clave de siempre ('convenio:<id>:reserva'); las siguientes
-- (reenvío tras «No puedo despachar», Refs #855) llevan ':<n>'.
CREATE OR REPLACE FUNCTION _clave_ronda_convenio(p_duena uuid, p_despacho_id uuid, p_tipo text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT 'convenio:' || p_despacho_id || ':' || p_tipo
    || CASE WHEN n = 0 THEN '' ELSE ':' || (n + 1) END
  FROM (
    SELECT count(*) AS n FROM kardex_movimientos
    WHERE empresa_id = p_duena AND referencia_id = p_despacho_id::text AND tipo::text = p_tipo AND linea = 1
  ) x
$fn$;
REVOKE ALL ON FUNCTION _clave_ronda_convenio(uuid, uuid, text) FROM PUBLIC;

-- Piezas que mueve un despacho de convenio (Refs #855, kits 5-dic): una
-- línea normal es su propio SKU; una línea kit (no archivado) se despieza
-- con kit_componentes de la dueña: componente × cantidad en el kit ×
-- unidades del pedido. Un componente repetido en varias líneas se suma.
-- Filas con cantidad <= 0 se ignoran. Un componente archivado cuenta (es la
-- pieza física; archivar el SKU no cambia la receta del kit). Un solo
-- nivel: un componente que es kit no se despieza (_reservar_stock_convenio
-- devuelve antes 'kit_anidado'), así nunca hay bucle.
-- Interna: no se concede a nadie.
CREATE OR REPLACE FUNCTION _componentes_convenio(p_duena uuid, p_despacho_id uuid)
RETURNS TABLE (sku_id uuid, cantidad integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT x.sku_id, sum(x.cantidad)::integer
  FROM (
    SELECT k.id AS sku_id, i.cantidad
    FROM despacho_convenio_items i
    JOIN skus k ON k.empresa_id = p_duena AND upper(k.codigo) = i.sku AND NOT k.es_kit
    WHERE i.despacho_id = p_despacho_id
    UNION ALL
    SELECT kc.sku_componente_id, kc.cantidad * i.cantidad
    FROM despacho_convenio_items i
    JOIN skus k ON k.empresa_id = p_duena AND upper(k.codigo) = i.sku AND k.es_kit AND k.archivado_en IS NULL
    JOIN kit_componentes kc ON kc.empresa_id = p_duena AND kc.sku_kit_id = k.id AND kc.cantidad > 0
    JOIN skus kk ON kk.id = kc.sku_componente_id AND kk.empresa_id = p_duena AND NOT kk.es_kit
    WHERE i.despacho_id = p_despacho_id
  ) x
  GROUP BY x.sku_id
$fn$;
REVOKE ALL ON FUNCTION _componentes_convenio(uuid, uuid) FROM PUBLIC;

-- Lo que está apartado HOY para un despacho, según el kardex: las filas
-- 'reserva' de su última ronda, sumadas por SKU. Liberar y confirmar
-- trabajan sobre esto y no vuelven a leer ítems ni kits, así devuelven o
-- confirman exactamente lo apartado aunque el kit se edite en el medio.
-- Sirve igual para reservas anteriores a los kits (una fila por línea).
CREATE OR REPLACE FUNCTION _reservado_convenio(p_duena uuid, p_despacho_id uuid)
RETURNS TABLE (sku_id uuid, cantidad integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT m.sku_id, sum(m.delta_reservado)::integer
  FROM kardex_movimientos m
  WHERE m.empresa_id = p_duena AND m.referencia_id = p_despacho_id::text AND m.tipo::text = 'reserva'
    AND m.grupo_id = (
      SELECT g.grupo_id FROM kardex_movimientos g
      WHERE g.empresa_id = p_duena AND g.referencia_id = p_despacho_id::text AND g.tipo::text = 'reserva' AND g.linea = 1
      ORDER BY g.ts DESC, length(g.clave_idempotencia) DESC, g.clave_idempotencia DESC
      LIMIT 1
    )
  GROUP BY m.sku_id
$fn$;
REVOKE ALL ON FUNCTION _reservado_convenio(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION _reservar_stock_convenio(p_despacho_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  d despachos_convenio%ROWTYPE;
  modo_c text;
  n_items int;
  n_skus int;
  r record;
  s stock_bodega%ROWTYPE;
  linea_n int := 0;
  grupo uuid := gen_random_uuid();
  ids uuid[] := '{}';
  clave text;
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'no_aplica'; END IF;
  IF d.stock_reserva = 'reservado' THEN RETURN 'ya_reservado'; END IF;
  IF d.stock_reserva <> 'sin_reserva' OR d.estado <> 'pendiente' THEN RETURN 'no_aplica'; END IF;
  SELECT modo INTO modo_c FROM convenios_bodega WHERE id = d.convenio_id;
  IF modo_c IS DISTINCT FROM 'bodega' THEN RETURN 'no_aplica'; END IF;

  SELECT count(*) INTO n_items FROM despacho_convenio_items WHERE despacho_id = d.id;
  SELECT count(*) INTO n_skus
  FROM despacho_convenio_items i
  JOIN skus k ON k.empresa_id = d.empresa_duena_id AND upper(k.codigo) = i.sku AND (NOT k.es_kit OR k.archivado_en IS NULL)
  WHERE i.despacho_id = d.id;
  IF n_items = 0 OR n_skus <> n_items THEN RETURN 'sin_sku'; END IF;
  -- Un kit sin componentes en la dueña no se puede despiezar: el despacho
  -- queda 'sin_reserva' y la tarjeta avisa «Kit sin componentes en la
  -- bodega» (se calcula al mostrarla).
  IF EXISTS (
    SELECT 1 FROM despacho_convenio_items i
    JOIN skus k ON k.empresa_id = d.empresa_duena_id AND upper(k.codigo) = i.sku AND k.es_kit AND k.archivado_en IS NULL
    WHERE i.despacho_id = d.id
      AND NOT EXISTS (SELECT 1 FROM kit_componentes kc WHERE kc.empresa_id = d.empresa_duena_id AND kc.sku_kit_id = k.id AND kc.cantidad > 0)
  ) THEN RETURN 'kit_sin_componentes'; END IF;
  -- Kit con otro kit adentro: no se despieza en cadena (sin bucles). Queda
  -- 'sin_reserva' y la tarjeta avisa «Kit con otro kit adentro».
  IF EXISTS (
    SELECT 1 FROM despacho_convenio_items i
    JOIN skus k ON k.empresa_id = d.empresa_duena_id AND upper(k.codigo) = i.sku AND k.es_kit AND k.archivado_en IS NULL
    JOIN kit_componentes kc ON kc.empresa_id = d.empresa_duena_id AND kc.sku_kit_id = k.id AND kc.cantidad > 0
    JOIN skus kk ON kk.id = kc.sku_componente_id AND kk.empresa_id = d.empresa_duena_id AND kk.es_kit
    WHERE i.despacho_id = d.id
  ) THEN RETURN 'kit_anidado'; END IF;
  -- Un despacho devuelto por la dueña y reenviado por la tienda (Refs #855)
  -- se reserva otra vez: la clave del kardex es única por (empresa, clave,
  -- línea), así que la 2.ª reserva lleva sufijo de ronda. La idempotencia
  -- la sigue dando stock_reserva, no la clave.
  clave := _clave_ronda_convenio(d.empresa_duena_id, d.id, 'reserva');

  -- Filas de saldo que falten, y bloqueo de TODAS (en orden de SKU) antes
  -- de mover nada.
  INSERT INTO stock_bodega (empresa_id, bodega_id, sku_id)
  SELECT d.empresa_duena_id, d.bodega_id, c.sku_id
  FROM _componentes_convenio(d.empresa_duena_id, d.id) c
  ON CONFLICT DO NOTHING;
  FOR r IN
    SELECT c.sku_id, c.cantidad
    FROM _componentes_convenio(d.empresa_duena_id, d.id) c
    ORDER BY c.sku_id
  LOOP
    SELECT * INTO s FROM stock_bodega
    WHERE empresa_id = d.empresa_duena_id AND bodega_id = d.bodega_id AND sku_id = r.sku_id FOR UPDATE;
  END LOOP;

  FOR r IN
    SELECT c.sku_id, c.cantidad
    FROM _componentes_convenio(d.empresa_duena_id, d.id) c
    ORDER BY c.sku_id
  LOOP
    linea_n := linea_n + 1;
    UPDATE stock_bodega SET disponible = disponible - r.cantidad, reservado = reservado + r.cantidad, actualizado_ts = now()
    WHERE empresa_id = d.empresa_duena_id AND bodega_id = d.bodega_id AND sku_id = r.sku_id
    RETURNING * INTO s;
    INSERT INTO kardex_movimientos (empresa_id, ts, grupo_id, linea, clave_idempotencia, tipo, origen, bodega_id, sku_id,
      delta_disponible, delta_reservado, delta_en_transito, saldo_disponible, saldo_reservado, saldo_en_transito,
      referencia_id, actor_tipo, usuario_id, nota)
    VALUES (d.empresa_duena_id, now(), grupo, linea_n, clave, 'reserva', 'convenio', d.bodega_id, r.sku_id,
      -r.cantidad, r.cantidad, 0, s.disponible, s.reservado, s.en_transito,
      d.id::text, (CASE WHEN d.creado_por IS NULL THEN 'sistema' ELSE 'persona' END)::actor_tipo, d.creado_por,
      'Apartado por la venta de ' || d.vendedora_nombre || ' · pedido ' || d.numero_pedido);
    ids := ids || r.sku_id;
  END LOOP;
  UPDATE despachos_convenio SET stock_reserva = 'reservado' WHERE id = d.id;
  PERFORM _marcar_sync_stock_convenio(d.empresa_duena_id, ids);
  RETURN 'reservado';
END
$fn$;
REVOKE ALL ON FUNCTION _reservar_stock_convenio(uuid) FROM PUBLIC;

-- Wrapper para la app: solo la VENDEDORA de ese despacho (la sesión) lo
-- reserva, al crearlo.
CREATE OR REPLACE FUNCTION reservar_stock_convenio(p_despacho_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
BEGIN
  IF actual IS NULL OR NOT EXISTS (SELECT 1 FROM despachos_convenio WHERE id = p_despacho_id AND empresa_vendedora_id = actual) THEN
    RAISE EXCEPTION 'Ese despacho no existe.';
  END IF;
  RETURN _reservar_stock_convenio(p_despacho_id);
END
$fn$;
REVOKE ALL ON FUNCTION reservar_stock_convenio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reservar_stock_convenio(uuid) TO app_user;

-- Interna: devuelve al disponible lo apartado de un despacho (si estaba
-- 'reservado') y deja stock_reserva = 'liberado'. No cambia el estado: lo
-- decide quien llama (cancelado por la venta, devuelto por la dueña). El
-- llamador ya tiene la fila bloqueada (FOR UPDATE).
CREATE OR REPLACE FUNCTION _liberar_reserva_convenio(p_despacho_id uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  d despachos_convenio%ROWTYPE;
  r record;
  s stock_bodega%ROWTYPE;
  linea_n int := 0;
  grupo uuid := gen_random_uuid();
  ids uuid[] := '{}';
  clave text;
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF NOT FOUND OR d.stock_reserva <> 'reservado' THEN RETURN; END IF;
  clave := _clave_ronda_convenio(d.empresa_duena_id, d.id, 'liberacion');
  FOR r IN
    SELECT c.sku_id, c.cantidad
    FROM _reservado_convenio(d.empresa_duena_id, d.id) c
    ORDER BY c.sku_id
  LOOP
    linea_n := linea_n + 1;
    UPDATE stock_bodega SET disponible = disponible + r.cantidad, reservado = reservado - r.cantidad, actualizado_ts = now()
    WHERE empresa_id = d.empresa_duena_id AND bodega_id = d.bodega_id AND sku_id = r.sku_id
    RETURNING * INTO s;
    INSERT INTO kardex_movimientos (empresa_id, ts, grupo_id, linea, clave_idempotencia, tipo, origen, bodega_id, sku_id,
      delta_disponible, delta_reservado, delta_en_transito, saldo_disponible, saldo_reservado, saldo_en_transito,
      referencia_id, actor_tipo, usuario_id, nota)
    VALUES (d.empresa_duena_id, now(), grupo, linea_n, clave, 'liberacion', 'convenio', d.bodega_id, r.sku_id,
      r.cantidad, -r.cantidad, 0, s.disponible, s.reservado, s.en_transito,
      d.id::text, 'sistema', NULL,
      'Liberado: ' || p_motivo || ' ' || d.vendedora_nombre || ' · pedido ' || d.numero_pedido);
    ids := ids || r.sku_id;
  END LOOP;
  UPDATE despachos_convenio SET stock_reserva = 'liberado' WHERE id = d.id;
  PERFORM _marcar_sync_stock_convenio(d.empresa_duena_id, ids);
END
$fn$;
REVOKE ALL ON FUNCTION _liberar_reserva_convenio(uuid, text) FROM PUBLIC;

-- Libera lo apartado de un despacho PENDIENTE cuando se cancela la venta y
-- lo marca 'cancelado'. Idempotente: un despacho ya cancelado no libera dos
-- veces; uno despachado no se toca (la mercancía ya salió). Puede cancelarlo
-- la vendedora (la venta se cayó) o la dueña.
CREATE OR REPLACE FUNCTION liberar_stock_convenio(p_despacho_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
  d despachos_convenio%ROWTYPE;
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF actual IS NULL OR NOT FOUND OR actual NOT IN (d.empresa_vendedora_id, d.empresa_duena_id) THEN
    RAISE EXCEPTION 'Ese despacho no existe.';
  END IF;
  IF d.estado = 'cancelado' THEN RETURN 'ya_cancelado'; END IF;
  -- Devuelto por la dueña (Refs #855): la reserva ya se liberó; si la venta
  -- se cae se cierra igual, sin volver a liberar.
  IF d.estado NOT IN ('pendiente', 'devuelto') THEN RETURN 'no_pendiente'; END IF;
  PERFORM _liberar_reserva_convenio(d.id, 'se canceló la venta de');
  UPDATE despachos_convenio SET estado = 'cancelado' WHERE id = d.id;
  RETURN 'cancelado';
END
$fn$;
REVOKE ALL ON FUNCTION liberar_stock_convenio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION liberar_stock_convenio(uuid) TO app_user;

-- «No puedo despachar» (Refs #855): la DUEÑA devuelve a la tienda un
-- despacho pendiente. En una sola transacción libera lo apartado (el
-- negativo desaparece) y guarda motivo, nota, quién y cuándo. Idempotente:
-- uno ya devuelto devuelve 'ya_devuelto' sin tocar nada. La política de
-- UPDATE de la tabla solo deja pasar pendiente → despachado, por eso esto
-- vive acá (SECURITY DEFINER con chequeo de empresa de la sesión). El motivo
-- y el largo de la nota los valida además el CHECK de la tabla.
CREATE OR REPLACE FUNCTION devolver_despacho_convenio(p_despacho_id uuid, p_motivo text, p_nota text, p_usuario uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
  d despachos_convenio%ROWTYPE;
  nota text := NULLIF(btrim(coalesce(p_nota, '')), '');
  -- Quién devolvió: el usuario de la sesión de base; p_usuario solo de
  -- respaldo si la sesión no lo trae (dbComoEmpresa no lo fija).
  usuario uuid := coalesce(NULLIF(current_setting('app.usuario_actual', true), '')::uuid, p_usuario);
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF actual IS NULL OR NOT FOUND OR d.empresa_duena_id <> actual THEN RAISE EXCEPTION 'Ese despacho no existe.'; END IF;
  IF d.estado = 'devuelto' THEN RETURN 'ya_devuelto'; END IF;
  IF d.estado <> 'pendiente' THEN RAISE EXCEPTION 'Ese despacho ya no está pendiente.'; END IF;
  IF p_motivo IS NULL OR p_motivo NOT IN ('sin_stock', 'producto_danado', 'otro') THEN RAISE EXCEPTION 'Elige el motivo.'; END IF;
  IF p_motivo = 'otro' AND nota IS NULL THEN RAISE EXCEPTION 'Escribe una nota para el motivo «Otro».'; END IF;
  PERFORM _liberar_reserva_convenio(d.id, 'la bodega no pudo despachar la venta de');
  UPDATE despachos_convenio
  SET estado = 'devuelto', motivo_devolucion = p_motivo, nota_devolucion = nota, devuelto_por = usuario, devuelto_ts = now()
  WHERE id = d.id;
  RETURN 'devuelto';
END
$fn$;
REVOKE ALL ON FUNCTION devolver_despacho_convenio(uuid, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION devolver_despacho_convenio(uuid, text, text, uuid) TO app_user;

-- «Volver a enviar» (Refs #855): la VENDEDORA manda otra vez a la dueña un
-- despacho devuelto. Es el MISMO registro (el UNIQUE pedido_unico impide uno
-- nuevo): vuelve a 'pendiente', se limpia la devolución (la historia queda
-- en auditoría y kardex) y se reserva de nuevo. Exige el convenio activo,
-- igual que la política de INSERT. Idempotente: uno ya pendiente devuelve
-- 'ya_pendiente'.
CREATE OR REPLACE FUNCTION reenviar_despacho_convenio(p_despacho_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
  d despachos_convenio%ROWTYPE;
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF actual IS NULL OR NOT FOUND OR d.empresa_vendedora_id <> actual THEN RAISE EXCEPTION 'Ese despacho no existe.'; END IF;
  IF d.estado = 'pendiente' THEN RETURN 'ya_pendiente'; END IF;
  IF d.estado <> 'devuelto' THEN RAISE EXCEPTION 'Ese despacho no está devuelto.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM convenios_bodega c WHERE c.id = d.convenio_id AND c.estado = 'activo') THEN
    RAISE EXCEPTION 'Ese convenio ya no está activo.';
  END IF;
  UPDATE despachos_convenio
  SET estado = 'pendiente',
      stock_reserva = CASE WHEN stock_reserva = 'liberado' THEN 'sin_reserva' ELSE stock_reserva END,
      motivo_devolucion = NULL, nota_devolucion = NULL, devuelto_por = NULL, devuelto_ts = NULL
  WHERE id = d.id;
  PERFORM _reservar_stock_convenio(d.id);
  RETURN 'pendiente';
END
$fn$;
REVOKE ALL ON FUNCTION reenviar_despacho_convenio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reenviar_despacho_convenio(uuid) TO app_user;

-- «Lo despacho yo» (Refs #855): la VENDEDORA se queda con un despacho
-- devuelto. Pasa a 'cancelado' sin tocar stock (ya se liberó al devolver) y
-- conserva el motivo: cancelado + motivo_devolucion = cancelado por la
-- tienda. Como el registro sigue existiendo (pedido_unico), el despacho
-- automático no lo vuelve a mandar. Idempotente: 'ya_cancelado'.
CREATE OR REPLACE FUNCTION despachar_yo_convenio(p_despacho_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
  d despachos_convenio%ROWTYPE;
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF actual IS NULL OR NOT FOUND OR d.empresa_vendedora_id <> actual THEN RAISE EXCEPTION 'Ese despacho no existe.'; END IF;
  IF d.estado = 'cancelado' THEN RETURN 'ya_cancelado'; END IF;
  IF d.estado <> 'devuelto' THEN RAISE EXCEPTION 'Ese despacho no está devuelto.'; END IF;
  UPDATE despachos_convenio SET estado = 'cancelado' WHERE id = d.id;
  RETURN 'cancelado';
END
$fn$;
REVOKE ALL ON FUNCTION despachar_yo_convenio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION despachar_yo_convenio(uuid) TO app_user;

-- Despacho marcado por la dueña: convierte lo apartado en salida
-- (confirmación: baja `reservado`, el disponible ya bajó al apartar). Nunca
-- descuenta dos veces: solo actúa si stock_reserva = 'reservado'. Devuelve
-- 'confirmado' o 'sin_reserva' (despacho viejo o de proveedor: el llamador
-- sigue con la salida directa de siempre).
CREATE OR REPLACE FUNCTION confirmar_stock_convenio(p_despacho_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  actual uuid := NULLIF(current_setting('app.empresa_actual', true), '')::uuid;
  d despachos_convenio%ROWTYPE;
  r record;
  s stock_bodega%ROWTYPE;
  linea_n int := 0;
  grupo uuid := gen_random_uuid();
BEGIN
  SELECT * INTO d FROM despachos_convenio WHERE id = p_despacho_id FOR UPDATE;
  IF actual IS NULL OR NOT FOUND OR d.empresa_duena_id <> actual THEN RAISE EXCEPTION 'Ese despacho no existe.'; END IF;
  IF d.estado <> 'pendiente' THEN RAISE EXCEPTION 'Ese despacho ya no está pendiente.'; END IF;
  IF d.stock_reserva <> 'reservado' THEN RETURN 'sin_reserva'; END IF;
  FOR r IN
    SELECT c.sku_id, c.cantidad
    FROM _reservado_convenio(d.empresa_duena_id, d.id) c
    ORDER BY c.sku_id
  LOOP
    linea_n := linea_n + 1;
    UPDATE stock_bodega SET reservado = reservado - r.cantidad, actualizado_ts = now()
    WHERE empresa_id = d.empresa_duena_id AND bodega_id = d.bodega_id AND sku_id = r.sku_id
    RETURNING * INTO s;
    INSERT INTO kardex_movimientos (empresa_id, ts, grupo_id, linea, clave_idempotencia, tipo, origen, bodega_id, sku_id,
      delta_disponible, delta_reservado, delta_en_transito, saldo_disponible, saldo_reservado, saldo_en_transito,
      referencia_id, actor_tipo, usuario_id, nota)
    VALUES (d.empresa_duena_id, now(), grupo, linea_n, 'convenio:' || d.id || ':confirmacion', 'confirmacion', 'convenio', d.bodega_id, r.sku_id,
      0, -r.cantidad, 0, s.disponible, s.reservado, s.en_transito,
      d.id::text, 'sistema', NULL,
      'Despachado: venta de ' || d.vendedora_nombre || ' · pedido ' || d.numero_pedido);
  END LOOP;
  UPDATE despachos_convenio SET stock_reserva = 'confirmado' WHERE id = d.id;
  RETURN 'confirmado';
END
$fn$;
REVOKE ALL ON FUNCTION confirmar_stock_convenio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION confirmar_stock_convenio(uuid) TO app_user;

-- Backfill (idempotente): despachos pendientes anteriores a la reserva.
-- Desde la regla del 4-dic la reserva ya no exige stock (deja el disponible
-- en negativo), así que SOLO se reservan despachos VIVOS: no Full (ni por
-- tipo_envio, ni por forma_entrega, ni por la logística del envío), venta no
-- cancelada, envío de ML que aún no salió (ni shipped/delivered/cancelled/
-- not_delivered, ni recogido/entregado al transportador) y creados en las
-- últimas 72 horas. Los demás (viejos, Full, ya salidos o cancelados) se
-- quedan 'sin_reserva' y esperan el cierre de despachos; los que no tienen
-- SKU en la dueña también ('sin_sku'), y la salida se descuenta al marcar
-- despachado. Las pruebas ejecutan este mismo bloque
-- (db/rls-convenio-stock-negativo.test.ts): no cambiar el marcador inicial.
DO $$
DECLARE x record;
BEGIN
  FOR x IN
    SELECT d.id
    FROM despachos_convenio d
    WHERE d.estado = 'pendiente'
      AND d.stock_reserva = 'sin_reserva'
      AND d.creado_ts >= now() - interval '72 hours'
      AND d.tipo_envio IS DISTINCT FROM 'fulfillment'
      AND NOT EXISTS (
        SELECT 1 FROM pedidos_finanzas f
        WHERE f.empresa_id = d.empresa_vendedora_id AND f.pedido_id = d.pedido_id
          AND (f.forma_entrega::text = 'full_ml' OR f.cancelada)
      )
      AND NOT EXISTS (
        SELECT 1 FROM despachos_ml m
        WHERE m.empresa_id = d.empresa_vendedora_id AND m.pedido_id = d.pedido_id
          AND (m.logistic_type::text = 'fulfillment'
            OR m.status IN ('shipped', 'delivered', 'cancelled', 'not_delivered')
            OR m.substatus IN ('picked_up', 'dropped_off', 'out_for_delivery', 'at_the_door'))
      )
    ORDER BY d.creado_ts
  LOOP
    PERFORM _reservar_stock_convenio(x.id);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- Consejo Zilonix, Agentes y Oficina (5-dic, migración 0081).
-- Tablas de la plataforma (sin empresa_id), SOLO del superadmin:
-- · app_user NO recibe ningún permiso — ningún módulo de clientes las ve.
-- · superadmin_user: nunca DELETE. Un agente se apaga (activo = false);
--   el historial de prompts, el log de herramientas, los mensajes y la
--   memoria son solo de agregar (sin UPDATE).
-- La política es FOR ALL con USING (true): lo que limita cada comando es
-- el GRANT de abajo, no la política.
-- ---------------------------------------------------------------------
ALTER TABLE agentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentes FORCE ROW LEVEL SECURITY;
ALTER TABLE agentes_prompt_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentes_prompt_historial FORCE ROW LEVEL SECURITY;
ALTER TABLE consejo_sesiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE consejo_sesiones FORCE ROW LEVEL SECURITY;
ALTER TABLE consejo_mensajes ENABLE ROW LEVEL SECURITY;
ALTER TABLE consejo_mensajes FORCE ROW LEVEL SECURITY;
ALTER TABLE agentes_ejecuciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentes_ejecuciones FORCE ROW LEVEL SECURITY;
ALTER TABLE agentes_herramientas_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentes_herramientas_log FORCE ROW LEVEL SECURITY;
ALTER TABLE agentes_memoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentes_memoria FORCE ROW LEVEL SECURITY;

REVOKE ALL ON agentes, agentes_prompt_historial, consejo_sesiones, consejo_mensajes,
  agentes_ejecuciones, agentes_herramientas_log, agentes_memoria FROM PUBLIC;
REVOKE ALL ON agentes, agentes_prompt_historial, consejo_sesiones, consejo_mensajes,
  agentes_ejecuciones, agentes_herramientas_log, agentes_memoria FROM app_user;

GRANT SELECT, INSERT, UPDATE ON agentes, consejo_sesiones, agentes_ejecuciones TO superadmin_user;
GRANT SELECT, INSERT ON agentes_prompt_historial, consejo_mensajes, agentes_herramientas_log, agentes_memoria TO superadmin_user;

DROP POLICY IF EXISTS agentes_superadmin ON agentes;
CREATE POLICY agentes_superadmin ON agentes FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS agentes_prompt_historial_superadmin ON agentes_prompt_historial;
CREATE POLICY agentes_prompt_historial_superadmin ON agentes_prompt_historial FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS consejo_sesiones_superadmin ON consejo_sesiones;
CREATE POLICY consejo_sesiones_superadmin ON consejo_sesiones FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS consejo_mensajes_superadmin ON consejo_mensajes;
CREATE POLICY consejo_mensajes_superadmin ON consejo_mensajes FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS agentes_ejecuciones_superadmin ON agentes_ejecuciones;
CREATE POLICY agentes_ejecuciones_superadmin ON agentes_ejecuciones FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS agentes_herramientas_log_superadmin ON agentes_herramientas_log;
CREATE POLICY agentes_herramientas_log_superadmin ON agentes_herramientas_log FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS agentes_memoria_superadmin ON agentes_memoria;
CREATE POLICY agentes_memoria_superadmin ON agentes_memoria FOR ALL TO superadmin_user USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------
-- Claves de IA, precios y consumo (5-dic, migración 0082). Mismo molde que
-- las tablas del consejo: solo superadmin_user, app_user sin ningún permiso.
-- · claves_ia: nunca DELETE; solo se puede cambiar `activa` y `ultimo_uso`
--   (la clave cifrada y su dueño no se editan: se crea otra).
-- · ia_precios: editable (precio por millón de tokens), nunca DELETE.
-- · ia_consumo: solo de agregar.
-- ---------------------------------------------------------------------
ALTER TABLE claves_ia ENABLE ROW LEVEL SECURITY;
ALTER TABLE claves_ia FORCE ROW LEVEL SECURITY;
ALTER TABLE ia_precios ENABLE ROW LEVEL SECURITY;
ALTER TABLE ia_precios FORCE ROW LEVEL SECURITY;
ALTER TABLE ia_consumo ENABLE ROW LEVEL SECURITY;
ALTER TABLE ia_consumo FORCE ROW LEVEL SECURITY;

REVOKE ALL ON claves_ia, ia_precios, ia_consumo FROM PUBLIC;
REVOKE ALL ON claves_ia, ia_precios, ia_consumo FROM app_user;

GRANT SELECT, INSERT ON claves_ia TO superadmin_user;
GRANT UPDATE (activa, ultimo_uso) ON claves_ia TO superadmin_user;
GRANT SELECT, INSERT, UPDATE ON ia_precios TO superadmin_user;
GRANT SELECT, INSERT ON ia_consumo TO superadmin_user;

DROP POLICY IF EXISTS claves_ia_superadmin ON claves_ia;
CREATE POLICY claves_ia_superadmin ON claves_ia FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS ia_precios_superadmin ON ia_precios;
CREATE POLICY ia_precios_superadmin ON ia_precios FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS ia_consumo_superadmin ON ia_consumo;
CREATE POLICY ia_consumo_superadmin ON ia_consumo FOR ALL TO superadmin_user USING (true) WITH CHECK (true);
