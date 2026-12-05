import Link from "next/link";
import { desc, eq, inArray } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentes, consejoMensajes, consejoSesiones } from "@/db/schema";
import { cargarOficina } from "@/lib/oficina/datos";
import { cargarMonitoreo, type Monitoreo } from "@/lib/oficina/monitoreo";
import { esFallo, ETIQUETA_RONDA } from "@/lib/consejo/reglas";
import { COLOR_ESTADO, ETIQUETA_ESTADO, ETIQUETA_ZONA, esAreaOficina } from "@/lib/oficina/escena";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { OficinaCliente } from "@/components/oficina/OficinaCliente";
import { AutoRefrescar } from "@/components/superadmin/AutoRefrescar";
import { EncabezadoPagina } from "@/components/marco/EncabezadoPagina";
import { EstadoVacio } from "@/components/marco/EstadoVacio";
import { Tarjeta } from "@/components/marco/Tarjeta";

// Oficina Zilonix (spec §10): cada agente, su área, su estado y lo que hace, y
// el pulso de toda la empresa. Se actualiza sola cada 12 segundos.
const VISTAS = [
  { id: "accion", etiqueta: "En acción" },
  { id: "salidas", etiqueta: "Salidas" },
  { id: "resultados", etiqueta: "Resultados" },
  { id: "conversacion", etiqueta: "Conversación" },
  { id: "reunion", etiqueta: "Reunión" },
] as const;
type Vista = (typeof VISTAS)[number]["id"];

const hora = (d: Date) => d.toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Dato({ titulo, valor, peligro }: { titulo: string; valor: string; peligro?: boolean }) {
  return (
    <div style={{ minWidth: 150, padding: "6px 12px", borderRadius: 8, border: `1px solid ${peligro ? "#ef4444" : "var(--borde, #cbd5e1)"}` }}>
      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.6, opacity: 0.65 }}>{titulo}</div>
      <div style={{ fontWeight: 600 }}>{valor}</div>
    </div>
  );
}

function FranjaMonitoreo({ m }: { m: Monitoreo }) {
  const amb = (a: Monitoreo["produccion"]) => (a ? `v${a.version ?? "?"} · ${a.salud}` : "—");
  const vencidas = m.tareasVencidas ? m.tareasVencidas.reduce((s, p) => s + p.vencidas, 0) : null;
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }} aria-label="Monitoreo de la empresa">
      <Dato titulo="Producción" valor={amb(m.produccion)} peligro={!!m.produccion && m.produccion.salud !== "ok"} />
      <Dato titulo="Staging" valor={amb(m.staging)} />
      <Dato titulo="PRs abiertos" valor={m.prsAbiertos === null ? "—" : String(m.prsAbiertos)} />
      <Dato
        titulo="Tareas vencidas"
        valor={vencidas === null ? "—" : vencidas === 0 ? "Ninguna" : `${vencidas} (${m.tareasVencidas!.map((p) => `${p.persona} ${p.vencidas}`).join(", ")})`}
        peligro={!!vencidas}
      />
      <Dato
        titulo="Gasto de IA del mes"
        valor={m.gastoIa ? `USD ${m.gastoIa.gastado.toFixed(2)}${m.gastoIa.tope ? ` de ${m.gastoIa.tope.toFixed(0)}` : " (sin tope)"}` : "—"}
        peligro={!!m.gastoIa?.tope && m.gastoIa.gastado >= m.gastoIa.tope}
      />
      <Dato titulo="Ventas de hoy · Alertas de stock" valor="Pendiente" />
      {m.avisos.length > 0 && <div style={{ width: "100%", fontSize: 12, opacity: 0.65 }}>{m.avisos.join(" · ")}</div>}
    </div>
  );
}

export default async function SuperadminOficinaPage({ searchParams }: { searchParams: { vista?: string } }) {
  await requiereSesionSuperadmin();
  const vista: Vista = VISTAS.some((v) => v.id === searchParams.vista) ? (searchParams.vista as Vista) : "accion";
  const [{ agentes: lista, sesionActiva }, monitoreo] = await Promise.all([cargarOficina(), cargarMonitoreo()]);

  return (
    <>
      <AutoRefrescar activo cadaMs={12_000} />
      <EncabezadoPagina titulo="Oficina Zilonix" descripcion="Cada agente en su área, su estado y lo que está haciendo, y el pulso de toda la empresa." />
      <FranjaMonitoreo m={monitoreo} />

      <nav style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "14px 0" }} aria-label="Vistas de la oficina">
        {VISTAS.map((v) => (
          <Link key={v.id} href={`/superadmin/oficina?vista=${v.id}`} className="zx-control" aria-current={v.id === vista ? "page" : undefined} style={{ fontWeight: v.id === vista ? 700 : 400, textDecoration: "none" }}>
            {v.etiqueta}
          </Link>
        ))}
      </nav>

      {lista.length === 0 && vista === "accion" ? (
        <EstadoVacio>
          Todavía no hay agentes. Ve a <Link href="/superadmin/agentes">Agentes</Link> y pulsa «Crear agentes semilla».
        </EstadoVacio>
      ) : vista === "accion" ? (
        <OficinaCliente agentes={lista} />
      ) : vista === "salidas" ? (
        <Salidas agentes={lista} />
      ) : vista === "resultados" ? (
        <Resultados />
      ) : vista === "conversacion" ? (
        <Conversacion />
      ) : (
        <Reunion sesionActiva={sesionActiva} />
      )}
    </>
  );
}

