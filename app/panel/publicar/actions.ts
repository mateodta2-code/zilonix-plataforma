"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { listarCuentasConectadas } from "@/lib/ml/cuentas";
import { listarCuentasConectadas as listarCuentasFalabella } from "@/lib/falabella/cuentas";
import { guardarBorrador as guardarBorradorFalabella } from "@/lib/falabella/publicaciones";
import { construirBorrador } from "@/lib/falabella/publicar-reglas";
import { dbComoEmpresa } from "@/db/empresa-context";
import { productosMl } from "@/db/schema";
import { publicarProductoEnCuentas } from "@/lib/ml/publicar";
import type { DatosPorCuenta, VariantesProducto } from "@/lib/ml/publicar-tipos";
import { esRellenoFalsoDimensiones, tituloInicialPublicacion } from "./formulario-logica";

// Code review de Pablo (sobre 768305e) — mismo patrón que ya usa el
// resto del repo para un UUID real (columna `id`, Postgres
// `gen_random_uuid()`): app/api/ml/clip/route.ts (cuentaId),
// app/api/ml/publicar/_ayudantes.ts, lib/finanzas/ventas-consulta.ts
// — redeclarado acá en vez de importado de cualquiera de esos (nunca
// se cruza una Server Action con una ruta/módulo de otra capa solo
// para compartir un regex).
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function empresaActivaDe(usuarioId: string) {
  const propias = await listarEmpresasDeUsuario(usuarioId);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");
  return empresa;
}

function parsearLineasClaveValor(texto: string): Record<string, string> {
  const resultado: Record<string, string> = {};
  for (const linea of texto.split("\n")) {
    const limpia = linea.trim();
    if (!limpia) continue;
    const idx = limpia.indexOf("=");
    if (idx === -1) continue;
    const clave = limpia.slice(0, idx).trim();
    const valor = limpia.slice(idx + 1).trim();
    if (clave && valor) resultado[clave] = valor;
  }
  return resultado;
}

