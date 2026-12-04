// Solo servidor. Railway inyecta RAILWAY_ENVIRONMENT_NAME solo (mismo dato que
// ya usa scripts/migrar-al-desplegar.mjs); si falta, se asume NO staging.
export function esStaging(env: Record<string, string | undefined> = process.env): boolean {
  return (env.RAILWAY_ENVIRONMENT_NAME ?? "").trim().toLowerCase() === "staging";
}
