ALTER TABLE "despachos_convenio" DROP CONSTRAINT "despachos_convenio_pedido_unico";--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD COLUMN "marketplace" text DEFAULT 'ml' NOT NULL;--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_pedido_unico" UNIQUE("empresa_vendedora_id","marketplace","pedido_id");--> statement-breakpoint
ALTER TABLE "despachos_convenio" ADD CONSTRAINT "despachos_convenio_marketplace_valido" CHECK ("despachos_convenio"."marketplace" in ('ml', 'falabella'));