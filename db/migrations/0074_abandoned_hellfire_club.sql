CREATE TABLE IF NOT EXISTS "publicaciones_variaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"publicacion_id" uuid NOT NULL,
	"variation_id_externo" text NOT NULL,
	"sku" text,
	CONSTRAINT "publicaciones_variaciones_publicacion_variacion_unica" UNIQUE("publicacion_id","variation_id_externo"),
	CONSTRAINT "publicaciones_variaciones_sku_normalizado" CHECK ("publicaciones_variaciones"."sku" IS NULL OR ("publicaciones_variaciones"."sku" = upper(btrim("publicaciones_variaciones"."sku")) AND "publicaciones_variaciones"."sku" <> ''))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "publicaciones_variaciones" ADD CONSTRAINT "publicaciones_variaciones_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "publicaciones_variaciones" ADD CONSTRAINT "publicaciones_variaciones_publicacion_misma_empresa_fk" FOREIGN KEY ("empresa_id","publicacion_id") REFERENCES "public"."publicaciones"("empresa_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "publicaciones_variaciones_empresa_publicacion_idx" ON "publicaciones_variaciones" USING btree ("empresa_id","publicacion_id");