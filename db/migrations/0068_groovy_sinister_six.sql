CREATE TABLE IF NOT EXISTS "metas_ventas_dia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"moneda" text DEFAULT 'COP' NOT NULL,
	"actualizada_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizada_por" uuid,
	CONSTRAINT "metas_ventas_dia_empresa_moneda_unica" UNIQUE("empresa_id","moneda"),
	CONSTRAINT "metas_ventas_dia_monto_positivo" CHECK ("metas_ventas_dia"."monto" > 0)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "metas_ventas_dia" ADD CONSTRAINT "metas_ventas_dia_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "metas_ventas_dia" ADD CONSTRAINT "metas_ventas_dia_actualizada_por_usuarios_id_fk" FOREIGN KEY ("actualizada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
