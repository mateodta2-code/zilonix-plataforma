### 2026-12-02 — Falabella: panel «Publicado vs stock», solo lectura (Refs #847)

- Nuevo panel en `/panel/falabella/stock` (entrada desde la tarjeta de Falabella en Conectar marketplaces): compara lo que está publicado en Falabella con el stock real en Seller. Arriba, conteos de activos sin stock, bajo el mínimo (3 por ahora), sin cruce y desfasados; abajo, la tabla por SKU con foto, SKU de Falabella, SKU de la maestra y cómo se cruzó (código exacto, alias, combo X2/X3 o inventario), estado en Falabella, stock en Falabella, stock propio, stock de convenio, diferencia y estado. Filtros por texto, cuenta, estado y «Solo activos».
- Botón «Actualizar desde Falabella» (permiso inventario.modificar): lee los listados con GetProducts y los guarda; no vuelve a pedir una cuenta actualizada hace menos de 2 minutos y deja registro en auditoría solo con conteos.
- Este cambio **no escribe nada en Falabella**: solo lee.
- Migración `0076_mysterious_invaders`: tabla nueva `listados_falabella` con RLS por empresa (`db/rls-setup.sql`).
