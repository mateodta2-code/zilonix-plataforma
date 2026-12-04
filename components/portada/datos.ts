// Archivo único para editar el contenido de la página de venta (portada
// pública). Copiado de zilonix-seller-web (ese proyecto queda solo como
// referencia visual, no se toca ni se linkea desde acá).
import type { iconoDeClave } from "@/components/marco/iconos";

type ClaveIcono = Parameters<typeof iconoDeClave>[0];

// Número de WhatsApp de ventas (código de país + número, sin + ni espacios).
export const WHATSAPP_NUMERO = "573195647519";
export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMERO}`;

// 1-dic-2026: los precios quedan PENDIENTES (el equipo no los ha cerrado).
// La sección Planes muestra «Precios muy pronto» y un botón a WhatsApp;
// cuando se definan, se vuelve a agregar aquí la lista de planes.
export const incluyeAcceso = [
  "Todos los módulos del panel",
  "Mercado Libre y Falabella en un solo lugar",
  "Equipo con roles y permisos por persona",
  "Guía paso a paso dentro de cada módulo",
];

export const puntosProblema = [
  {
    titulo: "Demasiadas pestañas abiertas",
    texto:
      "El panel de Mercado Libre, el de Falabella, el chat con el cliente, la hoja de inventario, la de costos... todo a la vez, todo el día.",
  },
  {
    titulo: "Excel para todo",
    texto:
      "Precios, recompras, seguimiento de despachos: terminan en una hoja de cálculo que alguien tiene que actualizar a mano y que nadie más entiende del todo.",
  },
  {
    titulo: "No sabes la utilidad real",
    texto:
      "Entre comisiones, envíos, publicidad y costos, es difícil saber cuánto deja cada venta de verdad, no solo cuánto factura.",
  },
];

// clave: una de las ya dibujadas en components/marco/iconos.tsx — nunca
// una librería nueva (ver el comentario de ese archivo).
// 1-dic-2026: actualizado con lo que ya está construido en el panel.
export const modulos: { clave: ClaveIcono; titulo: string; texto: string }[] = [
  {
    clave: "inicio",
    titulo: "Ventas en vivo",
    texto: "Lo vendido hoy, minuto a minuto: mapa por departamento, meta del día, Modo TV y aviso con sonido en tu celular por cada venta.",
  },
  {
    clave: "pedidos",
    titulo: "Pedidos",
    texto: "Los pedidos de todas tus cuentas de Mercado Libre y Falabella, juntos en un solo panel.",
  },
  {
    clave: "despachos",
    titulo: "Despachos",
    texto: "Controla lo que sale cada día, imprime guías en lote y evita despachos atrasados o perdidos.",
  },
  {
    clave: "sku",
    titulo: "Productos y SKU",
    texto: "Crea tus productos con SKU, foto y categoría, uno por uno o en carga masiva desde Excel.",
  },
  {
    clave: "bodegas",
    titulo: "Inventario y bodegas",
    texto: "Stock por bodega, trazabilidad de cada movimiento, mercancía averiada aparte y convenios con otras bodegas.",
  },
  {
    clave: "investigacion",
    titulo: "Investigación de productos",
    texto: "Encuentra qué vender con datos reales de demanda y competencia, incluso buscando por foto.",
  },
  {
    clave: "publicar",
    titulo: "Publicar con IA",
    texto: "Publica en Mercado Libre y Falabella desde un solo lugar, con textos e imágenes creados con IA.",
  },
  {
    clave: "optimizacion",
    titulo: "Optimización",
    texto: "Recomendaciones para mejorar tus publicaciones e imágenes informativas listas para subir.",
  },
  {
    clave: "promociones",
    titulo: "Promociones",
    texto: "Programa y controla tus promociones sin perder margen por error.",
  },
  {
    clave: "publicidad",
    titulo: "Publicidad",
    texto: "Resultados de tu publicidad de Mercado Libre y la ganancia real por producto, con historial de cambios.",
  },
  {
    clave: "finanzas",
    titulo: "Finanzas",
    texto: "La utilidad real de cada venta después de comisiones, envío y costos, el inventario valorizado y lo que tienes por pagar.",
  },
  {
    clave: "preguntas",
    titulo: "Preguntas y posventa",
    texto: "Responde preguntas y mensajes de tus compradores con sugerencias de IA, y controla las devoluciones.",
  },
  {
    clave: "conectarIa",
    titulo: "Tu propia IA",
    texto: "Conecta ChatGPT, Claude, Gemini o Grok con tu llave y elige qué IA usa cada módulo.",
  },
  {
    clave: "personas",
    titulo: "Equipo y roles",
    texto: "Varias empresas o marcas desde una sola cuenta, con permisos por persona.",
  },
];

export const pasosComoFunciona = [
  { numero: "1", titulo: "Crea tu cuenta", texto: "Regístrate en minutos y empieza a configurar tu cuenta." },
  {
    numero: "2",
    titulo: "Conecta tus tiendas",
    texto: "Autoriza tus cuentas de Mercado Libre de forma segura, directo desde Mercado Libre, y suma Falabella con tus credenciales.",
  },
  {
    numero: "3",
    titulo: "Gestiona todo desde el panel",
    texto: "Ventas en vivo, pedidos, inventario y finanzas, ya sincronizados y al día.",
  },
];

export const capturas = [
  { id: "pedidos", etiqueta: "Pedidos y despachos" },
  { id: "inventario", etiqueta: "Inventario y bodegas" },
  { id: "finanzas", etiqueta: "Finanzas: utilidad real" },
];

export const preguntasFaq = [
  {
    pregunta: "¿Cuánto cuesta?",
    respuesta: "Estamos cerrando los precios. Escríbenos por WhatsApp y te contamos las condiciones para empezar.",
  },
  {
    pregunta: "¿Con qué marketplaces funciona?",
    respuesta: "Hoy con Mercado Libre y Falabella en Colombia. Puedes conectar varias cuentas a la misma empresa.",
  },
  {
    pregunta: "¿En qué países funciona?",
    respuesta:
      "Hoy en Colombia. Estamos preparando más países de Latinoamérica: si vendes en otro país, escríbenos antes de empezar.",
  },
  {
    pregunta: "¿Es seguro conectar mi cuenta de Mercado Libre?",
    respuesta:
      "Sí. La conexión se hace con el método oficial de autorización de Mercado Libre: nunca pedimos ni guardamos tu usuario y contraseña.",
  },
  {
    pregunta: "¿Necesito pagar una IA aparte?",
    respuesta:
      "Solo si quieres usar las funciones con IA (crear textos e imágenes, sugerencias de respuesta). Conectas tu propia llave de ChatGPT, Claude, Gemini o Grok y pagas a ese proveedor según lo que uses. El resto del panel funciona sin IA.",
  },
  {
    pregunta: "¿Puedo trabajar con mi equipo?",
    respuesta: "Sí. Invitas a cada persona y le das un rol con los permisos que necesita: ve solo lo que le corresponde.",
  },
  {
    pregunta: "¿Puedo cancelar cuando quiera?",
    respuesta: "Sí, puedes cancelar cuando quieras, sin contratos de permanencia.",
  },
];

// Dic-2026 (portada tecnológica): lo que hay por debajo del panel. Cada
// punto es un hecho verificable del código (RLS en db/rls-setup.sql,
// OAuth de ML, lib/cifrado.ts, webhooks de ML, IA con llave propia,
// 2FA de Clerk) — nunca una promesa de marketing que no esté construida.
export const pilaresTecnologia = [
  {
    etiqueta: "aislamiento",
    titulo: "Tus datos, separados por la base de datos",
    texto: "Cada empresa queda aislada a nivel de base de datos, no solo en el código: ninguna otra empresa puede ver tu información.",
  },
  {
    etiqueta: "oauth",
    titulo: "Conexión oficial con Mercado Libre",
    texto: "Autorizas tus cuentas desde Mercado Libre mismo. Nunca pedimos ni guardamos tu usuario y contraseña.",
  },
  {
    etiqueta: "aes-256",
    titulo: "Credenciales cifradas",
    texto: "Los permisos de tus cuentas de Mercado Libre y Falabella se guardan cifrados, nunca en texto plano.",
  },
  {
    etiqueta: "tiempo-real",
    titulo: "Sincronización en vivo",
    texto: "Escuchamos los avisos de Mercado Libre al instante: una venta nueva aparece en tu panel sin recargar nada.",
  },
  {
    etiqueta: "ia",
    titulo: "La IA que tú elijas",
    texto: "ChatGPT, Claude, Gemini o Grok, con tu propia llave. Tú decides qué IA usa cada módulo y cuánto gastas.",
  },
  {
    etiqueta: "2fa",
    titulo: "Acceso con doble verificación",
    texto: "Inicio de sesión con verificación en dos pasos y permisos por persona: cada quien ve solo lo que le toca.",
  },
];
