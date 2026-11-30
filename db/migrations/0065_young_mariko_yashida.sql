CREATE TYPE "public"."visibilidad_bodega" AS ENUM('privada', 'publica');--> statement-breakpoint
ALTER TYPE "public"."origen_movimiento" ADD VALUE 'convenio';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "convenios_bodega" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bodega_id" uuid NOT NULL,
	"empresa_duena_id" uuid NOT NULL,
	"empresa_vendedora_id" uuid NOT NULL,
	"bodega_nombre" text NOT NULL,
	"duena_nombre" text NOT NULL,
	"vendedora_nombre" text NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"solicitado_por" uuid,
	"decidido_por" uuid,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"decidido_ts" timestamp with time zone,
	"actualizado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "convenios_bodega_bodega_vendedora_unico" UNIQUE("bodega_id","empresa_vendedora_id"),
	CONSTRAINT "convenios_bodega_estado_valido" CHECK ("convenios_bodega"."estado" in ('pendiente', 'activo', 'pausado', 'rechazado', 'revocado')),
	CONSTRAINT "convenios_bodega_distintas_empresas" CHECK ("convenios_bodega"."empresa_duena_id" <> "convenios_bodega"."empresa_vendedora_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "despacho_convenio_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"despacho_id" uuid NOT NULL,
	"empresa_duena_id" uuid NOT NULL,
	"empresa_vendedora_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"titulo" text,
	"cantidad" integer NOT NULL,
	"precio_unitario" numeric(14, 2),
	CONSTRAINT "despacho_convenio_items_cantidad_positiva" CHECK ("despacho_convenio_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "despachos_convenio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"convenio_id" uuid NOT NULL,
	"bodega_id" uuid NOT NULL,
	"empresa_duena_id" uuid NOT NULL,
	"empresa_vendedora_id" uuid NOT NULL,
	"pedido_id" uuid NOT NULL,
	"numero_pedido" text NOT NULL,
	"tipo_envio" text,
	"vendedora_nombre" text NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"guia" text,
	"creado_por" uuid,
	"despachado_por" uuid,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"despachado_ts" timestamp with time zone,
	CONSTRAINT "despachos_convenio_pedido_unico" UNIQUE("empresa_vendedora_id","pedido_id"),
	CONSTRAINT "despachos_convenio_estado_valido" CHECK ("despachos_convenio"."estado" in ('pendiente', 'despachado'))
);
--> statement-breakpoint
ALTER TABLE "bodegas" ADD COLUMN "visibilidad" "visibilidad_bodega" DEFAULT 'privada' NOT NULL;--> statement-breakpoint
ALTER TABLE "bodegas" ADD COLUMN "ciudad" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_bodega_id_bodegas_id_fk" FOREIGN KEY ("bodega_id") REFERENCES "public"."bodegas"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_empresa_duena_id_empresas_id_fk" FOREIGN KEY ("empresa_duena_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_empresa_vendedora_id_empresas_id_fk" FOREIGN KEY ("empresa_vendedora_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_solicitado_por_usuarios_id_fk" FOREIGN KEY ("solicitado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "convenios_bodega" ADD CONSTRAINT "convenios_bodega_decidido_por_usuarios_id_fk" FOREIGN KEY ("decidido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despacho_convenio_items" ADD CONSTRAINT "despacho_convenio_items_despacho_id_despachos_convenio_id_fk" FOREIGN KEY ("despacho_id") REFERENCES "public"."despachos_convenio"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despacho_convenio_items" ADD CONSTRAINT "despacho_convenio_items_empresa_duena_id_empresas_id_fk" FOREIGN KEY ("empresa_duena_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despacho_convenio_items" ADD CONSTRAINT "despacho_convenio_items_empresa_vendedora_id_empresas_id_fk" FOREIGN KEY ("empresa_vendedora_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_convenio_id_convenios_bodega_id_fk" FOREIGN KEY ("convenio_id") REFERENCES "public"."convenios_bodega"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_bodega_id_bodegas_id_fk" FOREIGN KEY ("bodega_id") REFERENCES "public"."bodegas"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_empresa_duena_id_empresas_id_fk" FOREIGN KEY ("empresa_duena_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_empresa_vendedora_id_empresas_id_fk" FOREIGN KEY ("empresa_vendedora_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_despachado_por_usuarios_id_fk" FOREIGN KEY ("despachado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "convenios_bodega_duena_idx" ON "convenios_bodega" USING btree ("empresa_duena_id","estado");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "convenios_bodega_vendedora_idx" ON "convenios_bodega" USING btree ("empresa_vendedora_id","estado");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "despacho_convenio_items_despacho_idx" ON "despacho_convenio_items" USING btree ("despacho_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "despachos_convenio_duena_idx" ON "despachos_convenio" USING btree ("empresa_duena_id","estado","creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "despachos_convenio_vendedora_idx" ON "despachos_convenio" USING btree ("empresa_vendedora_id","creado_ts");