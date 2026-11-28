- **2026-11-28** — Ventas que no se guardaban: un 403 al leer la publicación tumbaba la venta entera.

  **Bug real (staging, cuenta MTTIENDA):** «Traer ventas de este mes» leyó 331 órdenes y 69 fallaron (Actividad: «Ventas leídas 331, guardadas 262, congeladas 243, con error 69»). Por eso faltaban ventas en Finanzas → Ventas y utilidad, como la #2000019844124322, encontrada en la auditoría M&T Tienda vs Zilonix OS. Logs de Railway: `[lib/ml/cliente] /items — 403` y luego `[ventas-finanzas] la orden … no se pudo guardar: Mercado Libre no le da permiso a esta aplicación para esta consulta.`

  **Causa:** `leerPublicaciones` (`lib/ml/ventas-finanzas.ts`) ya daba la publicación por opcional (foto y SKU de respaldo), pero solo miraba `resp.ok`. `pedirLecturaMl` no devuelve `{ok:false}` ante un 403 o un 5xx: lanza `MlSinPermisoAppError` / `MlNoDisponibleError`, y nadie los atrapaba.

  **Corrección:** esos dos errores se toleran como «sin publicación»: la venta se guarda sin foto y con el SKU de la orden, y queda un aviso en el log. El 429 (corta la cuenta) y el 401 (conexión vencida) se siguen propagando como antes. Por qué ML niega ciertas publicaciones no se adivina: la corrección no depende de eso.

  Prueba nueva en `lib/ml/ventas-finanzas.test.ts` (corre en CI con Postgres): una venta con 403 y otra con 500 en `/items` se guardan las dos, sin foto y con su SKU.

  **Después de mergear:** en staging, «Traer ventas de este mes» (MTTIENDA) y revisar en Actividad que «con error» quede en 0 o cerca. Las ventas que faltaban aparecen solas.
