### 2026-12-01 — La vendedora ve el stock de sus SKU en la bodega con convenio (Refs #830)

- En Configuración → Bodegas, sección «Convenios con otras empresas», hay una tarjeta nueva **«Stock en bodegas con convenio»**, de solo lectura.
- Solo aparece con un convenio **aprobado en modo Bodega**. En modo Proveedor, pendiente, pausado, rechazado o revocado no muestra nada.
- La vendedora ve, por bodega: la dueña, el SKU, el nombre del producto, la foto y las unidades **disponibles** hoy. Solo de **sus** SKU: los de su maestra de costos y los que ya envió por ese convenio. Lo ve antes del primer envío. Si la dueña tiene el SKU pero sin saldo, sale con 0.
- Columna **«Mi costo»**: el costo de compra de la maestra de la propia vendedora. Nunca el costo de la dueña.
- Nunca ve el resto del inventario de la dueña, ni sus costos, kardex, reservado, en tránsito, otras bodegas u otros vendedores. La vendedora sigue sin poder leer directamente el stock de la dueña.
- Sin migración de Drizzle: función nueva `stock_bodega_convenio()` en `db/rls-setup.sql`. Staging la aplica al desplegar; en producción la corre Mateo.