function Salidas({ agentes: lista }: { agentes: Awaited<ReturnType<typeof cargarOficina>>["agentes"] }) {
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {lista.map((a) => (
        <Tarjeta key={a.id}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: COLOR_ESTADO[a.estado] }} />
            <strong>{a.nombre}</strong>
            <span style={{ opacity: 0.6, fontSize: 12 }}>
              {esAreaOficina(a.area) ? ETIQUETA_ZONA[a.area] : a.area} · {ETIQUETA_ESTADO[a.estado]}
            </span>
          </div>
          <div style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{a.ultimaEntrega ?? "Todavía no ha entregado nada."}</div>
        </Tarjeta>
      ))}
    </div>
  );
}

async function Resultados() {
  const cierres = await dbSuperadmin.select().from(consejoSesiones).where(eq(consejoSesiones.estado, "cerrada")).orderBy(desc(consejoSesiones.creadoTs)).limit(10);
  if (cierres.length === 0) return <EstadoVacio>Todavía no hay cierres del Consejo.</EstadoVacio>;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <p style={{ opacity: 0.7, margin: 0 }}>Cierres del Consejo. Las tareas cerradas de Asana llegan cuando se conecte la escritura de tareas (fase 3).</p>
      {cierres.map((s) => (
        <Tarjeta key={s.id}>
          <div style={{ fontWeight: 600 }}>
            <Link href={`/superadmin/consejo/${s.id}`}>{s.tema.slice(0, 140)}</Link> <span style={{ opacity: 0.6, fontSize: 12 }}>· {hora(s.creadoTs)}</span>
          </div>
          <div style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{s.resumenFinal}</div>
        </Tarjeta>
      ))}
    </div>
  );
}

async function ultimaSesion() {
  const [s] = await dbSuperadmin.select().from(consejoSesiones).orderBy(desc(consejoSesiones.creadoTs)).limit(1);
  return s ?? null;
}

async function Conversacion() {
  const sesion = await ultimaSesion();
  if (!sesion) return <EstadoVacio>Todavía no hay conversaciones. Abre una en <Link href="/superadmin/consejo">Consejo</Link>.</EstadoVacio>;
  const mensajes = await dbSuperadmin
    .select({ id: consejoMensajes.id, ronda: consejoMensajes.ronda, contenido: consejoMensajes.contenido, autorTipo: consejoMensajes.autorTipo, agente: agentes.nombre })
    .from(consejoMensajes)
    .leftJoin(agentes, eq(agentes.id, consejoMensajes.agenteId))
    .where(eq(consejoMensajes.sesionId, sesion.id))
    .orderBy(consejoMensajes.creadoTs);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <p style={{ margin: 0 }}>
        Última sesión: <strong>{sesion.tema.slice(0, 120)}</strong> · <Link href={`/superadmin/consejo/${sesion.id}`}>Abrir en el Consejo</Link>
      </p>
      {mensajes.slice(-12).map((m) => (
        <div key={m.id} style={{ borderLeft: "4px solid #6b7280", background: "rgba(127,127,127,0.08)", borderRadius: 8, padding: "8px 12px", opacity: esFallo(m.contenido) ? 0.7 : 1 }}>
          <strong>{m.autorTipo === "humano" ? "Socio" : (m.agente ?? "Agente")}</strong> <span style={{ opacity: 0.6, fontSize: 12 }}>· {ETIQUETA_RONDA[m.ronda]}</span>
          <div style={{ whiteSpace: "pre-wrap" }}>{m.contenido.slice(0, 700)}</div>
        </div>
      ))}
    </div>
  );
}

async function Reunion({ sesionActiva }: { sesionActiva: Awaited<ReturnType<typeof cargarOficina>>["sesionActiva"] }) {
  if (!sesionActiva) return <EstadoVacio>No hay ninguna reunión en curso. Abre una sesión en <Link href="/superadmin/consejo">Consejo</Link>.</EstadoVacio>;
  const hablaron = await dbSuperadmin
    .select({ agente: agentes.nombre, ronda: consejoMensajes.ronda })
    .from(consejoMensajes)
    .innerJoin(agentes, eq(agentes.id, consejoMensajes.agenteId))
    .where(inArray(consejoMensajes.sesionId, [sesionActiva.id]));
  return (
    <Tarjeta>
      <h2 style={{ marginTop: 0 }}>Reunión en curso</h2>
      <p>{sesionActiva.tema}</p>
      <p>
        Estado: <strong>{sesionActiva.estado.replace("_", " ")}</strong> · Han hablado: {[...new Set(hablaron.map((h) => h.agente))].join(", ") || "todavía nadie"}.
      </p>
      <Link href={`/superadmin/consejo/${sesionActiva.id}`}>Ver el chat del Consejo →</Link>
    </Tarjeta>
  );
}
