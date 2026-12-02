import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// Refs #855 — única conexión que el cron de stock a Mercado Libre usa para
// saber QUÉ empresas tienen SKU pendientes de enviar. Mismo patrón que
// publicidad_trabajador_user: solo ve empresa_id, pendiente_desde_ts y
// proximo_intento_ts de sync_stock_ml, y nada más. El token y todas las
// escrituras pasan por dbComoEmpresa()/app_user cuando ya se sabe la empresa.
// El rol se crea en db/rls-setup.sql; lo crea Mateo a mano (no viaja en la
// migración de Drizzle).
if (!process.env.DATABASE_URL_STOCK) {
  throw new Error("Falta DATABASE_URL_STOCK (el usuario de base del cron de stock a Mercado Libre, refs #855) — no es la misma variable que DATABASE_URL_APP ni DATABASE_URL_PUBLICIDAD.");
}

const client = postgres(process.env.DATABASE_URL_STOCK, { max: 3 });
export const dbTrabajadorStock = drizzle(client, { schema });