async function publicarEnMercadoLibre(
  formData: FormData,
  empresaId: string,
  usuarioId: string,
  cuentas: Awaited<ReturnType<typeof listarCuentasConectadas>>,
  cuentasSeleccionadas: string[]
): Promise<void> {
  const porCuenta: Record<string, DatosPorCuenta> = {};
  for (const c of cuentas) {
    const titulo = String(formData.get(`titulo_${c.id}`) ?? "").trim();
    const descripcion = String(formData.get(`descripcion_${c.id}`) ?? "").trim();
    const portadaUrl = String(formData.get(`portada_${c.id}`) ?? "").trim();
    // ADENDO UX de Publicar, punto 4 — "incluir portadasPorVariante por
    // valor del ejeFoto": el editor visual (EditorVariantes.tsx) manda
    // un solo mapeo {valorEje: url} replicado a cada cuenta vía un
    // hidden input — se descarta silenciosamente si no es un JSON
    // válido (nunca rompe el resto del envío por un campo opcional).
    let portadasPorVariante: Record<string, string> | undefined;
    const portadasPorVarianteCrudo = String(formData.get(`portadasPorVariante_${c.id}`) ?? "").trim();
    if (portadasPorVarianteCrudo) {
      try {
        const parsed = JSON.parse(portadasPorVarianteCrudo) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const entradas = Object.entries(parsed as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v.trim() !== "");
          if (entradas.length) portadasPorVariante = Object.fromEntries(entradas) as Record<string, string>;
        }
      } catch {
        // JSON inválido/vacío — se ignora, nunca bloquea el resto del formulario.
      }
    }
    if (titulo || descripcion || portadaUrl || portadasPorVariante) {
      porCuenta[c.id] = { titulo: titulo || undefined, descripcion: descripcion || undefined, portadaUrl: portadaUrl || null, portadasPorVariante };
    }
  }
  if (cuentasSeleccionadas.every((id) => !porCuenta[id]?.titulo) && Object.values(porCuenta).every((d) => !d.titulo)) {
    throw new Error("Poné al menos un título — Mercado Libre lo exige para publicar.");
  }

  const precio = String(formData.get("precio") ?? "").trim();
  if (!precio) throw new Error("El precio es obligatorio.");
  const stock = Number(formData.get("stock") ?? 1) || 1;
  const condicion = String(formData.get("condicion") ?? "new");
  const envioGratis = formData.get("envioGratis") === "on";
  const sku = String(formData.get("sku") ?? "").trim() || null;
  const modoPrueba = formData.get("modoPrueba") === "on";

  const peso = String(formData.get("peso") ?? "").trim();
  const largo = String(formData.get("largo") ?? "").trim();
  const ancho = String(formData.get("ancho") ?? "").trim();
  const alto = String(formData.get("alto") ?? "").trim();
  // Code review de Pablo (LOW) — el chequeo de "relleno falso" vivía
  // solo en el cliente (FormularioPublicar.tsx) — un POST armado a
  // mano (o con JS deshabilitado) nunca lo pasaba por acá. Mismo
  // helper puro, mismo mensaje que ya ve la persona en el formulario
  // (formulario-logica.ts, con sus propias pruebas) — nunca una
  // segunda regla distinta del mismo chequeo.
  if (esRellenoFalsoDimensiones({ peso, largo, ancho, alto })) {
    throw new Error(
      "Las 4 medidas del paquete están en 1 o menos — parece un relleno sin medir de verdad. Mercado Libre usa esto para calcular el envío real: completá el peso/largo/ancho/alto reales del paquete."
    );
  }
  const dimensiones = { ...(peso && { peso }), ...(largo && { largo }), ...(ancho && { ancho }), ...(alto && { alto }) };

  const imagenes = String(formData.get("imagenes") ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((url) => ({ url }));

  const atributosExtra = parsearLineasClaveValor(String(formData.get("atributosExtra") ?? ""));
  const categoriasOverride = parsearLineasClaveValor(String(formData.get("categoriasOverride") ?? ""));

  let variantes: VariantesProducto | null = null;
  const variantesTexto = String(formData.get("variantes") ?? "").trim();
  if (variantesTexto) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(variantesTexto);
    } catch {
      throw new Error("Las variantes no son un JSON válido.");
    }
    const v = parsed as Partial<VariantesProducto>;
    if (!Array.isArray(v.ejes) || !Array.isArray(v.combinaciones)) {
      throw new Error('Las variantes necesitan al menos "ejes" (lista) y "combinaciones" (lista).');
    }
    variantes = { ejes: v.ejes, ejeFoto: v.ejeFoto ?? null, combinaciones: v.combinaciones };
  }

  const producto = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .insert(productosMl)
      .values({
        empresaId: empresaId,
        // Título de la primera cuenta, para que el historial no diga «(sin título)» mientras publica.
        titulo: tituloInicialPublicacion(porCuenta, cuentasSeleccionadas),
        precio,
        stock,
        condicion,
        envioGratis,
        sku,
        dimensiones,
        imagenes,
        atributosExtra,
        categoriasOverride,
        variantes,
        porCuenta,
        cuentasSeleccionadas,
        modoPrueba,
        estado: "publicando",
        creadoPorUsuarioId: usuarioId,
      })
      .returning({ id: productosMl.id })
  );

  // Tarea 2.5 (mismo patrón ya probado: ejecutarImportacionInicial) —
  // corre en segundo plano, sin bloquear la respuesta. El servidor es
  // un proceso Node persistente en Railway (nunca serverless), así que
  // la promesa sí llega a completarse aunque la petición ya respondió.
  publicarProductoEnCuentas(empresaId, producto[0].id).catch((error) => {
    console.error("Error publicando el producto:", error instanceof Error ? error.message : error);
  });

}

