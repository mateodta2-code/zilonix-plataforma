# Cron de stock a Mercado Libre (refs #855)

`POST /api/trabajos/stock` (`app/api/trabajos/stock/route.ts`) lista las empresas con SKU pendientes (`sync_stock_ml.pendiente_desde_ts` con al menos `ESPERA_MS` y fuera de espera de reintento) y llama a `sincronizarStockMlEmpresa` por cada una, con su RLS normal. Venta, cancelación, reposición y reserva de convenio **solo marcan pendiente**; este cron es lo único que envía. Una vendedora con convenio de bodega publica lo suyo más lo que hay en la bodega de la dueña (`stock_bodega_convenio()`).

Reintentos: si ML rechaza o falla, el SKU sigue pendiente y `proximo_intento_ts` sube con espera creciente (1, 2, 4… min, tope 6 h). Solo un envío aceptado por ML borra la marca. Full y variaciones siguen excluidas (su motivo queda en `ultimo_resultado`).

Puerta: `STOCK_TRABAJADOR_SECRET` en la cabecera `x-stock-trabajador-secret` (`timingSafeEqual`). Conexión: `DATABASE_URL_STOCK` (`stock_trabajador_user`): solo `SELECT (empresa_id, pendiente_desde_ts, proximo_intento_ts)` de `sync_stock_ml`.

## Pasos para Mateo (una vez en staging y otra en producción)
1. Crear a mano el rol `stock_trabajador_user` (LOGIN, con una contraseña real que nunca va al repo ni a un chat) y dejar que el deploy aplique `db/rls-setup.sql`. En producción el rol debe existir ANTES de correr `rls-setup.sql`, y `rls-setup.sql` debe correrse ANTES de desplegar el código nuevo (el código llama a `marcar_sync_stock_convenio` en todo movimiento de inventario).
2. En Railway: `DATABASE_URL_STOCK` y `STOCK_TRABAJADOR_SECRET` (solo nombres aquí; valores en Railway).
3. Secreto de GitHub Actions `STOCK_TRABAJADOR_SECRET_STAGING` (mismo valor que el de Railway).
4. Agregar `.github/workflows/sincronizar-stock-ml.yml` (la app de GitHub no puede crear workflows): cron `*/5 * * * *`, `curl -X POST --max-time 120 -H "x-stock-trabajador-secret: $SECRETO" $URL/api/trabajos/stock`, con `concurrency` para que no se superponga.
5. En `.github/workflows/ci.yml`, agregar `DATABASE_URL_STOCK: postgresql://stock_trabajador_user:falabella_trabajador_user_ci@localhost:5432/railway` (el marcador comparte la contraseña de CI con Falabella) para activar las pruebas del rol.
