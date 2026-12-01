ALTER TABLE "convenios_bodega" ADD COLUMN "modo" text DEFAULT 'bodega' NOT NULL;--> statement-breakpoint
ALTER TABLE "convenios_bodega" ADD COLUMN "tercero_id" uuid;--> statement-breakpoint
ALTER TABLE "convenios_bodega" ADD COLUMN "tercero_nombre" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_tercero_vendedora_fk" FOREIGN KEY ("empresa_vendedora_id","tercero_id") REFERENCES "public"."terceros"("empresa_id","id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "convenios_bodega_proveedor_vigente_unico" ON "convenios_bodega" USING btree ("empresa_vendedora_id","tercero_id") WHERE "convenios_bodega"."modo" = 'proveedor' and "convenios_bodega"."estado" in ('pendiente', 'activo', 'pausado');--> statement-breakpoint
ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_modo_valido" CHECK (("convenios_bodega"."modo" = 'bodega' and "convenios_bodega"."tercero_id" is null) or ("convenios_bodega"."modo" = 'proveedor' and "convenios_bodega"."tercero_id" is not null));