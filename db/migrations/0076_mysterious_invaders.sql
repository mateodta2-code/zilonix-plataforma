CREATE TABLE IF NOT EXISTS "listados_falabella" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"cuenta_falabella_id" uuid NOT NULL,
	"sku_vendedor" text NOT NULL,
	"sku_normalizado" text NOT NULL,
	"nombre" text,
	"estado_venta" text DEFAULT 'desconocido' NOT NULL,
	"publicado" boolean,
	"qc_status" text,
	"stock_falabella" integer,
	"stock_fbf" integer,
	"precio" numeric(14, 2),
	"precio_oferta" numeric(14, 2),
	"url" text,
	"imagen_url" text,
	"vigente" boolean DEFAULT true NOT NULL,
	"visto_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listados_falabella_cuenta_sku_unico" UNIQUE("cuenta_falabella_id","sku_vendedor"),
	CONSTRAINT "listados_falabella_sku_normalizado" CHECK ("listados_falabella"."sku_normalizado" = upper(btrim("listados_falabella"."sku_normalizado")) AND "listados_falabella"."sku_normalizado" <> ''),
	CONSTRAINT "listados_falabella_estado_valido" CHECK ("listados_falabella"."estado_venta" IN ('active', 'inactive', 'deleted', 'desconocido')),
	CONSTRAINT "listados_falabella_url_https" CHECK ("listados_falabella"."url" IS NULL OR "listados_falabella"."url" LIKE 'https://%'),
	CONSTRAINT "listados_falabella_imagen_url_https" CHECK ("listados_falabella"."imagen_url" IS NULL OR "listados_falabella"."imagen_url" LIKE 'https://%')
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "listados_falabella" ADD CONSTRAINT "listados_falabella_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "listados_falabella" ADD CONSTRAINT "listados_falabella_cuenta_empresa_fk" FOREIGN KEY ("empresa_id","cuenta_falabella_id") REFERENCES "public"."cuentas_falabella"("empresa_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "listados_falabella_empresa_cuenta_estado_idx" ON "listados_falabella" USING btree ("empresa_id","cuenta_falabella_id","estado_venta");