CREATE TABLE IF NOT EXISTS "suscripciones_push" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suscripciones_push_endpoint_https" CHECK ("suscripciones_push"."endpoint" ~ '^https://' and char_length("suscripciones_push"."endpoint") <= 1000),
	CONSTRAINT "suscripciones_push_claves_largo" CHECK (char_length("suscripciones_push"."p256dh") <= 200 and char_length("suscripciones_push"."auth") <= 100)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripciones_push" ADD CONSTRAINT "suscripciones_push_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripciones_push" ADD CONSTRAINT "suscripciones_push_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suscripciones_push_empresa_endpoint_unica" ON "suscripciones_push" USING btree ("empresa_id","endpoint");