ALTER TABLE "publicaciones" ADD COLUMN "sku_ml" text;--> statement-breakpoint
ALTER TABLE "publicaciones" ADD COLUMN "sku_ml_sincronizado_ts" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "publicaciones" ADD COLUMN "ultimo_error_sku_ml" text;--> statement-breakpoint
ALTER TABLE "publicaciones" ADD CONSTRAINT "publicaciones_empresa_id_unica" UNIQUE("empresa_id","id");--> statement-breakpoint
ALTER TABLE "publicaciones" ADD CONSTRAINT "publicaciones_sku_ml_normalizado" CHECK ("publicaciones"."sku_ml" IS NULL OR ("publicaciones"."sku_ml" = upper(btrim("publicaciones"."sku_ml")) AND "publicaciones"."sku_ml" <> ''));