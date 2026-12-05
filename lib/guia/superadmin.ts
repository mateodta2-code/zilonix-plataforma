// Guía de cada módulo del panel superadmin (25-nov). Mismo formato y mismo
// componente que la del vendedor (lib/guia/contenido.ts,
// components/guia/GuiaModulo.tsx con panel="superadmin"). Solo texto: no
// lee datos de ninguna empresa. Si un módulo del superadmin cambia, se
// actualiza su guía acá en el mismo PR. La prueba confirma que cada
// pantalla del menú del superadmin tiene su guía.
import type { GrupoGuia, SeccionGuia } from "./contenido";

const SOLO_CIFRAS = "Solo ves cifras y lo que la empresa te comparte: nunca sus productos, pedidos ni compradores (decisión D8).";

export const GUIA_SUPERADMIN: GrupoGuia[] = [
  {
    titulo: "Plataforma",
    secciones: [
      {
        id: "inicio",
        titulo: "Inicio",
        ruta: "/superadmin",
        paraQue: "Ver de un vistazo cómo está la plataforma: empresas activas y suspendidas, miembros y cuentas de Mercado Libre y Falabella conectadas.",
        pasos: [
          "Revisa las tarjetas: son los totales de toda la plataforma.",
          "Para el detalle por empresa entra a Empresas; para ver cuentas con problemas, a Conexiones; para la evolución, a Métricas.",
        ],
        consejos: [SOLO_CIFRAS, "Cada módulo tiene su propia guía arriba, en «Guía de este módulo»."],
      },
      {
        id: "empresas",
        titulo: "Empresas",
        ruta: "/superadmin/empresas",
        paraQue: "Buscar una empresa, ver sus cifras y cambiar su plan, suspenderla o reactivarla.",
        pasos: [
          "Busca por nombre o filtra por estado y plan, y pulsa «Filtrar».",
          "Empresas inactivas: en «Sin ingresar hace» elige 7, 15 o 30 días y pulsa «Filtrar». Salen las empresas activas donde nadie ha abierto el panel en ese tiempo, la que lleva más tiempo primero. Contáctalas antes de que se vayan.",
          "Pulsa «Ver» en la empresa para abrir su detalle.",
          "Cambiar el plan: elige el plan y pulsa «Cambiar plan» (te pide confirmar).",
          "Suspender: escribe el motivo (obligatorio) y pulsa «Suspender». Sus miembros ven «Tu cuenta está suspendida» y no pueden usar ningún módulo, y sus procesos automáticos con Mercado Libre (avisos de ventas, publicidad, seguimiento) se detienen.",
          "Reactivar: pulsa «Reactivar». Los procesos vuelven solos, pero las ventas que llegaron mientras estuvo suspendida no: pídele al cliente que pulse «Traer ventas de este mes» en Pedidos o en Finanzas → Ventas (trae solo el mes en curso).",
          "Notas internas: escribe lo que el equipo de Zilonix deba saber de esa empresa y pulsa «Guardar notas». La empresa no las ve.",
        ],
        apartados: [
          {
            titulo: "Ver quién trabaja en una empresa (acceso temporal)",
            pasos: [
              "Sin permiso de la empresa solo ves el número de miembros.",
              "Pídele al dueño que entre a Soporte en su panel y te dé un acceso temporal: escribe qué puede ver soporte y por cuántas horas (máximo 15 días).",
              "Mientras el acceso esté vigente, en el detalle de la empresa ves sus miembros: nombre, correo y rol. Cada vista queda en la auditoría.",
            ],
          },
        ],
        consejos: [
          "Por ahora el plan es solo una etiqueta: todavía no limita módulos ni cuentas.",
          "«Último ingreso» es la última vez que alguien de la empresa abrió el panel (se anota como mucho una vez por hora). «Sin registro»: nadie ha entrado desde que se empezó a anotar, el 25-nov-2026. «Última actividad» es otra cosa: la última acción que quedó en la auditoría de la empresa.",
          "Cada cambio de plan, suspensión, reactivación y nota queda en Auditoría.",
          SOLO_CIFRAS,
        ],
      },
      {
        id: "conexiones",
        titulo: "Conexiones",
        ruta: "/superadmin/conexiones",
        paraQue: "Ver qué empresas tienen Mercado Libre o Falabella con problemas, antes de que el cliente reclame.",
        pasos: [
          "Arriba están los totales de la plataforma. Abajo, solo las empresas con algún problema, primero las que tienen más. «Ver todas las empresas» las muestra todas.",
          "«ML desconectadas»: cuentas de Mercado Libre que alguien desconectó. Si una empresa tiene 0 conectadas, sale en rojo.",
          "«ML por revisar»: cuentas conectadas cuya llave lleva más de 24 h sin renovarse; casi siempre hay que reconectarlas.",
          "«Avisos atrasados»: avisos de Mercado Libre (ventas y otros cambios de la cuenta) sin procesar después de 1 hora.",
          "«Publicidad con error»: cuentas cuya última sincronización de publicidad falló. Se reintenta sola cada hora.",
          "Pulsa «Ver» para abrir el detalle de la empresa.",
        ],
        apartados: [
          {
            titulo: "Qué hacer en cada caso",
            pasos: [
              "Desconectada o por revisar: avisa al cliente que entre a Administración → Conectar marketplaces y vuelva a conectar esa cuenta. Después, que pulse «Traer ventas de este mes» en Pedidos para recuperar las ventas que no entraron mientras estuvo caída (solo trae el mes en curso).",
              "Avisos atrasados que no bajan en un par de horas: avisa al equipo técnico para revisar los registros del servidor.",
              "Publicidad con error durante varios días: avisa al equipo técnico.",
            ],
          },
        ],
        consejos: ["Las empresas suspendidas no cuentan como problema: sus procesos están parados a propósito.", SOLO_CIFRAS],
      },
      {
        id: "procesos",
        titulo: "Procesos",
        ruta: "/superadmin/procesos",
        paraQue: "Saber si los procesos automáticos de la plataforma siguen corriendo, sin tener que revisar los registros del servidor.",
        pasos: [
          "Arriba: cuántos procesos tienen problema y cuántos avisos de Mercado Libre esperan en la cola (y cuántos llevan más de 1 hora).",
          "Abajo, una fila por proceso: «Avisos de Mercado Libre» (cada 5 minutos), «Publicidad» (cada hora) y «Seguimiento» (varias veces al día).",
          "«Al día»: corrió hace poco y sin error. «Atrasado»: lleva más tiempo del normal sin correr (avisos: 15 minutos; publicidad: 3 horas; seguimiento: 26 horas). «Falló»: la última corrida terminó con error. «Sin datos»: todavía no ha corrido desde que existe esta pantalla.",
          "Pasa el mouse sobre «hace X min» para ver la hora exacta (hora de Colombia).",
          "«Resultado de la última»: cuánto hizo esa corrida (por ejemplo, avisos procesados y con error), o el error si falló.",
        ],
        apartados: [
          {
            titulo: "Qué hacer en cada caso",
            pasos: [
              "Avisos «Atrasado»: el despertador de Railway dejó de llamar al proceso. Avisa al equipo técnico para que revise ese servicio en Railway.",
              "Cualquier proceso «Falló» varias veces seguidas: avisa al equipo técnico con el texto del error.",
              "Muchos avisos «Con error» en cada corrida: casi siempre son cuentas caídas; revisa Conexiones («ML por revisar»).",
              "Publicidad «Atrasado» de vez en cuando es normal: la programa GitHub, que a veces la retrasa varias horas.",
            ],
          },
        ],
        consejos: ["Se guardan las corridas de los últimos 14 días.", SOLO_CIFRAS],
      },
      {
        id: "anuncios",
        titulo: "Anuncios",
        ruta: "/superadmin/anuncios",
        paraQue: "Avisarle algo a TODAS las empresas a la vez (una falla de Mercado Libre, un mantenimiento, una novedad importante) sin escribirle a cada una.",
        pasos: [
          "Escribe el mensaje (máximo 300 caracteres) y elige el tipo: «Información», «Advertencia» o «Problema» (cambia el color del aviso).",
          "«Desde»: cuándo empieza a verse; vacío es ahora mismo. «Hasta»: cuándo deja de verse; vacío es hasta que lo retires. Hora de Colombia.",
          "Pulsa «Publicar anuncio». Mientras esté vigente sale arriba en el panel de todas las empresas.",
          "Para quitarlo antes de tiempo, pulsa «Retirar» en la lista (te pide confirmar).",
          "Estados: «Programado» (todavía no empieza), «Activo», «Vencido» (pasó su «Hasta») y «Retirado».",
        ],
        consejos: [
          "Cada persona puede cerrar el aviso con la ✕; solo se le oculta a ella, en ese navegador.",
          "Un anuncio no se edita ni se borra: si te equivocaste, retíralo y publica otro. Crear y retirar quedan en Auditoría.",
          "Solo sale en el panel de los vendedores, no en el de bodegas ni domiciliarios.",
        ],
      },
      {
        id: "bodegas",
        titulo: "Bodegas",
        ruta: "/superadmin/bodegas",
        paraQue: "Dar de alta operadores logísticos (bodegas 3PL), invitar a su administrador y ligarlos a las empresas que atienden.",
        pasos: [
          "Crear: escribe el nombre de la bodega (el NIT es opcional) y pulsa «Crear bodega».",
          "Pulsa «Ver» en la bodega para abrir su detalle.",
          "Invitar al administrador: escribe su correo y pulsa «Invitar administrador». Comparte el link que aparece: sirve una sola vez y vence en 7 días.",
          "Ligar una empresa: elígela en «Ligar una empresa» y pulsa «Ligar empresa». En la lista de empresas que atiende puedes «Pausar» o «Reactivar» cada una.",
          "Suspender: escribe el motivo y pulsa «Suspender»; sus personas no podrán entrar a ningún panel. «Reactivar» la devuelve.",
        ],
        consejos: ["Solo ves cuántas personas hay por rol (admin, operarios, domiciliarios), nunca quiénes son.", "Cada acción queda en Auditoría."],
      },
      {
        id: "foro",
        titulo: "Moderar foro",
        ruta: "/superadmin/foro",
        paraQue: "Revisar lo que se publica en el foro de la comunidad y esconder lo que no corresponda.",
        pasos: [
          "Revisa la lista: son las 100 publicaciones más recientes, preguntas y respuestas juntas, incluso las escondidas.",
          "Si una no cumple las normas, pulsa «Esconder»: deja de verse en el foro.",
          "Si te equivocaste, pulsa «Mostrar» y vuelve a verse.",
        ],
        consejos: ["Esconder nunca borra: siempre se puede volver a mostrar."],
      },
      {
        id: "soporte",
        titulo: "Soporte",
        ruta: "/superadmin/soporte",
        paraQue: "Atender los tickets de soporte de todas las empresas.",
        pasos: [
          "Filtra por estado (Abierto, En curso, Resuelto) con los botones de arriba.",
          "Abre un ticket para ver su conversación, la empresa, el módulo y quién lo escribió. Si el vendedor adjuntó capturas, salen debajo de su mensaje: tócalas para verlas en grande.",
          "Escribe en «Respuesta para la empresa» y pulsa «Responder». Si ayuda, pulsa «Adjuntar imágenes» y agrega hasta 3 (por ejemplo, una captura de dónde está un botón): la empresa las ve en su ticket.",
          "Cambia el estado con los botones: «En curso» mientras lo trabajas y «Resuelto» cuando termines.",
        ],
        consejos: [
          "Solo ves el ticket y su conversación, nunca otros datos de la empresa.",
          "Si necesitas ver más para resolverlo (por ejemplo, quién trabaja en la empresa), pídele al cliente un acceso temporal desde su Soporte: ver la guía de Empresas.",
        ],
      },
      {
        id: "metricas",
        titulo: "Métricas",
        ruta: "/superadmin/metricas",
        paraQue: "Ver cómo crece la plataforma: empresas, conexiones, miembros y bodegas.",
        pasos: [
          "Revisa las tarjetas: empresas activas y suspendidas, empresas con Mercado Libre y con Falabella, miembros y bodegas activas.",
          "«Plan»: cuántas empresas hay en cada plan.",
          "«Semana»: cuántas empresas se crearon cada semana (desde el lunes).",
        ],
        consejos: [SOLO_CIFRAS],
      },
    ],
  },
  {
    titulo: "Agentes de IA",
    secciones: [
      {
        id: "agentes",
        titulo: "Agentes",
        ruta: "/superadmin/agentes",
        paraQue: "Crear, editar y apagar los agentes de IA de Zilonix (nombre, qué IA usan, prompt, herramientas y permisos) sin tocar código.",
        pasos: [
          "Primera vez: pulsa «Crear agentes semilla» para crear a Stivenson, David y Vilma (el Consejo), los tres guardianes de seguridad y Pablo. Si ya existen, no se tocan.",
          "Pulsa el nombre de un agente para editarlo: IA, modelo, prompt, herramientas, permisos y de dónde sale su clave.",
          "«Probar agente» le manda un mensaje de prueba y muestra su respuesta sin guardarla en el Consejo.",
          "Cada cambio del prompt guarda una versión: en «Versiones del prompt» puedes restaurar una anterior.",
          "Los agentes no se borran: se apagan con «Activo». Todos empiezan en solo lectura.",
          "Claves de IA: en «Mis claves de IA» conectas tu propia clave de Claude, Grok o ChatGPT y la asignas a un agente tuyo. Nunca se vuelve a mostrar completa.",
        ],
        consejos: ["El modelo es un texto editable: si un proveedor cambia el nombre de un modelo, se corrige aquí sin tocar código.", "Las herramientas marcadas «pendiente» todavía no están construidas."],
      },
      {
        id: "consejo",
        titulo: "Consejo",
        ruta: "/superadmin/consejo",
        paraQue: "Debatir un tema con los tres gerentes de IA (Stivenson, David y Vilma) y recibir un acuerdo, los desacuerdos y una ruta recomendada.",
        pasos: [
          "Escribe el tema o la pregunta y pulsa «Abrir sesión».",
          "Ronda 1: cada gerente responde por separado, sin ver a los otros. Ronda 2: cada uno lee a los otros, los cuestiona y ajusta su postura.",
          "Cierre: queda arriba el Acuerdo, los Desacuerdos, la Ruta recomendada y una tabla de tareas. «Copiar tareas» copia la tabla.",
          "Si una IA falla, la sesión sigue con las otras y se marca cuál falló. Puedes escribir otro mensaje en la misma sesión cuando cierre.",
          "Opcional: invita a Pablo (u otro agente) a una sesión; sus propuestas las revisa David.",
        ],
        consejos: ["Los socios tienen la última palabra: el Consejo propone, no decide.", "Si se llega al tope de gasto mensual de IA, el Consejo se pausa y avisa."],
      },
      {
        id: "oficina",
        titulo: "Oficina",
        ruta: "/superadmin/oficina",
        paraQue: "Ver la oficina de Zilonix en vivo: cada agente en su área, su estado y lo que está haciendo.",
        pasos: [
          "Arrastra para girar la oficina, usa la rueda para acercar y alejar, y los botones para centrar un área.",
          "El punto de color de cada muñequito es su estado: trabajando, esperando respuesta, en sala de juntas, terminado o error.",
          "Cuando se abre una sesión del Consejo, los gerentes caminan a la sala de juntas.",
          "Toca un agente para ver qué hace, lo último que entregó, sus llamadas a herramientas y qué clave usa.",
          "En celular, o si tu equipo no soporta 3D, se ve como tarjetas.",
        ],
        consejos: ["La pantalla se actualiza sola cada pocos segundos."],
      },
      {
        id: "ia-consumo",
        titulo: "Consumo de IA",
        ruta: "/superadmin/ia-consumo",
        paraQue: "Ver cuánto se gasta en IA este mes por agente, proveedor y clave, y mantener la tabla de precios.",
        pasos: [
          "Revisa el gasto del mes contra el tope (variable IA_PRESUPUESTO_MENSUAL_USD en Railway).",
          "Mira el gasto por agente, por proveedor y por clave.",
          "En «Precios por modelo» carga el precio por millón de tokens de cada modelo: sin precio, el costo aparece en 0.",
        ],
        consejos: ["El tope solo cuenta las claves de la empresa; cada persona paga la suya."],
      },
    ],
  },
  {
    titulo: "Administración",
    secciones: [
      {
        id: "equipo",
        titulo: "Equipo superadmin",
        ruta: "/superadmin/equipo",
        paraQue: "Ver qué correos pueden entrar al panel superadmin.",
        pasos: [
          "Revisa la lista: los correos salen enmascarados.",
          "Para agregar o quitar a alguien, el equipo técnico cambia la variable SUPERADMIN_CORREOS en Railway (staging y producción). No se cambia desde esta pantalla.",
        ],
        consejos: ["Todas las personas de esta lista tienen los mismos permisos de superadmin."],
      },
      {
        id: "auditoria",
        titulo: "Auditoría",
        ruta: "/superadmin/auditoria",
        paraQue: "Revisar lo que ha hecho el equipo superadmin: cambios de plan, suspensiones, bodegas, notas y vistas con acceso temporal.",
        pasos: [
          "Revisa la tabla: son las últimas 100 acciones, la más reciente primero.",
          "Cada fila dice la fecha (hora UTC), la acción, sobre qué fue, la empresa y el detalle.",
        ],
        consejos: ["Es solo de lectura: nadie puede editar ni borrar una acción registrada."],
      },
      {
        id: "configuracion",
        titulo: "Configuración",
        ruta: "/superadmin/configuracion",
        paraQue: "Ver cómo está protegido el acceso al panel superadmin.",
        pasos: [
          "«2FA exigido»: si para entrar se pide el segundo factor de verificación.",
          "«Sesión»: después de cuántos minutos sin actividad se cierra la sesión sola.",
        ],
        consejos: ["Es solo de lectura: se cambia con variables de entorno en Railway (por ejemplo, SUPERADMIN_EXIGIR_2FA), que maneja el equipo técnico."],
      },
    ],
  },
];

