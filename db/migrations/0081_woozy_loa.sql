CREATE TABLE IF NOT EXISTS "agentes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"rol" text NOT NULL,
	"area" text NOT NULL,
	"proveedor" text NOT NULL,
	"modelo" text NOT NULL,
	"prompt_sistema" text NOT NULL,
	"herramientas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"permisos" text DEFAULT 'lectura' NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"origen_clave" text DEFAULT 'empresa' NOT NULL,
	"clave_ia_id" uuid,
	"creado_por" uuid,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agentes_nombre_valido" CHECK (length(trim("agentes"."nombre")) between 1 and 80),
	CONSTRAINT "agentes_area_valida" CHECK ("agentes"."area" in ('consejo', 'bodega', 'finanzas', 'comunidad', 'operacion', 'plataforma', 'calidad', 'seguridad', 'alianzas')),
	CONSTRAINT "agentes_proveedor_valido" CHECK ("agentes"."proveedor" in ('anthropic', 'xai', 'openai')),
	CONSTRAINT "agentes_permisos_validos" CHECK ("agentes"."permisos" in ('lectura', 'lectura_escritura')),
	CONSTRAINT "agentes_origen_clave_valido" CHECK ("agentes"."origen_clave" in ('empresa', 'personal')),
	CONSTRAINT "agentes_clave_coherente" CHECK (("agentes"."origen_clave" = 'personal') = ("agentes"."clave_ia_id" is not null)),
	CONSTRAINT "agentes_herramientas_lista" CHECK (jsonb_typeof("agentes"."herramientas") = 'array'),
	CONSTRAINT "agentes_prompt_largo" CHECK (char_length("agentes"."prompt_sistema") <= 50000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agentes_ejecuciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agente_id" uuid NOT NULL,
	"estado" text NOT NULL,
	"descripcion" text NOT NULL,
	"sesion_id" uuid,
	"inicio_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"fin_ts" timestamp with time zone,
	"resultado_resumen" text,
	"error" text,
	CONSTRAINT "agentes_ejecuciones_estado_valido" CHECK ("agentes_ejecuciones"."estado" in ('trabajando', 'esperando_respuesta', 'en_reunion', 'terminado', 'error'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agentes_herramientas_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agente_id" uuid NOT NULL,
	"herramienta" text NOT NULL,
	"parametros" jsonb,
	"resultado_resumen" text,
	"ok" boolean NOT NULL,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agentes_memoria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agente_id" uuid,
	"contenido" text NOT NULL,
	"fuente" text NOT NULL,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agentes_prompt_historial" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agente_id" uuid NOT NULL,
	"prompt_sistema" text NOT NULL,
	"creado_por" uuid,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consejo_mensajes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sesion_id" uuid NOT NULL,
	"autor_tipo" text NOT NULL,
	"agente_id" uuid,
	"usuario_id" uuid,
	"ronda" integer NOT NULL,
	"contenido" text NOT NULL,
	"tokens_entrada" integer,
	"tokens_salida" integer,
	"costo_usd" numeric(12, 6),
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consejo_mensajes_autor_valido" CHECK ("consejo_mensajes"."autor_tipo" in ('humano', 'agente')),
	CONSTRAINT "consejo_mensajes_autor_coherente" CHECK (("consejo_mensajes"."autor_tipo" = 'agente' and "consejo_mensajes"."agente_id" is not null) or ("consejo_mensajes"."autor_tipo" = 'humano' and "consejo_mensajes"."agente_id" is null)),
	CONSTRAINT "consejo_mensajes_ronda_valida" CHECK ("consejo_mensajes"."ronda" between 0 and 3),
	CONSTRAINT "consejo_mensajes_costo_valido" CHECK ("consejo_mensajes"."costo_usd" is null or "consejo_mensajes"."costo_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consejo_sesiones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tema" text NOT NULL,
	"estado" text DEFAULT 'abierta' NOT NULL,
	"resumen_final" text,
	"creado_por" uuid,
	"creado_ts" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consejo_sesiones_estado_valido" CHECK ("consejo_sesiones"."estado" in ('abierta', 'ronda_1', 'ronda_2', 'cierre', 'cerrada', 'error')),
	CONSTRAINT "consejo_sesiones_tema_valido" CHECK (length(trim("consejo_sesiones"."tema")) between 1 and 2000)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes" ADD CONSTRAINT "agentes_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes_ejecuciones" ADD CONSTRAINT "agentes_ejecuciones_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes_ejecuciones" ADD CONSTRAINT "agentes_ejecuciones_sesion_id_consejo_sesiones_id_fk" FOREIGN KEY ("sesion_id") REFERENCES "public"."consejo_sesiones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes_herramientas_log" ADD CONSTRAINT "agentes_herramientas_log_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes_memoria" ADD CONSTRAINT "agentes_memoria_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes_prompt_historial" ADD CONSTRAINT "agentes_prompt_historial_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agentes_prompt_historial" ADD CONSTRAINT "agentes_prompt_historial_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consejo_mensajes" ADD CONSTRAINT "consejo_mensajes_sesion_id_consejo_sesiones_id_fk" FOREIGN KEY ("sesion_id") REFERENCES "public"."consejo_sesiones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consejo_mensajes" ADD CONSTRAINT "consejo_mensajes_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consejo_mensajes" ADD CONSTRAINT "consejo_mensajes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consejo_sesiones" ADD CONSTRAINT "consejo_sesiones_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agentes_nombre_unico" ON "agentes" USING btree (lower("nombre"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agentes_ejecuciones_agente_idx" ON "agentes_ejecuciones" USING btree ("agente_id","inicio_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agentes_herramientas_log_agente_idx" ON "agentes_herramientas_log" USING btree ("agente_id","creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agentes_memoria_agente_idx" ON "agentes_memoria" USING btree ("agente_id","creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agentes_prompt_historial_agente_idx" ON "agentes_prompt_historial" USING btree ("agente_id","creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consejo_mensajes_sesion_idx" ON "consejo_mensajes" USING btree ("sesion_id","creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consejo_mensajes_agente_idx" ON "consejo_mensajes" USING btree ("agente_id","creado_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consejo_sesiones_creado_idx" ON "consejo_sesiones" USING btree ("creado_ts");