CREATE TABLE IF NOT EXISTS "claves_ia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid,
	"proveedor" text NOT NULL,
	"alias" text NOT NULL,
	"clave_cifrada" jsonb NOT NULL,
	"ultimos_4" text NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"ultimo_uso" timestamp with time zone,
	CONSTRAINT "claves_ia_proveedor_valido" CHECK ("claves_ia"."proveedor" in ('anthropic', 'xai', 'openai')),
	CONSTRAINT "claves_ia_alias_valido" CHECK (length(trim("claves_ia"."alias")) between 1 and 60),
	CONSTRAINT "claves_ia_ultimos4_valido" CHECK (char_length("claves_ia"."ultimos_4") between 1 and 4)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ia_consumo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agente_id" uuid,
	"clave_ia_id" uuid,
	"origen" text NOT NULL,
	"proveedor" text NOT NULL,
	"modelo" text NOT NULL,
	"contexto" text NOT NULL,
	"sesion_id" uuid,
	"tokens_entrada" integer DEFAULT 0 NOT NULL,
	"tokens_salida" integer DEFAULT 0 NOT NULL,
	"costo_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ia_consumo_origen_valido" CHECK ("ia_consumo"."origen" in ('empresa', 'personal')),
	CONSTRAINT "ia_consumo_contexto_valido" CHECK ("ia_consumo"."contexto" in ('consejo', 'prueba', 'herramienta')),
	CONSTRAINT "ia_consumo_costo_valido" CHECK ("ia_consumo"."costo_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ia_precios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proveedor" text NOT NULL,
	"modelo" text NOT NULL,
	"usd_entrada_millon" numeric(12, 4) NOT NULL,
	"usd_salida_millon" numeric(12, 4) NOT NULL,
	"actualizado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ia_precios_proveedor_valido" CHECK ("ia_precios"."proveedor" in ('anthropic', 'xai', 'openai')),
	CONSTRAINT "ia_precios_no_negativo" CHECK ("ia_precios"."usd_entrada_millon" >= 0 and "ia_precios"."usd_salida_millon" >= 0)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "claves_ia" ADD CONSTRAINT "claves_ia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ia_consumo" ADD CONSTRAINT "ia_consumo_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ia_consumo" ADD CONSTRAINT "ia_consumo_clave_ia_id_claves_ia_id_fk" FOREIGN KEY ("clave_ia_id") REFERENCES "public"."claves_ia"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ia_consumo" ADD CONSTRAINT "ia_consumo_sesion_id_consejo_sesiones_id_fk" FOREIGN KEY ("sesion_id") REFERENCES "public"."consejo_sesiones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "claves_ia_usuario_idx" ON "claves_ia" USING btree ("usuario_id","proveedor");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ia_consumo_fecha_idx" ON "ia_consumo" USING btree ("creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ia_consumo_agente_idx" ON "ia_consumo" USING btree ("agente_id","creado_ts");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ia_precios_proveedor_modelo_unico" ON "ia_precios" USING btree ("proveedor","modelo");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes" ADD CONSTRAINT "agentes_clave_ia_id_claves_ia_id_fk" FOREIGN KEY ("clave_ia_id") REFERENCES "public"."claves_ia"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
