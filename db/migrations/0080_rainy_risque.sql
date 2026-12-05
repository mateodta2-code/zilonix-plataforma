ALTER TABLE "despachos_convenio" DROP CONSTRAINT "despachos_convenio_estado_valido";--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD COLUMN "motivo_devolucion" text;--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD COLUMN "nota_devolucion" text;--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD COLUMN "devuelto_por" uuid;--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD COLUMN "devuelto_ts" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_devuelto_por_usuarios_id_fk" FOREIGN KEY ("devuelto_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_motivo_devolucion_valido" CHECK ("despachos_convenio"."motivo_devolucion" is null or "despachos_convenio"."motivo_devolucion" in ('sin_stock', 'producto_danado', 'otro'));--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_nota_devolucion_largo" CHECK ("despachos_convenio"."nota_devolucion" is null or char_length("despachos_convenio"."nota_devolucion") <= 300);--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_estado_valido" CHECK ("despachos_convenio"."estado" in ('pendiente', 'despachado', 'cancelado', 'devuelto'));