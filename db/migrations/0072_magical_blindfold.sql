CREATE TABLE IF NOT EXISTS "pedidos_falabella_eventos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"pedido_falabella_id" uuid NOT NULL,
	"estado" text NOT NULL,
	"estado_anterior" text,
	"ts" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "pedidos_falabella_eventos" ADD CONSTRAINT "pedidos_falabella_eventos_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "pedidos_falabella_eventos" ADD CONSTRAINT "pedidos_falabella_eventos_pedido_misma_empresa_fk" FOREIGN KEY ("empresa_id","pedido_falabella_id") REFERENCES "public"."pedidos_falabella"("empresa_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedidos_falabella_eventos_empresa_ts_idx" ON "pedidos_falabella_eventos" USING btree ("empresa_id","ts");