// Datos generales (stock, SKU, fotos) vienen del formulario; el precio normal y
// la promo (oferta + fechas) los escribe la persona en la tarjeta de Falabella; lo propio de Falabella (título ≤ 60, descripción,
// marca real en Modelo, categoría, medidas reales opcionales) de sus campos;
// título, descripción y portada son por cuenta, igual que en Mercado Libre.
async function guardarBorradoresFalabella(formData: FormData, empresaId: string, usuarioId: string, cuentaIds: string[]): Promise<void> {
  const numero = (nombre: string) => {
    const v = String(formData.get(nombre) ?? "").trim();
    return v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined;
  };
  const medidas = {
    ...(numero("falabella_largo") && { largo: numero("falabella_largo") }),
    ...(numero("falabella_ancho") && { ancho: numero("falabella_ancho") }),
    ...(numero("falabella_alto") && { alto: numero("falabella_alto") }),
    ...(numero("falabella_peso") && { peso: numero("falabella_peso") }),
  };
  let atributos: Record<string, string> = {};
  try {
    const crudo = JSON.parse(String(formData.get("falabella_atributos") ?? "{}"));
    if (crudo && typeof crudo === "object") {
      for (const [k, v] of Object.entries(crudo)) if (typeof v === "string" && v.trim()) atributos[k] = v.trim();
    }
  } catch {
    atributos = {};
  }
  let atributosSistema: string[] = [];
  try {
    const crudo = JSON.parse(String(formData.get("falabella_sistema") ?? "[]"));
    if (Array.isArray(crudo)) atributosSistema = crudo.filter((n): n is string => typeof n === "string");
  } catch {
    atributosSistema = [];
  }
  let atributosForzados: string[] = [];
  try {
    const crudo = JSON.parse(String(formData.get("falabella_forzados") ?? "[]"));
    if (Array.isArray(crudo)) atributosForzados = crudo.filter((n): n is string => typeof n === "string");
  } catch {
    atributosForzados = [];
  }
  const { Modelo: modelo = "", ...otrosAtributos } = atributos;
  const galeria = String(formData.get("imagenes") ?? "").split("\n");
  // Un borrador por cuenta: cada una tiene su título, descripción y portada
  // (la portada va primero; el resto de la galería, informativa).
  for (const cuentaFalabellaId of cuentaIds) {
    const portada = String(formData.get(`portada_${cuentaFalabellaId}`) ?? "").trim();
    const borrador = construirBorrador({
      sku: String(formData.get("sku") ?? ""),
      titulo: String(formData.get(`titulo_${cuentaFalabellaId}`) ?? ""),
      descripcion: String(formData.get(`descripcion_${cuentaFalabellaId}`) ?? ""),
      modelo,
      precioNormal: Number(formData.get("falabella_precio_normal") ?? 0),
      precioOferta: Number(formData.get("falabella_precio_oferta") ?? 0) || undefined,
      ofertaDesde: String(formData.get("falabella_oferta_desde") ?? ""),
      ofertaHasta: String(formData.get("falabella_oferta_hasta") ?? ""),
      stock: Number(formData.get("stock") ?? 1),
      categoriaId: Number(formData.get("falabella_categoria") ?? 0),
      imagenes: portada ? [portada, ...galeria] : galeria,
      medidas,
      atributos: otrosAtributos,
      atributosSistema,
      atributosForzados,
    });
    await guardarBorradorFalabella(empresaId, { cuentaFalabellaId, borrador, usuarioId });
  }
}

