ALTER TABLE "despachos_convenio" DROP CONSTRAINT "despachos_convenio_estado_valido";--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD COLUMN "stock_reserva" text DEFAULT 'sin_reserva' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_stock_ml" ADD COLUMN "intentos" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_stock_ml" ADD COLUMN "proximo_intento_ts" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_stock_reserva_valida" CHECK ("despachos_convenio"."stock_reserva" in ('sin_reserva', 'reservado', 'confirmado', 'liberado'));--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_estado_valido" CHECK ("despachos_convenio"."estado" in ('pendiente', 'despachado', 'cancelado'));