export const SECCIONES_GUIA_SUPERADMIN: SeccionGuia[] = GUIA_SUPERADMIN.flatMap((g) => g.secciones);

// El detalle de una empresa vive en /superadmin/<id de la empresa>.
const DETALLE_EMPRESA = /^\/superadmin\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// La guía del módulo de una pantalla del superadmin: "/superadmin" solo
// exacto (Inicio); el detalle de una empresa, la de Empresas; el resto
// por prefijo de carpeta, gana el más largo. null si no tiene guía.
export function seccionSuperadminDeRuta(ruta: string): SeccionGuia | null {
  const limpia = ruta.replace(/\/+$/, "") || "/";
  const porId = (id: string) => SECCIONES_GUIA_SUPERADMIN.find((s) => s.id === id) ?? null;
  if (limpia === "/superadmin") return porId("inicio");
  if (DETALLE_EMPRESA.test(limpia)) return porId("empresas");
  let mejor: { seccion: SeccionGuia; largo: number } | null = null;
  for (const s of SECCIONES_GUIA_SUPERADMIN) {
    for (const prefijo of [s.ruta, ...(s.otrasRutas ?? [])]) {
      if (prefijo === "/superadmin") continue;
      if ((limpia === prefijo || limpia.startsWith(`${prefijo}/`)) && (!mejor || prefijo.length > mejor.largo)) {
        mejor = { seccion: s, largo: prefijo.length };
      }
    }
  }
  return mejor?.seccion ?? null;
}