export async function crearYPublicarProductoAction(formData: FormData): Promise<void> {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");
  const empresa = await empresaActivaDe(usuario.id);

  await requierePermiso(usuario.id, empresa.id, "inventario", "crear");

  const cuentas = (await listarCuentasConectadas(empresa.id)).filter((c) => !c.desconectadaTs);
  const cuentasSeleccionadas = cuentas.filter((c) => formData.get(`incluir_${c.id}`) === "on").map((c) => c.id);
  // Publicar en Falabella: las cuentas de Falabella van en el mismo grupo de
  // "Cuentas destino" y se marcan con el mismo `incluir_<id>`.
  const cuentasFalabella = (await listarCuentasFalabella(empresa.id)).filter((c) => !c.desconectadaTs);
  const falabellaSeleccionadas = cuentasFalabella.filter((c) => formData.get(`incluir_${c.id}`) === "on").map((c) => c.id);
  if (cuentasSeleccionadas.length === 0 && falabellaSeleccionadas.length === 0) {
    throw new Error("Elegí al menos una cuenta (Mercado Libre o Falabella) donde publicar.");
  }

  // Mercado Libre: igual que siempre. Se valida y publica ANTES de guardar los
  // borradores de Falabella, para que un error de ML no deje borradores sueltos.
  if (cuentasSeleccionadas.length > 0) {
    await publicarEnMercadoLibre(formData, empresa.id, usuario.id, cuentas, cuentasSeleccionadas);
  }

  // Falabella: nunca se crea directo. Se guarda el borrador (con las reglas de
  // Mateo ya aplicadas) y la persona lo aprueba en el historial.
  if (falabellaSeleccionadas.length > 0) {
    await guardarBorradoresFalabella(formData, empresa.id, usuario.id, falabellaSeleccionadas);
  }

  // Parte 2 (página única, estructura de Zilonix OS) — antes esto
  // mandaba a /panel/publicar/{id} (su propia pantalla de detalle).
  // Ahora el historial vive en la MISMA página que el formulario — se
  // vuelve ahí (con el ancla de esa sección) para ver la fila nueva
  // ("Publicando…" hasta que el fondo termine). /panel/publicar/{id}
  // sigue existiendo (nunca se borró) para quien tenga ese link viejo
  // guardado — "ver detalle" en la tabla del historial sigue
  // enlazando ahí.
  redirect(`/panel/publicar#historial`);
}

// Punto 8 del pedido de Mateo — "Borrar (🗑): confirma y borra SOLO la
// fila local de productos_ml (mensaje: 'no borra nada en Mercado
// Libre'), con requierePermiso de modificar." Nunca toca Mercado
// Libre — ni siquiera si la publicación tuvo éxito: si algo ya se
// publicó de verdad, sigue publicado allá; esto solo limpia el
// historial local. La confirmación real ("¿estás seguro?") vive en el
// cliente (PaginaPublicar.tsx) — acá solo se borra, con el mismo
// permiso que ya exige editar cualquier otro dato de inventario.
export async function borrarProductoAction(formData: FormData): Promise<void> {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");
  const empresa = await empresaActivaDe(usuario.id);
  await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");

  const id = String(formData.get("id") ?? "").trim();
  // Code review de Pablo — formato validado ANTES de tocar la base,
  // mismo criterio que exigirId() en lib/ml/cliente.ts y la
  // validación adelantada de app/api/ml/clip/route.ts: un id mal
  // formado nunca llega a un DELETE.
  if (!PATRON_UUID.test(id)) throw new Error("id inválido.");

  // Patrón real del repo para una fila de negocio con empresa_id: RLS
  // (dbComoEmpresa, siempre) + el WHERE compuesto id+empresaId
  // explícito en la propia consulta — mismo criterio que lib/roles.ts
  // (ej. `and(eq(roles.id, rolId), eq(roles.empresaId, empresaId))`)
  // y que app/panel/publicar/page.tsx para leer el historial. Nunca
  // solo uno de los dos: RLS sola ya alcanzaría para el aislamiento
  // real, pero el WHERE explícito es la misma defensa en profundidad
  // que ya usa el resto del repo para una escritura.
  await dbComoEmpresa(empresa.id, (tx) => tx.delete(productosMl).where(and(eq(productosMl.id, id), eq(productosMl.empresaId, empresa.id))));

  redirect(`/panel/publicar#historial`);
}
