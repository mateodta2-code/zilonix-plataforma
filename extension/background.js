// Issue #210/#213 — relevo entre la pestaña de Mercado Libre/Amazon/
// Temu/AliExpress/Shein/Alibaba (content.js, que lee sold_quantity
// real de un candidato o un listado completo que la persona mandó con
// un clic real) y la pestaña del panel de Investigación de Zilonix
// (marcador-zilonix.js, que lo reenvía a la página con postMessage).
// Un Service Worker de background es el único lugar que puede hablar
// entre pestañas distintas en Manifest V3 — ningún content script
// puede mandarle un mensaje a otro directamente.
//
// A propósito, sin ningún permiso nuevo en manifest.json ("tabs" ni
// "host_permissions"): se manda el mensaje a TODAS las pestañas
// abiertas (chrome.tabs.query({}) no necesita permiso para los ids) y
// se ignora el error de las que no tienen ningún listener — en la
// práctica, solo la pestaña del panel de Investigación (la única con
// marcador-zilonix.js cargado) hace algo con el mensaje. Nunca abre,
// cierra ni navega ninguna pestaña por su cuenta fuera del escaneo de
// abajo (issue #221) — y ESE escaneo nunca arranca sin que la persona
// haya hecho clic en "Analizar" (ver más abajo).
"use strict";

// Issue #251 — "zilonix:dato-pagina-seguimiento" suma al mismo relevo
// genérico: Seguimiento no puede leer inventario/vendidos/publicaciones
// de un recurso AJENO por la API de Mercado Libre (403/ausente,
// confirmado en #250) — content.js lo manda cuando la persona abre la
// ficha de un competidor o la tienda que sigue, y solo la pestaña del
// panel de Seguimiento (con marcador-zilonix.js, y con el componente
// que escucha "dato-pagina-seguimiento" montado) hace algo con esto.
//
// Issue #44 (revisión de Pablo sobre el PR #290) — "zilonix:importar-publicar"
// SALIÓ de este relevo genérico y tiene su propio manejador, más abajo
// (buscar "Importar a Publicar abre o enfoca Publicar"): el relevo
// genérico de acá nunca abre ni enfoca ninguna pestaña por su cuenta —
// hasta esta tarea, "Importar a Publicar" dependía de que la persona YA
// tuviera /panel/publicar abierto a mano, y si no, el mensaje se perdía
// en silencio (bug real reportado por Mateo: "no pasó nada"). Ahora, sin
// ninguna pestaña de Publicar que acepte el mensaje, background.js abre
// o enfoca una sola — mismo espíritu que "zilonix:abrir-seguimientos"
// (más abajo), nunca el broadcast simple que sigue sirviendo para
// "zilonix:vendidos"/"zilonix:listado".
const TIPOS_RELEVADOS = new Set(["zilonix:vendidos", "zilonix:listado", "zilonix:dato-pagina-seguimiento"]);

// Issue #44 — "Importar a Publicar abre o enfoca Publicar". Mismos
// hosts EXACTOS que ORIGENES_SELLER_PERMITIDOS en marcador-zilonix.js
// (el único que escribe "zilonixUrlApp") — revalidados acá de nuevo
// antes de abrir una pestaña: background.js es el único lugar con el
// permiso real de abrir pestañas, así que es la última línea real de
// defensa (mismo criterio que PATRON_DOMINIO_SEGUIMIENTO_PERMITIDO,
// abajo, para "Actualizar todo").
const ORIGENES_SELLER_PERMITIDOS_PUBLICAR = ["https://seller.zilonix.com", "https://web-staging-d979.up.railway.app", "https://web-production-af270.up.railway.app"];
const URL_APP_PRODUCCION_DEFAULT = "https://seller.zilonix.com";

// Revisión de Pablo (sobre a6fdcbd, MED 2/LOW 4) — mismo criterio real
// que "zilonix:abrir-seguimientos" (más abajo): "zilonix:importar-link"
// y "zilonix:pedir-importacion-pendiente" los manda /panel/publicar
// (marcador-zilonix.js) — nunca basta con que el mensaje DIGA el tipo
// que dice, hay que confirmar que el REMITENTE de verdad sea esa
// pestaña. `remitente.tab.url` lo pone Chrome mismo (nunca lo manda la
// página ni el content script que originó el mensaje) — no se puede
// falsificar desde ahí. Mismos hosts exactos que
// ORIGENES_SELLER_PERMITIDOS_PUBLICAR, arriba.
function esRemitentePublicar(remitente) {
  const urlRemitente = remitente && remitente.tab && typeof remitente.tab.url === "string" ? remitente.tab.url : "";
  return ORIGENES_SELLER_PERMITIDOS_PUBLICAR.some((origen) => urlRemitente.startsWith(`${origen}/panel/publicar`));
}
const CLAVE_IMPORTACION_PENDIENTE = "importacionPendiente";
// 2 minutos — tope real: un payload de "Importar a Publicar" viejo
// (ej. la persona cerró la pestaña nueva sin llenar nada, y vuelve a
// intentar horas después desde otra ficha) nunca se entrega como si
// fuera de ahora.
const TIEMPO_MAX_IMPORTACION_PENDIENTE_MS = 2 * 60 * 1000;
// Evita abrir 2 pestañas con un doble clic real en 3s — mismo patrón
// que COOLDOWN_ABRIR_SEGUIMIENTOS_MS (chrome.storage.session, no una
// variable en memoria, para sobrevivir un reciclado del Service Worker
// entre el primer clic y el segundo).
const COOLDOWN_IMPORTAR_PUBLICAR_MS = 3000;

// "Analizar esta página" (tabla "Análisis del nicho") — la extensión
// solo manda lo que ya leyó del listado y dibuja lo que devuelve
// /api/extension/nicho (todo el cálculo vive en la plataforma). La
// llamada sale de ESTE Service Worker, con la sesión de Clerk que la
// persona ya tiene en el navegador (credentials: "include") — nunca un
// token guardado en la extensión. host_permissions del manifest cubre
// SOLO estos dos orígenes (producción nueva y staging), por eso la base
// nunca es la URL vieja de Railway de producción.
const ORIGEN_NICHO_PRODUCCION = "https://seller.zilonix.com";
const ORIGEN_NICHO_STAGING = "https://web-staging-d979.up.railway.app";

// Issue #414 — configuración remota (servidor, textos, interruptores).
// background.js la descarga de GET /api/extension/config (ruta pública,
// sin sesión) y la guarda YA validada en chrome.storage.local
// ("zilonixConfigRemota"); extension/config.js la lee de ahí. Si falla
// la red, la ruta o la validación, no se toca nada: la extensión sigue
// con lo último guardado o con sus valores por defecto seguros
// (Alibaba apagado). Se refresca como máximo cada 6 horas.
const CLAVE_CONFIG_REMOTA = "zilonixConfigRemota";
const CLAVE_CONFIG_REMOTA_TS = "zilonixConfigRemotaTs";
const REFRESCO_CONFIG_REMOTA_MS = 6 * 60 * 60 * 1000;

function sanearConfigRemotaBackground(cruda) {
  // Misma validación que extension/config.js (sanearConfigRemota) —
  // este Service Worker no carga ese archivo, así que se repite acá lo
  // mínimo: claves conocidas, booleanos y strings cortos.
  const limpia = { interruptores: { alibaba: false }, textos: { avisoSinSesion: "Inicia sesión en Zilonix Seller para analizar" }, urlApp: null };
  if (!cruda || typeof cruda !== "object") return limpia;
  if (cruda.interruptores && typeof cruda.interruptores.alibaba === "boolean") limpia.interruptores.alibaba = cruda.interruptores.alibaba;
  const aviso = cruda.textos && cruda.textos.avisoSinSesion;
  if (typeof aviso === "string" && aviso.trim() && aviso.length <= 200) limpia.textos.avisoSinSesion = aviso;
  if (typeof cruda.urlApp === "string" && ORIGENES_SELLER_PERMITIDOS_PUBLICAR.includes(cruda.urlApp)) limpia.urlApp = cruda.urlApp;
  return limpia;
}

function refrescarConfigRemota() {
  try {
    chrome.storage.local.get({ zilonixUrlApp: null, [CLAVE_CONFIG_REMOTA_TS]: 0 }, async (datos) => {
      if (Date.now() - (Number(datos[CLAVE_CONFIG_REMOTA_TS]) || 0) < REFRESCO_CONFIG_REMOTA_MS) return;
      const origen = ORIGENES_SELLER_PERMITIDOS_PUBLICAR.includes(datos.zilonixUrlApp) ? datos.zilonixUrlApp : URL_APP_PRODUCCION_DEFAULT;
      try {
        const respuesta = await fetch(`${origen}/api/extension/config`, { credentials: "omit", redirect: "error", cache: "no-store" });
        if (!respuesta.ok) return;
        const cuerpo = await respuesta.json();
        chrome.storage.local.set({ [CLAVE_CONFIG_REMOTA]: sanearConfigRemotaBackground(cuerpo), [CLAVE_CONFIG_REMOTA_TS]: Date.now() });
      } catch {
        // Sin red o respuesta inválida: se queda con lo que ya hay.
      }
    });
  } catch {
    // Contexto invalidado — nunca rompe nada.
  }
}

function resolverOrigenNicho(callback) {
  chrome.storage.local.get({ zilonixUrlApp: null }, (datos) => {
    callback(datos.zilonixUrlApp === ORIGEN_NICHO_STAGING ? ORIGEN_NICHO_STAGING : ORIGEN_NICHO_PRODUCCION);
  });
}

function analizarNicho(payload, responder) {
  resolverOrigenNicho(async (origen) => {
    const urlLogin = `${origen}/iniciar-sesion`;
    try {
      const respuesta = await fetch(`${origen}/api/extension/nicho`, {
        method: "POST",
        credentials: "include",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: payload && payload.host,
          productos: payload && payload.productos,
          columna: payload && payload.columna,
          direccion: payload && payload.direccion,
        }),
      });
      if (respuesta.type === "opaqueredirect" || respuesta.status === 401 || (respuesta.status >= 300 && respuesta.status < 400)) {
        responder({ estado: "sin-sesion", url: urlLogin });
        return;
      }
      if (respuesta.status === 403) {
        responder({ estado: "sin-permiso" });
        return;
      }
      const cuerpo = await respuesta.json().catch(() => null);
      if (!respuesta.ok || !cuerpo || cuerpo.ok !== true) {
        responder({ estado: "error", motivo: cuerpo && cuerpo.error === "pais_no_soportado" ? "pais" : "servidor" });
        return;
      }
      responder({ estado: "ok", datos: cuerpo });
    } catch {
      responder({ estado: "error", motivo: "red" });
    }
  });
}

// Issue #44 — misma idea que CONFIG.URL_APP (extension/config.js) pero
// del lado del Service Worker, que nunca carga ese archivo (solo corre
// en páginas de Mercado Libre) — lee "zilonixUrlApp" directo de
// chrome.storage.local, mismo criterio: solo se usa si está en la
// allowlist, si no, cae a producción — nunca confía en que
// marcador-zilonix.js fue la única forma de llegar ahí.
function resolverUrlPublicar(callback) {
  chrome.storage.local.get({ zilonixUrlApp: null }, (datos) => {
    const guardada = typeof datos.zilonixUrlApp === "string" ? datos.zilonixUrlApp : null;
    const base = guardada && ORIGENES_SELLER_PERMITIDOS_PUBLICAR.includes(guardada) ? guardada : URL_APP_PRODUCCION_DEFAULT;
    callback(`${base}/panel/publicar`);
  });
}

// Issue #44 — "Importar publicación desde un link" (anexo): la persona
// pega CUALQUIER link de Mercado Libre en /panel/publicar y le da
// "Traer datos de ese link" — la extensión abre esa publicación en una
// pestaña de fondo, la lee, la cierra, y llena el formulario con el
// MISMO mensaje "zilonix:importar-publicar" que ya usa el botón
// "Importar a Publicar" (nunca un tipo de mensaje aparte para el
// resultado — PaginaPublicar.tsx no necesita saber de dónde vino).
//
// Mismo criterio de seguridad que PATRON_DOMINIO_SEGUIMIENTO_PERMITIDO
// (arriba, "Actualizar todo") — la ÚLTIMA línea real de defensa antes
// de abrir una pestaña nunca puede confiar solo en lo que ya validó la
// página: aunque SeccionesImportar.tsx valide el link del lado del
// cliente, background.js es quien de verdad tiene el permiso de abrir
// pestañas, así que vuelve a validar acá.
const PATRON_DOMINIO_IMPORTAR_LINK_PERMITIDO =
  /^https:\/\/([a-z0-9-]+\.)*mercado(libre\.(com\.co|com\.ar|com\.mx|cl|com\.uy|com\.pe)|livre\.com\.br)\//i;
// meli.la es el acortador REAL de Mercado Libre para "Compartir" un
// link — nunca se sabe a qué URL final resuelve hasta que el
// navegador lo navega de verdad (es justo lo que hace chrome.tabs.create
// de abajo), así que se acepta SOLO como punto de PARTIDA — nunca como
// destino confirmado. `esUrlFinalDeMercadoLibre` (abajo) es quien
// exige que la URL FINAL, después de cualquier redirect, sí sea de
// verdad un dominio de Mercado Libre antes de pedirle a content.js que
// lea algo — si meli.la termina mandando a cualquier otro lado, nunca
// se lee esa página.
const PATRON_LINK_CORTO_ML = /^https:\/\/meli\.la\//i;

function esLinkImportarValido(link) {
  return typeof link === "string" && (PATRON_DOMINIO_IMPORTAR_LINK_PERMITIDO.test(link) || PATRON_LINK_CORTO_ML.test(link));
}

function esUrlFinalDeMercadoLibre(url) {
  return typeof url === "string" && PATRON_DOMINIO_IMPORTAR_LINK_PERMITIDO.test(url);
}

// Esta extensión no pide el permiso "tabs" ni host_permissions de
// Mercado Libre (a propósito, para la Chrome Web Store): Chrome le
// OCULTA `tab.url` de esas pestañas. Antes, "url ausente" se trataba
// como "no es Mercado Libre" y nunca se pedía leer la ficha (todas
// quedaban "solo datos del listado"). Ahora: ausente = se pide leer
// igual (content.js solo existe en dominios de Mercado Libre, así que
// en cualquier otro sitio el mensaje no llega a nadie); presente y
// ajeno = nunca se lee.
function urlPermiteLeerFicha(url) {
  return typeof url !== "string" || esUrlFinalDeMercadoLibre(url);
}

// Evita que un clic repetido (o un reenvío del mismo mensaje) dispare
// varias lecturas casi juntas — mismo criterio y mismo storage
// (chrome.storage.session, sobrevive un reciclado del Service Worker)
// que COOLDOWN_ABRIR_SEGUIMIENTOS_MS/COOLDOWN_IMPORTAR_PUBLICAR_MS,
// arriba.
const COOLDOWN_IMPORTAR_LINK_MS = 5_000;
// Tope real: si Mercado Libre nunca contesta (red lenta, bloqueo,
// captcha que nadie resuelve), la pestaña de lectura no queda abierta
// para siempre — se cierra sola y se avisa.
const TIEMPO_MAX_IMPORTAR_LINK_MS = 30_000;

// "Máximo una lectura a la vez" — por PESTAÑA SOLICITANTE (la de
// /panel/publicar que pidió el link), mismo criterio que
// escaneosActivos/resenasActivas/escaneosPlataforma más abajo en este
// archivo: un pedido NUEVO desde la MISMA pestaña cancela el anterior
// (nunca 2 lecturas de la misma pestaña a la vez); pestañas de Publicar
// DISTINTAS (2 ventanas, por ejemplo) sí pueden tener cada una la suya,
// sin pisarse. En memoria a propósito (no chrome.storage.session): si
// el Service Worker se recicla a mitad de una lectura, la pestaña
// queda huérfana — mismo límite conocido y documentado que el resto de
// los escaneos de este archivo (issue #221).
const lecturasLinkActivas = new Map(); // tabIdSolicitante -> { tabIdLectura, timeoutId, listenerOnUpdated }

function cancelarLecturaLinkActiva(tabIdSolicitante) {
  const activa = lecturasLinkActivas.get(tabIdSolicitante);
  if (!activa) return;
  clearTimeout(activa.timeoutId);
  if (activa.listenerOnUpdated) chrome.tabs.onUpdated.removeListener(activa.listenerOnUpdated);
  if (activa.tabIdLectura != null) chrome.tabs.remove(activa.tabIdLectura, () => void chrome.runtime.lastError);
  lecturasLinkActivas.delete(tabIdSolicitante);
}

function terminarLecturaLink(tabIdSolicitante, respuesta) {
  const activa = lecturasLinkActivas.get(tabIdSolicitante);
  if (!activa) return;
  clearTimeout(activa.timeoutId);
  if (activa.listenerOnUpdated) chrome.tabs.onUpdated.removeListener(activa.listenerOnUpdated);
  const tabIdLectura = activa.tabIdLectura;
  lecturasLinkActivas.delete(tabIdSolicitante);
  if (tabIdLectura != null) chrome.tabs.remove(tabIdLectura, () => void chrome.runtime.lastError);
  chrome.tabs.sendMessage(tabIdSolicitante, respuesta, () => void chrome.runtime.lastError);
}

function iniciarImportarLink(tabIdSolicitante, link) {
  cancelarLecturaLinkActiva(tabIdSolicitante); // nunca 2 lecturas de la misma pestaña a la vez — la nueva reemplaza a la anterior

  chrome.tabs.create({ url: link, active: false }, (tab) => {
    if (chrome.runtime.lastError || !tab || tab.id == null) {
      chrome.tabs.sendMessage(
        tabIdSolicitante,
        { tipo: "zilonix:importar-link-error", payload: { razon: "no_se_pudo_abrir" } },
        () => void chrome.runtime.lastError
      );
      return;
    }
    const tabIdLectura = tab.id;

    const timeoutId = setTimeout(() => {
      terminarLecturaLink(tabIdSolicitante, { tipo: "zilonix:importar-link-error", payload: { razon: "timeout" } });
    }, TIEMPO_MAX_IMPORTAR_LINK_MS);

    // Issue #44 — "background se lo dice a esa pestaña por su id,
    // nunca porque la página lo pida": se espera a que la pestaña
    // termine de cargar (status "complete" — puede dispararse más de
    // una vez con meli.la, una por cada salto del redirect) y, recién
    // con la URL FINAL confirmada, se decide. Si la URL final YA es de
    // Mercado Libre, se le pide a esa pestaña que lea. Si terminó de
    // cargar en cualquier OTRO dominio (meli.la que mandó a otro lado,
    // o cualquier cosa rara), se corta ahí mismo — nunca se intenta
    // leer una página que no sea de Mercado Libre.
    function alActualizarTab(idActualizado, cambioInfo, tabActualizada) {
      if (idActualizado !== tabIdLectura || cambioInfo.status !== "complete") return;
      const urlFinal = tabActualizada && typeof tabActualizada.url === "string" ? tabActualizada.url : "";
      if (PATRON_LINK_CORTO_ML.test(urlFinal)) return; // todavía en meli.la (o una redirección intermedia propia) — espera el próximo "complete"
      chrome.tabs.onUpdated.removeListener(alActualizarTab);
      const activa = lecturasLinkActivas.get(tabIdSolicitante);
      if (activa) activa.listenerOnUpdated = null; // ya no hay nada que sacar al cancelar/terminar
      if (!urlPermiteLeerFicha(tabActualizada && tabActualizada.url)) {
        terminarLecturaLink(tabIdSolicitante, { tipo: "zilonix:importar-link-error", payload: { razon: "no_es_mercadolibre" } });
        return;
      }
      chrome.tabs.sendMessage(tabIdLectura, { tipo: "zilonix:leer-para-importar" }, () => void chrome.runtime.lastError);
    }
    chrome.tabs.onUpdated.addListener(alActualizarTab);

    lecturasLinkActivas.set(tabIdSolicitante, { tabIdLectura, timeoutId, listenerOnUpdated: alActualizarTab });
  });
}

// Issue #251 (revisión de Pablo, punto 4) — "que la lectura no dependa
// de tener abierta la pestaña de Seguimiento". Decisión de Mateo:
// SOLO cola + vaciado oportunista, nunca abrir una pestaña por su
// cuenta (seguiría siendo cierto que esta extensión "nunca navega sin
// un clic real" — abrir una pestaña nueva en automático para vaciar la
// cola habría roto esa garantía, documentada en LEEME.md, y hubiera
// necesitado un permiso nuevo en manifest.json solo para eso).
// chrome.storage.session (permiso "storage", nuevo en esta tarea — el
// único que tiene esta extensión) persiste mientras Chrome esté
// abierto, sin sobrevivir un reinicio del navegador: correcto para
// este dato (una lectura de página vieja ya no vale mucho) y evita
// guardar nada permanente sin que la persona lo sepa.
// Tope de seguridad — si de verdad nadie abre Seguimiento en mucho
// tiempo, la cola no crece sin límite; se descarta lo más viejo primero.
const TOPE_COLA_SEGUIMIENTO = 200;

// Issue #251, punto 9 (corrección de Pablo) — bug real: abrir varios
// `window.open()` en bucle desde la página (BotonActualizarTodo.tsx)
// lo bloquea el popup-blocker de Chrome después del primero o
// segundo, aunque venga de un clic real. `chrome.tabs.create` no es
// un popup — no lo bloquea — así que el botón manda los links por
// postMessage/marcador-zilonix.js y background.js (acá, privilegiado)
// es quien de verdad los abre. Mismo tope (5+5=10 competidores) y
// mismo allowlist de dominio QUE TAMBIÉN se revisan acá, nunca solo en
// la página: background.js es quien tiene el permiso real de abrir
// pestañas, así que es la última línea real de defensa.
const TOPE_SEGUIMIENTOS_ABRIR = 10;
const PATRON_DOMINIO_SEGUIMIENTO_PERMITIDO =
  /^https:\/\/([a-z0-9-]+\.)*mercado(libre\.(com\.co|com\.ar|com\.mx|cl|com\.uy|com\.pe)|livre\.com\.br)\//i;
// Corrección de Pablo (sobre 8474c60) — 30s entre lotes de "Actualizar
// todo": un clic repetido (o un reenvío del mismo mensaje) nunca
// vuelve a abrir pestañas antes de este tiempo.
const COOLDOWN_ABRIR_SEGUIMIENTOS_MS = 30_000;

// Issue #252, punto 5 — Mateo confirmó que "Actualizar todo" SÍ abre
// las pestañas (las 4 se abrieron de verdad), pero se quedan abiertas
// para siempre — nadie las cierra. Se guarda el id de cada pestaña que
// background.js (acá, el único con el permiso real) abrió para ese
// botón, en chrome.storage.session (sobrevive un reciclado del
// Service Worker, igual que colaSeguimiento más arriba; nunca un
// reinicio de Chrome — correcto, una pestaña que ya no existe tampoco
// sobrevive eso). Nunca se guarda el id de una pestaña que la persona
// abrió a mano (ni "Actualizar todo" ni nada de este archivo abre
// pestañas fuera de los `chrome.tabs.create` ya documentados) — y
// cerrarPestanaActualizarTodo (abajo) SOLO cierra un id que esté en
// esta lista, nunca "la pestaña que mandó el mensaje" a ciegas.
const TIEMPO_MAX_PESTANA_ACTUALIZAR_TODO_MS = 45_000;
// Corrección de Pablo (revisión del PR #260, punto 5) — espera real
// sin lecturas NUEVAS de esa pestaña antes de cerrarla: la primera
// lectura que llega puede no ser la última — el MutationObserver de
// content.js sigue completando datos (inventario, después vendidos)
// con varias relecturas de la misma carga de página, y cerrar con la
// primera las cortaría a la mitad. El tope absoluto sigue siendo
// TIEMPO_MAX_PESTANA_ACTUALIZAR_TODO_MS (45s desde que se abrió, nunca
// desde la última lectura) — manda igual aunque las relecturas nunca
// paren.
const TIEMPO_ESPERA_SIN_NUEVAS_LECTURAS_MS = 5_000;

// Corrección de Pablo (revisión del PR #260, punto 1) — bug real
// confirmado con un mock de storage con retraso: registrar/cerrar/
// desregistrar hacían su propio get→modificar→set sin ninguna
// exclusión entre sí — dos llamadas casi simultáneas (ej. el `for` de
// "Actualizar todo" creando 4 pestañas una tras otra) leían la MISMA
// lista vieja y el último `set` pisaba el trabajo de las demás (de 4
// pestañas, solo 2 quedaban registradas, y solo esas se llegaban a
// cerrar). TODA lectura+escritura de `pestanasActualizarTodo` pasa
// ahora por esta cola de promesas — cada operación espera a que la
// anterior termine antes de leer el storage, así que ninguna puede
// pisar lo que la otra acaba de escribir. `transformar(lista)` recibe
// la lista ACTUAL (nunca una copia vieja) y devuelve la lista nueva a
// guardar.
let colaPestanasActualizarTodo = Promise.resolve();

function conPestanasActualizarTodo(transformar) {
  const resultado = colaPestanasActualizarTodo.then(
    () =>
      new Promise((resolve) => {
        chrome.storage.session.get({ pestanasActualizarTodo: [] }, (datos) => {
          const lista = Array.isArray(datos.pestanasActualizarTodo) ? datos.pestanasActualizarTodo : [];
          const listaNueva = transformar(lista);
          chrome.storage.session.set({ pestanasActualizarTodo: listaNueva }, () => resolve(listaNueva));
        });
      })
  );
  // La cola sigue andando aunque esta operación puntual falle — nunca
  // se traba para las que vengan después.
  colaPestanasActualizarTodo = resultado.then(
    () => undefined,
    () => undefined
  );
  return resultado;
}

function registrarPestanaActualizarTodo(tabId) {
  if (tabId == null) return;
  conPestanasActualizarTodo((lista) => [...lista, { tabId, creadoMs: Date.now() }]);
  // Respaldo ABSOLUTO de los 45s en memoria — si el Service Worker se
  // recicla antes de que esto dispare, cerrarPestanasActualizarTodoVencidas()
  // (abajo) alcanza a cerrarla igual apenas el worker vuelva a
  // despertar por cualquier motivo, tarde pero nunca para siempre.
  setTimeout(() => cerrarPestanaActualizarTodo(tabId), TIEMPO_MAX_PESTANA_ACTUALIZAR_TODO_MS);
}

// Cierra `tabId` SOLO si de verdad está en la lista de pestañas que
// "Actualizar todo" abrió — nunca una pestaña que la persona abrió a
// mano, y nunca dos veces la misma (una vez que sale de la lista, una
// segunda llamada con el mismo id no hace nada). `chrome.tabs.remove`
// sobre una pestaña que la persona ya cerró a mano da un
// `chrome.runtime.lastError` normal (nunca un error real que haga
// falta mostrar en ningún lado), igual que el resto de este archivo.
function cerrarPestanaActualizarTodo(tabId) {
  conPestanasActualizarTodo((lista) => {
    if (!lista.some((p) => p.tabId === tabId)) return lista;
    chrome.tabs.remove(tabId, () => void chrome.runtime.lastError);
    return lista.filter((p) => p.tabId !== tabId);
  });
}

// Issue #252, punto 5 — "si la persona activó o se puso a usar esa
// pestaña, no la cierres": apenas se activa (se le da foco) CUALQUIER
// pestaña, se desregistra de la lista — nunca más se cierra sola,
// ni porque su lectura llegue después ni por el respaldo de 45s.
// Desregistrar un id que no estaba en la lista (la inmensa mayoría de
// las activaciones, de pestañas que la extensión nunca abrió) no hace
// nada. `chrome.tabs.onActivated` no necesita ningún permiso nuevo
// (ni "tabs" ni "host_permissions") — mismo criterio de todo este
// archivo, documentado arriba.
function desregistrarPestanaActualizarTodo(tabId) {
  conPestanasActualizarTodo((lista) => lista.filter((p) => p.tabId !== tabId));
}

// Corrección de Pablo (revisión del PR #260, punto 5) — nunca cierra
// con la PRIMERA lectura: espera TIEMPO_ESPERA_SIN_NUEVAS_LECTURAS_MS
// sin que llegue una lectura NUEVA de esa misma pestaña — cada lectura
// nueva reinicia esta espera (clearTimeout + un timer nuevo); el
// respaldo absoluto de 45s (desde que se abrió la pestaña,
// registrarPestanaActualizarTodo) manda igual, sin importar cuántas
// veces se reinicie esto.
const timersEsperaCierre = new Map(); // tabId -> timeoutId del debounce, nunca persistido (se pierde si el worker se recicla, igual que cualquier setTimeout de este archivo)

function programarCierrePorInactividad(tabId) {
  const timerAnterior = timersEsperaCierre.get(tabId);
  if (timerAnterior != null) clearTimeout(timerAnterior);
  const timerId = setTimeout(() => {
    timersEsperaCierre.delete(tabId);
    cerrarPestanaActualizarTodo(tabId);
  }, TIEMPO_ESPERA_SIN_NUEVAS_LECTURAS_MS);
  timersEsperaCierre.set(tabId, timerId);
}

// Corrección de Pablo (revisión del PR #260, punto 2) — bug real: el
// `setTimeout` de 45s (registrarPestanaActualizarTodo, arriba) se
// pierde si el Service Worker de Manifest V3 se duerme por
// inactividad — justo el caso más probable cuando la lectura NUNCA
// llega (nada mantiene al worker despierto). Sin ningún permiso
// nuevo: cada vez que el worker despierta por cualquier motivo (un
// mensaje nuevo, una pestaña que se activa, `onStartup`, o simplemente
// porque este script se vuelve a cargar — la llamada suelta de más
// abajo) se recorre el registro completo y se cierra cualquier entrada
// con `creadoMs` de más de TIEMPO_MAX_PESTANA_ACTUALIZAR_TODO_MS — red
// de seguridad real, independiente de que el `setTimeout` puntual de
// esa pestaña haya sobrevivido o no.
function cerrarPestanasActualizarTodoVencidas() {
  const ahoraMs = Date.now();
  chrome.storage.session.get({ pestanasActualizarTodo: [] }, (datos) => {
    const lista = Array.isArray(datos.pestanasActualizarTodo) ? datos.pestanasActualizarTodo : [];
    for (const p of lista) {
      if (ahoraMs - p.creadoMs >= TIEMPO_MAX_PESTANA_ACTUALIZAR_TODO_MS) cerrarPestanaActualizarTodo(p.tabId);
    }
  });
}
// "Al cargar" — este script entero se vuelve a ejecutar cada vez que
// el Service Worker despierta (Manifest V3 no lo mantiene vivo entre
// eventos), así que esta llamada suelta YA cubre ese caso sin falta.
cerrarPestanasActualizarTodoVencidas();
chrome.runtime.onStartup.addListener(() => cerrarPestanasActualizarTodoVencidas());
refrescarConfigRemota();

// Corrección de Pablo (revisión del PR #260, punto 2) — si la persona
// cierra a mano una de estas pestañas ANTES de que llegue su lectura o
// de que pasen los 45s, se desregistra apenas Chrome avisa que ya no
// existe — mejor higiene (la lista nunca acumula ids de pestañas que
// ya no existen) aunque llamar chrome.tabs.remove sobre un id que ya
// no existe tampoco sería un error real (mismo chrome.runtime.lastError
// normal de siempre).
chrome.tabs.onRemoved.addListener((tabId) => {
  desregistrarPestanaActualizarTodo(tabId);
  // Optimización — si se cierra Optimización, se corta la búsqueda; si
  // la persona cierra la pestaña de lectura, se devuelve lo leído hasta
  // ahí.
  if (competidoresActivos.has(tabId)) {
    const estado = competidoresActivos.get(tabId);
    limpiarEsperaCompetidor(estado);
    competidoresActivos.delete(tabId);
    if (estado.tabId != null) chrome.tabs.remove(estado.tabId, () => void chrome.runtime.lastError);
  } else {
    const tabIdPanel = competidoresDePestanaLectura(tabId);
    if (tabIdPanel != null) {
      const estado = competidoresActivos.get(tabIdPanel);
      estado.tabId = null;
      if (estado.fase === "ficha" && estado.resultados.length > 0) finalizarCompetidores(tabIdPanel);
      else terminarCompetidores(tabIdPanel, errorCompetidores(estado, "cerrada"));
    }
  }
  // Issue #44 — mismo criterio: si la persona cierra a mano la
  // pestaña de Publicar que pidió un link (o la propia pestaña de
  // LECTURA, por cualquier motivo), se limpia la lectura activa
  // correspondiente — nunca se intenta `chrome.tabs.remove` sobre un
  // id que ya no existe, ni se deja un timeout/listener huérfano
  // corriendo para nada.
  if (lecturasLinkActivas.has(tabId)) {
    cancelarLecturaLinkActiva(tabId);
  } else {
    for (const [tabIdSolicitante, activa] of lecturasLinkActivas) {
      if (activa.tabIdLectura === tabId) {
        cancelarLecturaLinkActiva(tabIdSolicitante);
        break;
      }
    }
  }
});

function encolarDatoPaginaSeguimiento(payload) {
  chrome.storage.session.get({ colaSeguimiento: [] }, (datos) => {
    const cola = Array.isArray(datos.colaSeguimiento) ? datos.colaSeguimiento : [];
    cola.push(payload);
    while (cola.length > TOPE_COLA_SEGUIMIENTO) cola.shift();
    chrome.storage.session.set({ colaSeguimiento: cola });
  });
}

// Issue #251 — la página de Seguimiento (EscuchaExtension.tsx) pide
// esto una vez al montar, vía marcador-zilonix.js (dirección PÁGINA ->
// EXTENSIÓN, mismo criterio que "iniciar-escaneo"). Reenvía toda la
// cola encolada y la vacía — "oportunista": si NINGUNA pestaña la
// recibe de verdad, se queda intacta para el próximo intento, nunca se
// pierde por las dudas.
//
// Corrección de Pablo — dos cambios reales sobre el diseño anterior:
// (1) un solo mensaje con TODA la cola (`zilonix:cola-seguimiento`,
// `{payloads: [...]}`) por pestaña, en vez de un `chrome.tabs.sendMessage`
// por cada lectura encolada — EscuchaExtension.tsx la guarda con una
// sola Server Action y un solo router.refresh(), nunca uno por
// lectura. (2) la cola solo se vacía DESPUÉS de confirmar la entrega
// (con ack real de marcador-zilonix.js, que ahora responde {ok:true}):
// antes se vaciaba ANTES de intentar mandarla — si chrome.tabs.sendMessage
// fallaba (la pestaña de Seguimiento todavía no había montado su
// listener, o cualquier falla transitoria), esa cola completa se
// perdía para siempre.
function vaciarColaSeguimiento() {
  chrome.storage.session.get({ colaSeguimiento: [] }, (datos) => {
    const cola = Array.isArray(datos.colaSeguimiento) ? datos.colaSeguimiento : [];
    if (!cola.length) return;
    const tamanioEnviado = cola.length; // cuántos elementos de ESTE intento — nunca más de lo que de verdad se mandó
    chrome.tabs.query({}, (pestanas) => {
      if (pestanas.length === 0) return; // nada que intentar — la cola queda intacta para el próximo "pedir-cola-seguimiento"
      let entregada = false;
      let pendientes = pestanas.length;
      const terminar = () => {
        pendientes -= 1;
        if (pendientes > 0) return;
        if (!entregada) return;
        // Corrección de Pablo (sobre 8474c60) — nunca
        // chrome.storage.session.set({colaSeguimiento: []}): mientras
        // se esperaba la respuesta de las pestañas (async), pudo haber
        // llegado una lectura NUEVA (encolarDatoPaginaSeguimiento la
        // agrega al final) — vaciar TODO la perdería. Se vuelve a leer
        // la cola actual y se quitan solo los primeros `tamanioEnviado`
        // elementos (los que de verdad se mandaron en este intento,
        // siempre al principio porque solo se agrega al final) — lo
        // que se encoló después queda intacto para el próximo vaciado.
        chrome.storage.session.get({ colaSeguimiento: [] }, (datosActuales) => {
          const colaActual = Array.isArray(datosActuales.colaSeguimiento) ? datosActuales.colaSeguimiento : [];
          chrome.storage.session.set({ colaSeguimiento: colaActual.slice(tamanioEnviado) });
        });
      };
      for (const pestana of pestanas) {
        if (pestana.id == null) {
          terminar();
          continue;
        }
        chrome.tabs.sendMessage(pestana.id, { tipo: "zilonix:cola-seguimiento", payload: { payloads: cola } }, (respuesta) => {
          const error = chrome.runtime.lastError; // pestaña sin marcador-zilonix.js — nunca un error real
          void error;
          if (!error && respuesta && respuesta.ok) entregada = true;
          terminar();
        });
      }
    });
  });
}

// Issue #221 — "Analizar estilo OS": orquesta el escaneo acotado de
// listados REALES de Mercado Libre que arranca con "Analizar". Todo
// esto corre a partir de UN SOLO clic real (ver app/panel/investigacion/
// FormularioAnalizar.tsx + analizarClic.ts, que autoriza el mensaje
// "zilonix:iniciar-escaneo" que dispara todo esto) — nunca se repite
// solo, nunca abre más pestañas de las que la persona autorizó con ese
// clic.
//
// Limitación conocida, documentada a propósito: un Service Worker de
// Manifest V3 puede reciclarse si queda inactivo (~30s sin eventos).
// Un escaneo de 4 variantes con 15s de margen cada una normalmente lo
// mantiene vivo (cada chrome.tabs.create/onMessage reinicia el
// contador de inactividad) — pero si Chrome lo recicla a mitad de
// camino, el escaneo en curso se pierde (las pestañas que ya estén
// abiertas igual se cierran solas por el timeout del lado de la
// pestaña... no, ESE timeout también vive en este mismo Service
// Worker). Mientras no haya una alternativa con estado persistido
// (chrome.storage.session), el peor caso es "el escaneo no avisa que
// terminó" — el panel tiene su propio timeout del lado del cliente
// (PanelInvestigacion.tsx) para no quedarse mostrando "Escaneando..."
// para siempre.
const TOPE_TERMINOS_ESCANEO = 5; // issue #225 — término + hasta 4 variantes (IA + respaldo de reglas) = 5 queries, nunca más
const TOPE_PRODUCTOS_POR_VARIANTE = 30; // issue #229 — "maximizar volumen" subió esto de 20 a 30; el tope real vive en content.js (TOPE_PRODUCTOS_ENVIO_LISTADO), este es solo documentación
// Issue #227 — 15s fijos, pedido explícito de Sharel; confirmado
// además por Cowork en zilonix-os-web (chrome-extension-busqueda/
// scraper-listado.js, esperarTarjetas) como el tiempo real que ML
// necesita para pintar resultados cuando tarda (antes 8s, se quedaba
// corto) — mismo valor que TIEMPO_MAX_POR_TERMINO_MS (plataformas
// no-ML, más abajo) y TIEMPO_MAX_RESENA_MS (reseñas) — las 3 unificadas
// a 15000 por este issue, nunca más un número distinto por mecanismo.
const TIMEOUT_POR_VARIANTE_MS = 15000; // si una pestaña nunca contesta (bloqueo, captcha, red lenta), no se cuelga para siempre
void TOPE_PRODUCTOS_POR_VARIANTE;

// Un escaneo activo por pestaña del PANEL que lo pidió (nunca por
// pestaña de listado) — admite, en teoría, más de una pestaña de
// Investigación escaneando a la vez sin pisarse.
const escaneosActivos = new Map(); // tabIdPanel -> { terminos, indice, resultados, tabIdActual, timeoutId }

// Issue #227 — selector de país ML. SOLO Colombia (CO) está confirmado
// en vivo contra producción, en esta misma tarea (listado.mercadolibre.com.co) —
// los otros 5 dominios son del conocimiento público real de Mercado
// Libre (sus propios dominios regionales, no un detalle interno de
// scraping) pero construidos por sustitución del mismo patrón
// "listado.<dominio>/<término>", NUNCA probados en vivo todavía —
// pendiente de confirmar en el smoke de staging para AR/BR/MX/CL/UY/PE.
// Brasil es "mercadolivre" (marca en portugués), nunca "mercadolibre" —
// y Chile es "mercadolibre.cl" (sin "com." en el medio), los dos
// confirmados como dominios reales públicos de Mercado Libre.
// Issue #235 — bug real de Brasil, confirmado con evidencia real (no
// adivinado): listado.mercadolibre.com.co SÍ se puede confirmar en
// vivo desde este sandbox (bloqueado) pero la Wayback Machine de
// archive.org sí deja ver una captura real reciente de CADA sitio sin
// disparar el bloqueo de Mercado Libre — se usó esa vía para
// confirmar el subdominio real de cada país antes de tocar nada acá.
// `listado.mercadolibre.com.ar/zapatillas` tiene una captura real
// (confirma que el resto de países hispanohablantes SÍ usan
// "listado") — pero `listado.mercadolivre.com.br/...` NUNCA tuvo
// ninguna captura, mientras que `lista.mercadolivre.com.br/tenis` SÍ
// tiene una real, con tarjetas `li.ui-search-layout__item` reales e
// ids `MLB...` reales adentro. Brasil usa "lista" (portugués),
// nunca "listado" (español) — consistente con que el dominio en sí ya
// es "mercadolivre", no "mercadolibre". Hasta esta tarea, `urlListadoMl`
// armaba SIEMPRE `listado.${dominio}` para los 7 países por igual —
// para Brasil eso arma una URL que no es una página de listado real,
// así que nunca podía haber bloque ahí, sin importar qué tan bien
// funcionaran clasificarLinkListadoMl/tipoDePagina (#233).
const DOMINIOS_ML_PAIS = {
  CO: { dominio: "mercadolibre.com.co", nombre: "Mercado Libre Colombia", subdominioListado: "listado" },
  AR: { dominio: "mercadolibre.com.ar", nombre: "Mercado Libre Argentina", subdominioListado: "listado" },
  BR: { dominio: "mercadolivre.com.br", nombre: "Mercado Libre Brasil", subdominioListado: "lista" },
  MX: { dominio: "mercadolibre.com.mx", nombre: "Mercado Libre México", subdominioListado: "listado" },
  CL: { dominio: "mercadolibre.cl", nombre: "Mercado Libre Chile", subdominioListado: "listado" },
  UY: { dominio: "mercadolibre.com.uy", nombre: "Mercado Libre Uruguay", subdominioListado: "listado" },
  PE: { dominio: "mercadolibre.com.pe", nombre: "Mercado Libre Perú", subdominioListado: "listado" },
};

function urlListadoMl(termino, pais) {
  // Formato real confirmado contra producción para Colombia: palabras
  // separadas por guión, nunca espacios codificados. El marcador
  // "_zilonix_escaneo=1" (propio, nunca de Mercado Libre) es lo que
  // content.js usa para saber que esta pestaña puntual la abrió el
  // escaneo automático — nunca una persona a mano.
  const config = DOMINIOS_ML_PAIS[pais] || DOMINIOS_ML_PAIS.CO;
  const limpio = termino.trim().toLowerCase().replace(/\s+/g, "-");
  return `https://${config.subdominioListado}.${config.dominio}/${encodeURIComponent(limpio)}?_zilonix_escaneo=1`;
}

function iniciarEscaneo(tabIdPanel, terminosCrudos, pais) {
  // Si ya había un escaneo en curso para esta misma pestaña del panel
  // (ej. doble submit), se descarta el viejo — nunca dos escaneos
  // pisándose las pestañas entre sí.
  const anterior = escaneosActivos.get(tabIdPanel);
  if (anterior) {
    clearTimeout(anterior.timeoutId);
    if (anterior.tabIdActual != null) chrome.tabs.remove(anterior.tabIdActual, () => void chrome.runtime.lastError);
  }

  const terminos = terminosCrudos
    .filter((t) => typeof t === "string" && t.trim())
    .slice(0, TOPE_TERMINOS_ESCANEO);
  if (!terminos.length) return;

  // Issue #227 — selector de país ML (ver DOMINIOS_ML_PAIS arriba).
  const paisValido = typeof pais === "string" && DOMINIOS_ML_PAIS[pais] ? pais : "CO";
  escaneosActivos.set(tabIdPanel, { terminos, pais: paisValido, indice: 0, resultados: [], tabIdActual: null, timeoutId: null });
  abrirSiguienteVariante(tabIdPanel);
}

function abrirSiguienteVariante(tabIdPanel) {
  const estado = escaneosActivos.get(tabIdPanel);
  if (!estado) return;

  if (estado.indice >= estado.terminos.length) {
    finalizarEscaneo(tabIdPanel);
    return;
  }

  const termino = estado.terminos[estado.indice];
  // "activa" (ver issue #221, punto 3) — chrome.tabs.create con
  // active:true, nunca una pestaña de fondo oculta.
  chrome.tabs.create({ url: urlListadoMl(termino, estado.pais), active: true }, (tab) => {
    if (chrome.runtime.lastError || !tab?.id) {
      // No se pudo abrir esta variante (ej. Chrome bloqueó la
      // creación) — se sigue con la próxima, nunca se cuelga el
      // escaneo completo por una sola variante.
      estado.indice++;
      abrirSiguienteVariante(tabIdPanel);
      return;
    }
    estado.tabIdActual = tab.id;
    estado.timeoutId = setTimeout(() => cerrarVarianteYSeguir(tabIdPanel, tab.id, null), TIMEOUT_POR_VARIANTE_MS);
  });
}

function cerrarVarianteYSeguir(tabIdPanel, tabIdVariante, resultado) {
  const estado = escaneosActivos.get(tabIdPanel);
  // Si ya se cerró/avanzó (ej. la respuesta real y el timeout llegaron
  // casi juntos), no se vuelve a procesar dos veces la misma variante.
  if (!estado || estado.tabIdActual !== tabIdVariante) return;

  clearTimeout(estado.timeoutId);
  if (resultado) estado.resultados.push(resultado);
  estado.indice++;
  estado.tabIdActual = null;
  // Issue #221, punto 7 — default: nunca sigue abierta ninguna
  // pestaña de la variante después de leerla. Nunca abre la
  // publicación individual de ningún candidato encontrado acá.
  chrome.tabs.remove(tabIdVariante, () => void chrome.runtime.lastError);
  abrirSiguienteVariante(tabIdPanel);
}

function finalizarEscaneo(tabIdPanel) {
  const estado = escaneosActivos.get(tabIdPanel);
  escaneosActivos.delete(tabIdPanel);
  if (!estado) return;

  const productos = estado.resultados.flatMap((r) => (Array.isArray(r.productos) ? r.productos : []));
  const nombrePais = (DOMINIOS_ML_PAIS[estado.pais] || DOMINIOS_ML_PAIS.CO).nombre;
  // Issue #221 — mismo tipo "zilonix:listado" que ya entiende el
  // panel (issue #213, "Importar listado") — con `origen:
  // "escaneo-analizar"` para que PanelDemanda.tsx lo fusione directo,
  // sin pedir otra vez "Importar/Fusionar/Reemplazar" (ese paso extra
  // tiene sentido para un listado manual que apareció de la nada;
  // acá la persona YA autorizó todo con el clic de Analizar).
  chrome.tabs.sendMessage(
    tabIdPanel,
    { tipo: "zilonix:listado", payload: { plataforma: nombrePais, url: "", productos, origen: "escaneo-analizar" } },
    () => void chrome.runtime.lastError
  );
  // Deja a la persona de vuelta en el panel, no en la última pestaña
  // de listado que se cerró.
  chrome.tabs.update(tabIdPanel, { active: true }, () => void chrome.runtime.lastError);
}

// Issue #225 — "Top 8 reseñas": mismo patrón confirmado en producción
// en zilonix-os-web (chrome-extension-busqueda/background.js,
// leerResenasTop/leerResenaDeUnaPdp) — UNA SOLA pestaña de fondo
// reutilizada (chrome.tabs.update con una url nueva cada vez, nunca
// chrome.tabs.create por cada publicación: son hasta 8 navegaciones,
// no 8 pestañas), con una pausa chica entre cada una. El timeout de
// AFUERA (TIEMPO_MAX_RESENA_MS) siempre tiene que ganarle con margen
// al que content.js espera adentro (ver lector.leerResenas +
// reescanearConRetardo en content.js) — nunca ir pegados, mismo
// comentario que ya dejó Cowork en el código real de OS.
//
// Issue #227 — 15s fijos y documentados (antes 14000, pedido explícito
// de Sharel tras el smoke de CALZADO: "ajustar lo que hoy hace lento/
// inestable a 15s fijos") — mismo número que usa esperarTarjetas() en
// el scraper de listado real de ML (zilonix-os-web,
// chrome-extension-busqueda/scraper-listado.js), confirmado en vivo
// como el tiempo real que necesita Mercado Libre para pintar
// resultados cuando tarda (antes 8s, se quedaba corto).
const TIEMPO_MAX_RESENA_MS = 15000;
const PAUSA_ENTRE_PDPS_MS = 500;
const TOPE_ITEMS_RESENAS = 8; // "Top 8" del pedido — nunca más

// Una lectura de reseñas activa por pestaña del PANEL que la pidió —
// mismo criterio que escaneosActivos arriba.
const resenasActivas = new Map(); // tabIdPanel -> { tabId, items, indice, resultado, timeoutId }

function iniciarLecturaResenas(tabIdPanel, itemsCrudos) {
  const anterior = resenasActivas.get(tabIdPanel);
  if (anterior) {
    clearTimeout(anterior.timeoutId);
    if (anterior.tabId != null) chrome.tabs.remove(anterior.tabId, () => void chrome.runtime.lastError);
    resenasActivas.delete(tabIdPanel);
  }

  const items = (itemsCrudos || [])
    .filter((it) => it && typeof it.itemId === "string" && typeof it.link === "string")
    .slice(0, TOPE_ITEMS_RESENAS);
  if (!items.length) return;

  // Pestaña de FONDO (active:false) a propósito — a diferencia del
  // escaneo de listados (issue #221, que sí pide "activa"), el pedido
  // de "Top 8 reseñas" no lo exige y OS tampoco lo hace así: 8
  // navegaciones seguidas en una pestaña visible parpadearían sin
  // ningún beneficio real para la persona.
  chrome.tabs.create({ url: "about:blank", active: false }, (tab) => {
    if (chrome.runtime.lastError || !tab?.id) return;
    resenasActivas.set(tabIdPanel, { tabId: tab.id, items, indice: 0, resultado: {}, timeoutId: null });
    leerSiguienteResena(tabIdPanel);
  });
}

function leerSiguienteResena(tabIdPanel) {
  const estado = resenasActivas.get(tabIdPanel);
  if (!estado) return;

  if (estado.indice >= estado.items.length) {
    finalizarLecturaResenas(tabIdPanel);
    return;
  }

  const item = estado.items[estado.indice];
  chrome.tabs.update(estado.tabId, { url: conMarcadorResena(item.link) }, () => {
    if (chrome.runtime.lastError) {
      avanzarLecturaResena(tabIdPanel, null);
      return;
    }
    estado.timeoutId = setTimeout(() => avanzarLecturaResena(tabIdPanel, null), TIEMPO_MAX_RESENA_MS);
  });
}

function avanzarLecturaResena(tabIdPanel, resena) {
  const estado = resenasActivas.get(tabIdPanel);
  if (!estado) return;
  clearTimeout(estado.timeoutId);
  const item = estado.items[estado.indice];
  // resena == null es un resultado válido (timeout, o la PDP no trajo
  // reviews_capability_v3) — nunca se inventa una reseña en su lugar,
  // simplemente ese itemId no entra al resultado final.
  if (resena && item) estado.resultado[item.itemId] = resena;
  estado.indice++;
  setTimeout(() => leerSiguienteResena(tabIdPanel), PAUSA_ENTRE_PDPS_MS);
}

function finalizarLecturaResenas(tabIdPanel) {
  const estado = resenasActivas.get(tabIdPanel);
  resenasActivas.delete(tabIdPanel);
  if (!estado) return;

  chrome.tabs.remove(estado.tabId, () => void chrome.runtime.lastError);
  chrome.tabs.sendMessage(
    tabIdPanel,
    { tipo: "zilonix:resenas-resultado", payload: { resenasPorItemId: estado.resultado } },
    () => void chrome.runtime.lastError
  );
}

// Issue #225 (parte B) — "parity Zilonix OS" para las 5 plataformas
// no-ML: mismas URLs de búsqueda confirmadas en producción en
// zilonix-os-web (chrome-extension-busqueda/background.js), pero con
// UN orquestador genérico (nunca 5 copias casi idénticas, que es lo
// que tiene ese código real — "copiá el espíritu, no los bugs/olores")
// y reutilizando UNA sola pestaña por plataforma (chrome.tabs.update,
// nunca una pestaña nueva por término — mejora real sobre OS, que
// creaba una pestaña por término y la cerraba).
//
// 23000 era el valor REAL que Cowork afinó para estas 5 plataformas en
// zilonix-os-web — nunca inventado. El bug real de OS que esto evita:
// su panel tenía un timeout fijo de 90s sin importar cuántos términos
// hubiera — con 5 términos × 23s = 115s, el panel se rendía ANTES de
// que la extensión pudiera terminar en serio. Acá el timeout del panel
// se calcula dinámico (ver PanelDemanda.tsx, calcularTimeoutEscaneoMs:
// n × 25000 + 10000), nunca un número fijo que pueda quedar corto.
//
// Issue #227 — bajado a 15000 (pedido explícito de Sharel: "15s por
// búsqueda de variante", fijos y documentados, para las 6 plataformas
// por igual) — mismo valor que ya usa TIMEOUT_POR_VARIANTE_MS para
// Mercado Libre, y el mismo que confirmó Cowork como necesario en
// zilonix-os-web (chrome-extension-busqueda/scraper-listado.js,
// esperarTarjetas) para que ML termine de pintar resultados reales.
const TIEMPO_MAX_POR_TERMINO_MS = 15000;
// Alibaba puede interceptar con un CAPTCHA (confirmado en vivo por
// Cowork) — nunca se evade ni se resuelve solo; se detecta, se avisa,
// y se le da a la persona mucho más tiempo (este timeout, no el de
// arriba) para resolverlo A MANO en la misma pestaña, que queda
// visible para eso (ver PLATAFORMAS.alibaba.previewPorDefecto).
const TIEMPO_MAX_CAPTCHA_MS = 120000;

function slugAliExpress(termino) {
  // Mismo slug real confirmado en zilonix-os-web — AliExpress usa
  // "/w/wholesale-<palabras-con-guiones>.html", nunca query string.
  return termino
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Issue #229 — hotfix de smoke real: "clic Amazon/Temu/AliExpress/
// Shein/Alibaba agrega bloque real al tablero — hoy no trae nada".
// Causa real confirmada leyendo content.js: `enviarListadoAZilonix`
// solo manda el resultado SOLA (sin esperar un clic, issue #221) si
// `esPaginaDeEscaneoAutomatico()` encuentra `_zilonix_escaneo=1` en la
// URL — marcador que `urlListadoMl` (arriba) sí le pone a Mercado
// Libre, pero que las 5 URLs de abajo NUNCA tuvieron. Sin ese
// marcador, cada término simplemente agota TIEMPO_MAX_POR_TERMINO_MS
// (15s) sin mandar nada — por eso el tablero quedaba siempre vacío
// para estas 5 plataformas, no por ningún bloqueo del sitio ni
// selector roto. `conMarcadorEscaneo` agrega el mismo marcador propio
// (invisible para cada sitio, un query param más) usando `URL` real
// en vez de concatenar `?`/`&` a mano, para no romper ninguna de las
// 2 formas de URL de abajo (con query string ya armada, o sin
// ninguna).
function conMarcadorEscaneo(urlCruda) {
  try {
    const url = new URL(urlCruda);
    url.searchParams.set("_zilonix_escaneo", "1");
    return url.href;
  } catch {
    return urlCruda; // nunca debería pasar — las 5 URLs de abajo siempre son absolutas y válidas
  }
}

// Issue #251 (revisión de Pablo, punto 4) — mismo criterio que
// conMarcadorEscaneo (arriba): esta pestaña de "Top 8 reseñas" la abrió
// la propia extensión, nunca la persona con un clic sobre ESTA página
// en particular — content.js la usa para no mandar inventario/vendidos
// de Seguimiento desde acá (ver esPaginaDeLecturaResenas, en
// content.js). No afecta "Completar vendidos"/reseñas en sí (eso sigue
// mandándose igual, el marcador solo gatea Seguimiento).
function conMarcadorResena(urlCruda) {
  try {
    const url = new URL(urlCruda);
    url.searchParams.set("_zilonix_resena", "1");
    return url.href;
  } catch {
    return urlCruda;
  }
}

// Adaptadores por plataforma — SOLO lo que de verdad cambia entre una
// y otra (la URL de búsqueda real, confirmada en producción) y si por
// default conviene que la persona VEA la pestaña (solo Alibaba, por
// el captcha). El resto del mecanismo (una pestaña reutilizada,
// mismo timeout, mismo relevo con content.js) es idéntico para las 5.
const PLATAFORMAS = {
  amazon: {
    url: (t) => conMarcadorEscaneo(`https://www.amazon.com/s?k=${encodeURIComponent(t.trim())}&language=es_US`),
  },
  temu: {
    url: (t) => conMarcadorEscaneo(`https://www.temu.com/search_result.html?search_key=${encodeURIComponent(t.trim())}`),
  },
  aliexpress: {
    url: (t) => conMarcadorEscaneo(`https://www.aliexpress.com/w/wholesale-${encodeURIComponent(slugAliExpress(t.trim()))}.html`),
  },
  shein: {
    url: (t) => conMarcadorEscaneo(`https://www.shein.com.co/pdsearch/${encodeURIComponent(t.trim())}/`),
  },
  alibaba: {
    url: (t) => conMarcadorEscaneo(`https://www.alibaba.com/trade/search?SearchText=${encodeURIComponent(t.trim())}`),
    previewPorDefecto: true,
  },
  // Issue #884 — Falabella Colombia, solo lectura del listado (sin captcha conocido).
  falabella: {
    url: (t) => conMarcadorEscaneo(`https://www.falabella.com.co/falabella-co/search?Ntt=${encodeURIComponent(t.trim())}`),
  },
};

const TOPE_TERMINOS_PLATAFORMA = 5; // término + hasta 4 variantes de IA (ver lib/ml/variantesIA.ts)

// Un escaneo activo por pestaña del PANEL que lo pidió — mismo
// criterio que escaneosActivos/resenasActivas arriba.
const escaneosPlataforma = new Map(); // tabIdPanel -> { plataforma, tabId, terminos, indice, vistos, timeoutId }

function iniciarEscaneoPlataforma(tabIdPanel, plataforma, terminosCrudos, previewPedido) {
  const config = PLATAFORMAS[plataforma];
  if (!config) return;

  const anterior = escaneosPlataforma.get(tabIdPanel);
  if (anterior) {
    clearTimeout(anterior.timeoutId);
    if (anterior.tabId != null) chrome.tabs.remove(anterior.tabId, () => void chrome.runtime.lastError);
  }

  const terminos = (terminosCrudos || []).filter((t) => typeof t === "string" && t.trim()).slice(0, TOPE_TERMINOS_PLATAFORMA);
  if (!terminos.length) return;

  // "Preview opcional (default on solo Alibaba)" — issue #225: la
  // pestaña queda VISIBLE para que la persona pueda ver/resolver un
  // captcha de inmediato, en vez de que todo pase a ciegas en una
  // pestaña de fondo.
  const activa = typeof previewPedido === "boolean" ? previewPedido : Boolean(config.previewPorDefecto);

  chrome.tabs.create({ url: "about:blank", active: activa }, (tab) => {
    if (chrome.runtime.lastError || !tab?.id) return;
    escaneosPlataforma.set(tabIdPanel, { plataforma, tabId: tab.id, terminos, indice: 0, vistos: new Map(), timeoutId: null });
    abrirSiguienteTerminoPlataforma(tabIdPanel);
  });
}

function abrirSiguienteTerminoPlataforma(tabIdPanel) {
  const estado = escaneosPlataforma.get(tabIdPanel);
  if (!estado) return;

  if (estado.indice >= estado.terminos.length) {
    finalizarEscaneoPlataforma(tabIdPanel);
    return;
  }

  const config = PLATAFORMAS[estado.plataforma];
  const termino = estado.terminos[estado.indice];
  chrome.tabs.update(estado.tabId, { url: config.url(termino) }, () => {
    if (chrome.runtime.lastError) {
      estado.indice++;
      abrirSiguienteTerminoPlataforma(tabIdPanel);
      return;
    }
    estado.timeoutId = setTimeout(() => avanzarEscaneoPlataforma(tabIdPanel, [], false), TIEMPO_MAX_POR_TERMINO_MS);
  });
}

function avanzarEscaneoPlataforma(tabIdPanel, productos, captcha) {
  const estado = escaneosPlataforma.get(tabIdPanel);
  if (!estado) return;
  clearTimeout(estado.timeoutId);

  if (captcha) {
    // Issue #225 — NUNCA se evade ni se resuelve solo: se avisa al
    // panel y se le da a la persona mucho más tiempo (TIEMPO_MAX_CAPTCHA_MS)
    // para resolverlo a mano en la misma pestaña (que ya está visible,
    // ver previewPorDefecto). content.js sigue reintentando leer esa
    // MISMA página sola (reescanearConRetardo) — en cuanto el captcha
    // se resuelva y aparezcan resultados reales, llega un mensaje
    // nuevo sin captcha y esto avanza normal, nunca hace falta que la
    // persona "reintente" nada a mano en el panel.
    chrome.tabs.sendMessage(tabIdPanel, { tipo: "zilonix:escaneo-plataforma-captcha", payload: { plataforma: estado.plataforma } }, () => void chrome.runtime.lastError);
    estado.timeoutId = setTimeout(() => avanzarEscaneoPlataforma(tabIdPanel, [], false), TIEMPO_MAX_CAPTCHA_MS);
    return;
  }

  // Dedup por link (content.js ya manda la forma genérica
  // {titulo, precio, vendidos, link} para los 6 sitios, sin un id
  // propio de cada plataforma) — mismo campo que usa el panel
  // (fusionarProductosImportados), así que un duplicado entre dos
  // variantes nunca infla el total, ni acá ni al fusionar después.
  for (const p of productos) {
    const clave = (p && p.link) || (p && p.titulo);
    if (clave && !estado.vistos.has(clave)) estado.vistos.set(clave, p);
  }
  estado.indice++;
  abrirSiguienteTerminoPlataforma(tabIdPanel);
}

function finalizarEscaneoPlataforma(tabIdPanel) {
  const estado = escaneosPlataforma.get(tabIdPanel);
  escaneosPlataforma.delete(tabIdPanel);
  if (!estado) return;

  chrome.tabs.remove(estado.tabId, () => void chrome.runtime.lastError);
  chrome.tabs.sendMessage(
    tabIdPanel,
    { tipo: "zilonix:escaneo-plataforma-resultado", payload: { plataforma: estado.plataforma, productos: [...estado.vistos.values()] } },
    () => void chrome.runtime.lastError
  );
  chrome.tabs.update(tabIdPanel, { active: true }, () => void chrome.runtime.lastError);
}

// Optimización, Fase 4 (fuera del catálogo) — "Buscar 10 competidores
// con la extensión" (/panel/optimizacion). Mercado Libre no enlaza por
// API las publicaciones del mismo producto fuera del catálogo, así que
// la extensión hace lo mismo que una persona: busca el producto en el
// listado real, toma los 10 primeros resultados (sin la publicación
// propia) y abre la ficha de cada uno para leer lo mismo que muestra el
// panel flotante al analizar un producto (lector.leerProducto + la
// galería + el análisis aprox.). Junta "Analizar" (el listado, con el
// marcador _zilonix_escaneo=1) y "Traer datos de ese link" (la ficha,
// leída por pedido de background por el id de la pestaña).
//
// UNA sola pestaña para todo (listado y después cada ficha, con
// chrome.tabs.update), activa como la de "Analizar": el listado de
// Mercado Libre no se pinta bien en una pestaña de fondo (#221). Se
// cierra siempre al terminar (con datos, captcha, timeout o si la
// persona la cierra) y se devuelve el foco a Optimización. Sigue
// colgando de un clic real: el botón de la página.
const TOPE_COMPETIDORES_EXTENSION = 10;
const TIEMPO_MAX_LISTADO_COMPETIDORES_MS = 20_000;
const TIEMPO_MAX_FICHA_COMPETIDOR_MS = 15_000;
const PAUSA_ENTRE_FICHAS_COMPETIDOR_MS = 500;
const COOLDOWN_COMPETIDORES_MS = 10_000;
const LARGO_MAXIMO_TERMINO_COMPETIDORES = 120;
const PATRON_ITEM_ID_ML = /^[A-Z]{3}\d{6,15}$/;

// Mismo criterio que esRemitentePublicar: el remitente real (tab.url lo
// pone Chrome) tiene que ser /panel/optimizacion de Seller.
function esRemitenteOptimizacion(remitente) {
  const urlRemitente = remitente && remitente.tab && typeof remitente.tab.url === "string" ? remitente.tab.url : "";
  return ORIGENES_SELLER_PERMITIDOS_PUBLICAR.some((origen) => urlRemitente.startsWith(`${origen}/panel/optimizacion`));
}

// Palabras que no distinguen un producto de otro (artículos, conectores
// y relleno de títulos de Mercado Libre).
const PALABRAS_SIN_PESO_COMPETIDORES = new Set([
  "para", "con", "sin", "del", "los", "las", "una", "uno", "unos", "unas", "por", "que", "como", "mas", "muy", "the", "and", "set", "kit", "pack", "nuevo", "nueva", "original", "envio", "gratis", "full", "oferta",
]);

// Puro — palabras que sí distinguen un título (sin tildes, minúsculas,
// números y medidas como "18w" o "40cm" incluidos).
function palabrasClaveDeTitulo(titulo) {
  if (typeof titulo !== "string") return [];
  const limpio = titulo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 2 && !PALABRAS_SIN_PESO_COMPETIDORES.has(p));
  return Array.from(new Set(limpio));
}

// Puro — 0 a 1: qué parte de las palabras clave del título propio
// aparece también en el candidato. null si no hay título propio contra
// el que comparar.
function parecidoDeTitulos(tituloPropio, tituloOtro) {
  const propias = palabrasClaveDeTitulo(tituloPropio);
  if (propias.length === 0) return null;
  const otras = new Set(palabrasClaveDeTitulo(tituloOtro));
  let comunes = 0;
  for (const p of propias) if (otras.has(p)) comunes++;
  return comunes / propias.length;
}

// Puro — del listado escaneado a los candidatos: solo links reales de
// Mercado Libre (mismo allowlist anclado de "Traer datos de ese link"),
// sin la publicación propia, sin repetidos, como máximo 10. Con el
// título propio, del listado (≈48 resultados) se eligen los 10 MÁS
// PARECIDOS (no los 10 primeros): una búsqueda de "luces led" trae
// diseños distintos y los que comparten más palabras con la publicación
// propia suelen ser el mismo producto. Empates: el orden de Mercado Libre.
function elegirCandidatosCompetidores(productos, excluirItemId, tituloPropio) {
  const vistos = new Set();
  const candidatos = [];
  for (const p of Array.isArray(productos) ? productos : []) {
    if (!p || typeof p.link !== "string" || !esUrlFinalDeMercadoLibre(p.link)) continue;
    const itemId = typeof p.itemId === "string" && PATRON_ITEM_ID_ML.test(p.itemId) ? p.itemId : null;
    if (itemId && itemId === excluirItemId) continue;
    const clave = itemId || p.link;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    candidatos.push({ link: p.link, itemId, desdeListado: p, parecido: parecidoDeTitulos(tituloPropio, p.titulo) });
  }
  if (typeof tituloPropio === "string" && tituloPropio.trim()) {
    candidatos.sort((x, y) => (y.parecido ?? 0) - (x.parecido ?? 0)); // Array.sort es estable
  }
  return candidatos.slice(0, TOPE_COMPETIDORES_EXTENSION);
}

// "Agregar por link" y "Actualizar": links que ya conoce la persona (o
// que ya están guardados) — mismo allowlist de dominio, sin repetidos,
// como máximo TOPE_LINKS_COMPETIDORES.
const TOPE_LINKS_COMPETIDORES = 30;
function elegirCandidatosPorLinks(links, excluirItemId) {
  const vistos = new Set();
  const candidatos = [];
  for (const crudo of Array.isArray(links) ? links : []) {
    const link = typeof crudo === "string" ? crudo : crudo && typeof crudo.link === "string" ? crudo.link : "";
    if (!link || !esLinkImportarValido(link)) continue;
    const m = link.match(/(MCO|ML[ABMCU]|MPE)-?(\d{6,15})/i);
    const itemIdCrudo = crudo && typeof crudo === "object" && typeof crudo.itemId === "string" ? crudo.itemId : m ? (m[1] + m[2]).toUpperCase() : null;
    const itemId = itemIdCrudo && PATRON_ITEM_ID_ML.test(itemIdCrudo) ? itemIdCrudo : null;
    if (itemId && itemId === excluirItemId) continue;
    const clave = itemId || link;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    candidatos.push({ link, itemId, desdeListado: null, parecido: null });
    if (candidatos.length >= TOPE_LINKS_COMPETIDORES) break;
  }
  return candidatos;
}

function conMarcadorCompetidor(urlCruda) {
  try {
    const url = new URL(urlCruda);
    url.searchParams.set("_zilonix_competidor", "1");
    return url.toString();
  } catch {
    return urlCruda;
  }
}

// Una búsqueda activa por pestaña de Optimización — un pedido nuevo
// desde la misma pestaña reemplaza al anterior. En memoria, mismo
// límite conocido que el resto de escaneos (#221).
// Issue #881 — pestaña de Mercado Libre que quedó en verificación, por
// pestaña de panel, para el botón «Abrir Mercado Libre».
const verificacionPorPanel = new Map(); // tabIdPanel -> { tabId, url }
const competidoresActivos = new Map(); // tabIdPanel -> { tabId, fase, termino, excluirItemId, candidatos, indice, resultados, timeoutId, listener }

function limpiarEsperaCompetidor(estado) {
  clearTimeout(estado.timeoutId);
  estado.timeoutId = null;
  if (estado.listener) {
    chrome.tabs.onUpdated.removeListener(estado.listener);
    estado.listener = null;
  }
}

function terminarCompetidores(tabIdPanel, mensaje, mantenerPestana) {
  const estado = competidoresActivos.get(tabIdPanel);
  if (!estado) return;
  limpiarEsperaCompetidor(estado);
  competidoresActivos.delete(tabIdPanel);
  // Issue #881 — con verificación pendiente la pestaña queda abierta y
  // activa para que la persona la resuelva; nunca se cierra ni se vuelve
  // al panel por su cuenta.
  if (mantenerPestana) return void chrome.tabs.sendMessage(tabIdPanel, mensaje, () => void chrome.runtime.lastError);
  if (estado.tabId != null) chrome.tabs.remove(estado.tabId, () => void chrome.runtime.lastError);
  chrome.tabs.sendMessage(tabIdPanel, mensaje, () => void chrome.runtime.lastError);
  chrome.tabs.update(tabIdPanel, { active: true }, () => void chrome.runtime.lastError);
}

function errorCompetidores(estado, razon) {
  return { tipo: "zilonix:competidores-error", payload: { razon, excluirItemId: estado.excluirItemId, termino: estado.termino } };
}

function finalizarCompetidores(tabIdPanel) {
  const estado = competidoresActivos.get(tabIdPanel);
  if (!estado) return;
  terminarCompetidores(tabIdPanel, {
    tipo: "zilonix:competidores-resultado",
    payload: {
      excluirItemId: estado.excluirItemId,
      termino: estado.termino,
      modo: estado.modo,
      candidatos: estado.candidatos.length,
      competidores: estado.resultados,
    },
  });
}

function iniciarCompetidores(tabIdPanel, termino, pais, excluirItemId, opciones) {
  const anterior = competidoresActivos.get(tabIdPanel);
  if (anterior) {
    limpiarEsperaCompetidor(anterior);
    competidoresActivos.delete(tabIdPanel);
    if (anterior.tabId != null) chrome.tabs.remove(anterior.tabId, () => void chrome.runtime.lastError);
  }
  const paisValido = typeof pais === "string" && DOMINIOS_ML_PAIS[pais] ? pais : "CO";
  const tituloPropio = opciones && typeof opciones.tituloPropio === "string" ? opciones.tituloPropio.slice(0, 300) : "";
  const porLinks = opciones && Array.isArray(opciones.links) ? elegirCandidatosPorLinks(opciones.links, excluirItemId) : null;
  if (porLinks && porLinks.length === 0) {
    chrome.tabs.sendMessage(tabIdPanel, { tipo: "zilonix:competidores-error", payload: { razon: "sin_resultados", excluirItemId, termino } }, () => void chrome.runtime.lastError);
    return;
  }
  const estado = {
    tabId: null,
    fase: porLinks ? "ficha" : "listado",
    modo: porLinks ? "links" : "busqueda",
    termino,
    tituloPropio,
    excluirItemId,
    candidatos: porLinks || [],
    indice: 0,
    resultados: [],
    timeoutId: null,
    listener: null,
  };
  competidoresActivos.set(tabIdPanel, estado);
  chrome.tabs.create({ url: porLinks ? "about:blank" : urlListadoMl(termino, paisValido), active: true }, (tab) => {
    if (competidoresActivos.get(tabIdPanel) !== estado) {
      if (tab && tab.id != null) chrome.tabs.remove(tab.id, () => void chrome.runtime.lastError);
      return;
    }
    if (chrome.runtime.lastError || !tab || tab.id == null) {
      terminarCompetidores(tabIdPanel, errorCompetidores(estado, "no_se_pudo_abrir"));
      return;
    }
    estado.tabId = tab.id;
    if (porLinks) {
      leerSiguienteCompetidor(tabIdPanel);
      return;
    }
    // Issue #881 — agotar el tiempo NO es "sin resultados": no se sabe
    // qué pasó, solo que la extensión no alcanzó a leer el listado.
    estado.timeoutId = setTimeout(() => terminarCompetidores(tabIdPanel, errorCompetidores(estado, "tiempo_agotado")), TIEMPO_MAX_LISTADO_COMPETIDORES_MS);
  });
}

// El listado llegó (content.js lo manda solo por el marcador
// _zilonix_escaneo=1, igual que en "Analizar").
function recibirListadoCompetidores(tabIdPanel, payload) {
  const estado = competidoresActivos.get(tabIdPanel);
  if (!estado || estado.fase !== "listado") return;
  limpiarEsperaCompetidor(estado);
  if (payload && payload.captcha) {
    terminarCompetidores(tabIdPanel, errorCompetidores(estado, "captcha"));
    return;
  }
  estado.candidatos = elegirCandidatosCompetidores(payload && payload.productos, estado.excluirItemId, estado.tituloPropio);
  if (estado.candidatos.length === 0) {
    terminarCompetidores(tabIdPanel, errorCompetidores(estado, "sin_resultados"));
    return;
  }
  estado.fase = "ficha";
  leerSiguienteCompetidor(tabIdPanel);
}

function leerSiguienteCompetidor(tabIdPanel) {
  const estado = competidoresActivos.get(tabIdPanel);
  if (!estado) return;
  if (estado.indice >= estado.candidatos.length) {
    finalizarCompetidores(tabIdPanel);
    return;
  }
  const candidato = estado.candidatos[estado.indice];
  // Se le pide leer en cada carga completa que termine en Mercado Libre
  // (un link de listado puede pasar por un redirect). Si la página
  // todavía no es una ficha, content.js contesta vacío y se espera la
  // siguiente carga o el tope de 15 s.
  function alActualizar(idActualizado, cambioInfo, tabActualizada) {
    if (idActualizado !== estado.tabId || cambioInfo.status !== "complete") return;
    if (!urlPermiteLeerFicha(tabActualizada && tabActualizada.url)) return;
    chrome.tabs.sendMessage(estado.tabId, { tipo: "zilonix:leer-competidor" }, () => void chrome.runtime.lastError);
  }
  estado.listener = alActualizar;
  chrome.tabs.onUpdated.addListener(alActualizar);
  estado.timeoutId = setTimeout(() => avanzarCompetidor(tabIdPanel, null), TIEMPO_MAX_FICHA_COMPETIDOR_MS);
  chrome.tabs.update(estado.tabId, { url: conMarcadorCompetidor(candidato.link) }, () => void chrome.runtime.lastError);
}

// datos = lo leído de la ficha, o null (timeout / no se pudo leer):
// igual se devuelve lo que el listado ya mostraba de ese candidato,
// nunca se esconde en silencio.
function avanzarCompetidor(tabIdPanel, datos) {
  const estado = competidoresActivos.get(tabIdPanel);
  if (!estado || estado.fase !== "ficha") return;
  limpiarEsperaCompetidor(estado);
  const candidato = estado.candidatos[estado.indice];
  const l = candidato.desdeListado || {};
  estado.resultados.push(
    datos
      ? { ...datos, link: candidato.link, itemId: datos.itemId || candidato.itemId, foto: datos.foto || l.foto || null, leidoDeFicha: true, parecido: candidato.parecido ?? null }
      : {
          titulo: typeof l.titulo === "string" ? l.titulo : null,
          precio: typeof l.precio === "number" ? l.precio : null,
          vendidos: typeof l.vendidos === "number" ? l.vendidos : null,
          calificacion: typeof l.calificacion === "number" ? l.calificacion : null,
          esFull: typeof l.esFull === "boolean" ? l.esFull : null,
          envioGratis: typeof l.esEnvioGratis === "boolean" ? l.esEnvioGratis : null,
          vendedor: typeof l.vendedor === "string" ? l.vendedor : null,
          foto: typeof l.foto === "string" ? l.foto : null,
          itemId: candidato.itemId,
          link: candidato.link,
          leidoDeFicha: false,
          parecido: candidato.parecido ?? null,
        }
  );
  estado.indice++;
  setTimeout(() => leerSiguienteCompetidor(tabIdPanel), PAUSA_ENTRE_FICHAS_COMPETIDOR_MS);
}

function competidoresDePestanaLectura(tabId) {
  for (const [tabIdPanel, estado] of competidoresActivos) {
    if (estado.tabId === tabId) return tabIdPanel;
  }
  return null;
}

chrome.runtime.onMessage.addListener((mensaje, remitente, sendResponse) => {
  // Corrección de Pablo (revisión del PR #260, punto 2) — "el worker
  // despertó", sin importar qué mensaje sea: barre el registro de
  // "Actualizar todo" por si había alguna pestaña vencida esperando a
  // que algo despertara al Service Worker para poder cerrarla.
  cerrarPestanasActualizarTodoVencidas();
  if (!mensaje) return;

  if (mensaje.tipo === "zilonix:analizar-nicho") {
    analizarNicho(mensaje.payload, sendResponse);
    return true; // respuesta asíncrona
  }

  if (mensaje.tipo === "zilonix:iniciar-escaneo") {
    if (!remitente.tab?.id) return;
    const terminos = Array.isArray(mensaje.payload?.terminos) ? mensaje.payload.terminos : [];
    iniciarEscaneo(remitente.tab.id, terminos, mensaje.payload?.pais);
    return;
  }

  if (mensaje.tipo === "zilonix:escaneo-resultado") {
    // Viene de una pestaña de listado que ESTE Service Worker abrió —
    // se busca a qué escaneo (de qué pestaña del panel) pertenece por
    // tabIdActual, nunca por remitente.tab.id solo (content.js ni
    // sabe qué pestaña de panel lo originó). Mismo mensaje genérico
    // para Mercado Libre (escaneosActivos, #221) y para las 5
    // plataformas no-ML (escaneosPlataforma, #225) — content.js es el
    // mismo content script para los 6 sitios, nunca duplicado.
    for (const [tabIdPanel, estado] of escaneosActivos) {
      if (estado.tabIdActual === remitente.tab?.id) {
        cerrarVarianteYSeguir(tabIdPanel, remitente.tab.id, mensaje.payload);
        return;
      }
    }
    for (const [tabIdPanel, estado] of escaneosPlataforma) {
      if (estado.tabId === remitente.tab?.id) {
        avanzarEscaneoPlataforma(tabIdPanel, mensaje.payload?.productos || [], Boolean(mensaje.payload?.captcha));
        return;
      }
    }
    const tabIdPanelCompetidores = competidoresDePestanaLectura(remitente.tab?.id);
    if (tabIdPanelCompetidores != null) {
      recibirListadoCompetidores(tabIdPanelCompetidores, mensaje.payload);
      return;
    }
    return; // ninguna variante activa esperaba esto (ej. llegó tarde, después del timeout) — nunca rompe nada
  }

  // Issue #881 — content.js (en una pestaña de Mercado Libre) avisa que
  // terminó en /gz/account-verification o en un login. Solo cuenta si la
  // pestaña es una que ESTE Service Worker abrió para un escaneo. Nunca se
  // reintenta en silencio ni se intenta resolver: la pestaña queda abierta
  // y activa para que la persona verifique y vuelva a buscar.
  if (mensaje.tipo === "zilonix:verificacion-ml") {
    const tabIdRemitente = remitente.tab?.id;
    if (tabIdRemitente == null) return;
    for (const [tabIdPanel, estado] of escaneosActivos) {
      if (estado.tabIdActual === tabIdRemitente) {
        clearTimeout(estado.timeoutId);
        escaneosActivos.delete(tabIdPanel);
        verificacionPorPanel.set(tabIdPanel, { tabId: tabIdRemitente, url: urlListadoMl(estado.terminos[estado.indice] || "", estado.pais) });
        chrome.tabs.sendMessage(tabIdPanel, { tipo: "zilonix:escaneo-verificacion", payload: {} }, () => void chrome.runtime.lastError);
        chrome.tabs.update(tabIdRemitente, { active: true }, () => void chrome.runtime.lastError);
        return;
      }
    }
    const tabIdPanelCompetidores = competidoresDePestanaLectura(tabIdRemitente);
    if (tabIdPanelCompetidores != null) {
      const estadoComp = competidoresActivos.get(tabIdPanelCompetidores);
      verificacionPorPanel.set(tabIdPanelCompetidores, { tabId: tabIdRemitente, url: urlListadoMl(estadoComp.termino || "", "CO") });
      terminarCompetidores(tabIdPanelCompetidores, errorCompetidores(estadoComp, "verificacion"), true);
      chrome.tabs.update(tabIdRemitente, { active: true }, () => void chrome.runtime.lastError);
    }
    return;
  }

  // Issue #881 — botón «Abrir Mercado Libre»: enfoca la pestaña que ya
  // abrió la extensión o, si la cerraron, abre la búsqueda. Solo desde el
  // panel de Seller que pidió el escaneo.
  if (mensaje.tipo === "zilonix:enfocar-verificacion-ml") {
    const tabIdPanel = remitente.tab?.id;
    const pendiente = tabIdPanel != null ? verificacionPorPanel.get(tabIdPanel) : null;
    if (!pendiente) return;
    chrome.tabs.update(pendiente.tabId, { active: true }, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        chrome.tabs.create({ url: pendiente.url, active: true }, (nueva) => {
          if (!chrome.runtime.lastError && nueva && nueva.id != null) pendiente.tabId = nueva.id;
        });
      }
    });
    return;
  }

  if (mensaje.tipo === "zilonix:iniciar-escaneo-plataforma") {
    if (!remitente.tab?.id) return;
    const payload = mensaje.payload || {};
    iniciarEscaneoPlataforma(remitente.tab.id, payload.plataforma, payload.terminos, payload.preview);
    return;
  }

  // Optimización — "Buscar 10 competidores": solo desde
  // /panel/optimizacion (tab.url real), con cooldown contra el doble
  // clic, término acotado y un itemId propio bien formado.
  if (mensaje.tipo === "zilonix:iniciar-competidores") {
    if (!remitente.tab?.id || !esRemitenteOptimizacion(remitente)) return;
    const tabIdPanel = remitente.tab.id;
    const payload = mensaje.payload || {};
    const termino = typeof payload.termino === "string" ? payload.termino.trim().slice(0, LARGO_MAXIMO_TERMINO_COMPETIDORES) : "";
    const excluirItemId = typeof payload.excluirItemId === "string" && PATRON_ITEM_ID_ML.test(payload.excluirItemId) ? payload.excluirItemId : null;
    const links = Array.isArray(payload.links) ? payload.links.slice(0, TOPE_LINKS_COMPETIDORES * 2) : null;
    if ((!termino && !links) || !excluirItemId) return;
    const tituloPropio = typeof payload.tituloPropio === "string" ? payload.tituloPropio : "";
    chrome.storage.session.get({ ultimoCompetidoresMs: 0 }, (datosCooldown) => {
      const ahoraMs = Date.now();
      const ultimoMs = typeof datosCooldown.ultimoCompetidoresMs === "number" ? datosCooldown.ultimoCompetidoresMs : 0;
      if (ahoraMs - ultimoMs < COOLDOWN_COMPETIDORES_MS) return;
      chrome.storage.session.set({ ultimoCompetidoresMs: ahoraMs });
      iniciarCompetidores(tabIdPanel, termino, payload.pais, excluirItemId, { links, tituloPropio });
    });
    return;
  }

  // content.js (en la pestaña que abrió la búsqueda de competidores)
  // contesta a "zilonix:leer-competidor". Solo cuenta si viene de esa
  // pestaña puntual; vacío = la página todavía no es una ficha, se
  // espera la siguiente carga o el tope.
  if (mensaje.tipo === "zilonix:resultado-leer-competidor") {
    const tabIdPanel = competidoresDePestanaLectura(remitente.tab?.id);
    if (tabIdPanel == null) return;
    const payload = mensaje.payload || {};
    if (payload.captcha) {
      const estado = competidoresActivos.get(tabIdPanel);
      terminarCompetidores(tabIdPanel, errorCompetidores(estado, "verificacion"), true);
      return;
    }
    // Solo mientras se espera ESTA ficha: una segunda respuesta de la
    // misma carga (Mercado Libre puede terminar de cargar dos veces)
    // llegaría en la pausa y se anotaría al candidato siguiente.
    const estadoFicha = competidoresActivos.get(tabIdPanel);
    if (payload.datos && typeof payload.datos === "object" && estadoFicha.fase === "ficha" && estadoFicha.timeoutId !== null) {
      avanzarCompetidor(tabIdPanel, payload.datos);
    }
    return;
  }

  if (mensaje.tipo === "zilonix:iniciar-resenas") {
    if (!remitente.tab?.id) return;
    iniciarLecturaResenas(remitente.tab.id, mensaje.payload?.items);
    return;
  }

  // Issue #44 (revisión de Pablo sobre el PR #290) — "Importar a Publicar abre o
  // enfoca Publicar": bug real que Mateo reportó — hasta la tarea
  // original, el botón solo mandaba el mensaje a una pestaña de
  // /panel/publicar que YA estuviera abierta; sin ninguna, se perdía
  // en silencio ("no pasó nada"). "Seguir en Zilonix" sí abre su
  // propia pestaña con el clic — este manejador hace lo mismo, con el
  // mismo criterio de "nunca navega sin un clic real" (el clic YA
  // pasó, en content.js, antes de este mensaje).
  function manejarAbrirOEnfocarPublicar(mensaje, remitente, sendResponse, opciones) {
    if (!mensaje.payload) return;
    // Evita el doble clic: un segundo mensaje del MISMO tipo dentro de
    // los 3s del primero no abre una segunda pestaña ni vuelve a
    // guardar un pendiente — chrome.storage.session (no una variable
    // en memoria) para que el cooldown sobreviva si el Service Worker
    // se recicla entre un clic y el siguiente, mismo criterio que
    // COOLDOWN_ABRIR_SEGUIMIENTOS_MS.
    chrome.storage.session.get({ [opciones.claveCooldown]: 0 }, (datosCooldown) => {
      const ahoraMs = Date.now();
      const ultimoMs = typeof datosCooldown[opciones.claveCooldown] === "number" ? datosCooldown[opciones.claveCooldown] : 0;
      if (ahoraMs - ultimoMs < COOLDOWN_IMPORTAR_PUBLICAR_MS) return;
      chrome.storage.session.set({ [opciones.claveCooldown]: ahoraMs });

      // a. Guarda el payload CON SU TIPO y marca de tiempo — entregado
      // una sola vez cuando /panel/publicar pida
      // "zilonix:pedir-importacion-pendiente" (abajo), con el mismo
      // tope de 2 minutos ahí. El tipo viaja junto al payload para que
      // marcador-zilonix.js sepa con qué nombre reenviarlo a la página
      // (issue #44, anexo — antes era siempre "importar-publicar" a
      // secas, hardcodeado).
      chrome.storage.session.set({ [CLAVE_IMPORTACION_PENDIENTE]: { tipo: mensaje.tipo, payload: mensaje.payload, creadoMs: ahoraMs } });

      const abrirONuevaPestana = () => {
        resolverUrlPublicar((urlPublicar) => {
          // active:true — igual que "Seguir en Zilonix" (window.open
          // sin "background"), la pestaña nueva se ve de inmediato.
          chrome.tabs.create({ url: `${urlPublicar}${opciones.hashDestino || ""}`, active: true }, () => void chrome.runtime.lastError);
          if (typeof sendResponse === "function") sendResponse({ ok: true, abrioNueva: true });
        });
      };

      // b. Manda el mensaje a las pestañas abiertas, igual que antes —
      // marcador-zilonix.js solo responde ack {ok:true, publicar:true}
      // si ESA pestaña es de verdad /panel/publicar, nunca desde
      // cualquier otra ruta de Seller.
      chrome.tabs.query({}, (pestanas) => {
        if (pestanas.length === 0) {
          abrirONuevaPestana();
          return;
        }
        let pendientes = pestanas.length;
        let tabIdEnfocado = null;
        let windowIdEnfocado = null;
        const terminar = () => {
          pendientes -= 1;
          if (pendientes > 0) return;
          if (tabIdEnfocado != null) {
            // c. Una pestaña de Publicar YA abierta aceptó el mensaje
            // en vivo — nunca hace falta que lo vuelva a pedir, se
            // borra el pendiente y se la pone al frente (pestaña Y
            // ventana, por si estaba en otra ventana de Chrome).
            chrome.storage.session.remove(CLAVE_IMPORTACION_PENDIENTE);
            chrome.tabs.update(tabIdEnfocado, { active: true }, () => void chrome.runtime.lastError);
            if (windowIdEnfocado != null) chrome.windows.update(windowIdEnfocado, { focused: true }, () => void chrome.runtime.lastError);
            if (typeof sendResponse === "function") sendResponse({ ok: true, abrioNueva: false });
            return;
          }
          // d. Ninguna pestaña de Publicar la aceptó — se abre una
          // nueva. El pendiente sigue guardado (paso a) — esa pestaña
          // nueva lo pide apenas su listener esté montado.
          abrirONuevaPestana();
        };
        for (const pestana of pestanas) {
          if (pestana.id == null || pestana.id === remitente.tab?.id) {
            terminar();
            continue;
          }
          chrome.tabs.sendMessage(pestana.id, mensaje, (respuesta) => {
            const error = chrome.runtime.lastError; // pestaña sin marcador-zilonix.js — nunca un error real
            void error;
            if (!error && respuesta && respuesta.ok && respuesta.publicar) {
              tabIdEnfocado = pestana.id;
              windowIdEnfocado = pestana.windowId;
            }
            terminar();
          });
        }
      });
    });
    return true; // respuesta async (sendResponse se llama más tarde, arriba) — mantiene el canal abierto
  }

  if (mensaje.tipo === "zilonix:importar-publicar") {
    return manejarAbrirOEnfocarPublicar(mensaje, remitente, sendResponse, { claveCooldown: "ultimoImportarPublicarMs", hashDestino: "" });
  }

  // Issue #44 — /panel/publicar (marcador-zilonix.js) lo pide apenas su
  // listener de postMessage está montado (señal "publicar-listo") o,
  // como red de seguridad, con un par de reintentos acotados. Se
  // entrega UNA sola vez (se borra al leerlo, haya algo o no) y nunca
  // si ya pasaron los 2 minutos — un pendiente viejo no se entrega
  // como si fuera de ahora.
  //
  // Revisión de Pablo (sobre a6fdcbd, LOW 4) — se confirma que el
  // REMITENTE de verdad sea /panel/publicar (esRemitentePublicar,
  // arriba) ANTES de tocar el storage — nunca solo porque el mensaje
  // diga este tipo. A propósito, el chequeo corta ANTES del
  // `chrome.storage.session.get`: si se dejara leer/borrar igual y
  // solo se ocultara la respuesta, cualquier otro content script de
  // esta misma extensión podría "comerse" en silencio un pendiente
  // real que de verdad era para Publicar, sin que esa pestaña nunca
  // llegue a pedirlo.
  if (mensaje.tipo === "zilonix:pedir-importacion-pendiente") {
    if (!esRemitentePublicar(remitente)) {
      if (typeof sendResponse === "function") sendResponse({ payload: null, tipo: null });
      return;
    }
    chrome.storage.session.get({ [CLAVE_IMPORTACION_PENDIENTE]: null }, (datos) => {
      const pendiente = datos[CLAVE_IMPORTACION_PENDIENTE];
      chrome.storage.session.remove(CLAVE_IMPORTACION_PENDIENTE);
      if (!pendiente || typeof pendiente.creadoMs !== "number") {
        if (typeof sendResponse === "function") sendResponse({ payload: null, tipo: null });
        return;
      }
      const vencido = Date.now() - pendiente.creadoMs > TIEMPO_MAX_IMPORTACION_PENDIENTE_MS;
      if (typeof sendResponse === "function") sendResponse({ payload: vencido ? null : pendiente.payload, tipo: vencido ? null : pendiente.tipo });
    });
    return true; // respuesta async
  }

  // Issue #44 (anexo) — "Importar publicación desde un link": un clic
  // real en "Traer datos de ese link" (SeccionesImportar.tsx) manda
  // esto vía marcador-zilonix.js. Revalida el link (nunca confía en lo
  // que ya validó la página — ver PATRON_DOMINIO_IMPORTAR_LINK_PERMITIDO,
  // arriba), aplica el cooldown de 5s, y recién ahí abre la pestaña de
  // lectura (iniciarImportarLink, arriba).
  //
  // Revisión de Pablo (sobre a6fdcbd, MED 2) — mismo criterio real que
  // "zilonix:abrir-seguimientos" (más abajo): se confirma que el
  // REMITENTE de verdad sea /panel/publicar antes de abrir ninguna
  // pestaña de lectura — nunca solo porque el mensaje diga este tipo.
  if (mensaje.tipo === "zilonix:importar-link") {
    if (!remitente.tab?.id || !esRemitentePublicar(remitente)) return;
    const tabIdSolicitante = remitente.tab.id;
    const link = typeof mensaje.payload?.link === "string" ? mensaje.payload.link : "";
    if (!esLinkImportarValido(link)) {
      chrome.tabs.sendMessage(
        tabIdSolicitante,
        { tipo: "zilonix:importar-link-error", payload: { razon: "dominio_no_permitido" } },
        () => void chrome.runtime.lastError
      );
      return;
    }
    chrome.storage.session.get({ ultimoImportarLinkMs: 0 }, (datosCooldown) => {
      const ahoraMs = Date.now();
      const ultimoMs = typeof datosCooldown.ultimoImportarLinkMs === "number" ? datosCooldown.ultimoImportarLinkMs : 0;
      if (ahoraMs - ultimoMs < COOLDOWN_IMPORTAR_LINK_MS) return; // doble clic -- nunca abre una segunda pestaña de lectura
      chrome.storage.session.set({ ultimoImportarLinkMs: ahoraMs });
      iniciarImportarLink(tabIdSolicitante, link);
    });
    return;
  }

  // Issue #44 — content.js (en la pestaña de LECTURA que
  // iniciarImportarLink abrió, nunca en una pestaña que la persona
  // abrió a mano) manda esto apenas termina de leer — con el payload
  // real, o con `captcha:true`/`vacio:true` si no se pudo. Solo se le
  // hace caso si de verdad hay una lectura activa esperando justo a
  // ESTA pestaña (por tabId, nunca por adivinar) — cualquier otra
  // "zilonix:resultado-leer-para-importar" perdida (ej. llegó tarde,
  // después del timeout, cuando la lectura activa ya se canceló) se
  // ignora sin romper nada.
  if (mensaje.tipo === "zilonix:resultado-leer-para-importar") {
    if (!remitente.tab?.id) return;
    let tabIdSolicitanteEncontrado = null;
    for (const [tabIdSolicitante, activa] of lecturasLinkActivas) {
      if (activa.tabIdLectura === remitente.tab.id) {
        tabIdSolicitanteEncontrado = tabIdSolicitante;
        break;
      }
    }
    if (tabIdSolicitanteEncontrado == null) return; // ninguna lectura activa esperaba esto -- nunca rompe nada
    const payload = mensaje.payload || {};
    if (payload.captcha) {
      terminarLecturaLink(tabIdSolicitanteEncontrado, { tipo: "zilonix:importar-link-error", payload: { razon: "captcha" } });
    } else if (payload.datos) {
      terminarLecturaLink(tabIdSolicitanteEncontrado, { tipo: "zilonix:importar-publicar", payload: payload.datos });
    } else {
      terminarLecturaLink(tabIdSolicitanteEncontrado, { tipo: "zilonix:importar-link-error", payload: { razon: "vacio" } });
    }
    return;
  }

  // Issue #251 (revisión de Pablo, punto 4) — EscuchaExtension.tsx lo
  // manda una vez al montar /panel/investigacion/seguimiento, para
  // vaciar lo que haya quedado encolado de visitas a Mercado Libre
  // mientras esa pestaña estaba cerrada.
  if (mensaje.tipo === "zilonix:pedir-cola-seguimiento") {
    vaciarColaSeguimiento();
    return;
  }

  // Issue #251, punto 9 (corrección de Pablo) — "Actualizar todo":
  // BotonActualizarTodo.tsx manda esto desde su propio onClick (un
  // clic real, nunca solo) en vez de hacer window.open en bucle (lo
  // bloquea el popup-blocker). Nunca abre más de TOPE_SEGUIMIENTOS_ABRIR
  // ni nada que no sea un dominio real de Mercado Libre/Mercado Livre,
  // sin importar qué mande la página — background.js es el único
  // lugar con el permiso real de abrir pestañas.
  if (mensaje.tipo === "zilonix:abrir-seguimientos") {
    // Corrección de Pablo (sobre 8474c60) — solo se acepta si el
    // remitente de verdad ES la pestaña de Seguimiento (nunca basta
    // con que el mensaje DIGA "abrir-seguimientos": cualquier otro
    // content script de esta misma extensión podría, en teoría,
    // mandar el mismo tipo de mensaje). `remitente.tab.url` lo pone
    // Chrome mismo, nunca lo manda la página — no se puede falsificar
    // desde el content script que lo originó.
    const urlRemitente = remitente && remitente.tab && typeof remitente.tab.url === "string" ? remitente.tab.url : "";
    const esPestanaDeSeguimiento =
      urlRemitente.startsWith("https://web-production-af270.up.railway.app/panel/investigacion/seguimiento") ||
      urlRemitente.startsWith("https://web-staging-d979.up.railway.app/panel/investigacion/seguimiento") ||
      urlRemitente.startsWith("https://seller.zilonix.com/panel/investigacion/seguimiento");
    if (!esPestanaDeSeguimiento) return;

    // Corrección de Pablo — cooldown real de 30s entre lotes: evita
    // que un clic repetido (o cualquier reenvío del mismo mensaje)
    // abra pestañas sin parar. chrome.storage.session (no una
    // variable en memoria) para que el cooldown sobreviva si el
    // Service Worker se recicla por inactividad entre un lote y el
    // siguiente (limitación real de Manifest V3, ya documentada más
    // arriba en este archivo).
    chrome.storage.session.get({ ultimoAbrirSeguimientosMs: 0 }, (datos) => {
      const ahoraMs = Date.now();
      const ultimoMs = typeof datos.ultimoAbrirSeguimientosMs === "number" ? datos.ultimoAbrirSeguimientosMs : 0;
      if (ahoraMs - ultimoMs < COOLDOWN_ABRIR_SEGUIMIENTOS_MS) return;
      chrome.storage.session.set({ ultimoAbrirSeguimientosMs: ahoraMs });

      const links = Array.isArray(mensaje.payload && mensaje.payload.links) ? mensaje.payload.links : [];
      const validos = links.filter((link) => typeof link === "string" && PATRON_DOMINIO_SEGUIMIENTO_PERMITIDO.test(link)).slice(0, TOPE_SEGUIMIENTOS_ABRIR);
      for (const url of validos) {
        // active: false — las pestañas se abren en segundo plano, nunca
        // le quitan el foco a la persona del clic que las disparó; la
        // extensión las lee igual al cargar (content.js/reescanear()),
        // estén o no en foco.
        // Issue #252, punto 5 — se registra el id real (el que Chrome
        // devuelve, nunca uno inventado) para poder cerrarla sola más
        // adelante — nunca antes de tener ese id confirmado.
        chrome.tabs.create({ url, active: false }, (tab) => {
          if (tab && tab.id != null) registrarPestanaActualizarTodo(tab.id);
        });
      }
    });
    return;
  }

  if (mensaje.tipo === "zilonix:resena") {
    // Mismo criterio que "zilonix:escaneo-resultado" — content.js
    // manda esto SIEMPRE que confirma una reseña en cualquier PDP
    // (igual que ya hace con "zilonix:vendidos"), nunca solo durante
    // una lectura activa. Solo importa si esta pestaña es justo la
    // que una lectura de reseñas está conduciendo ahora mismo —
    // cualquier otra (ej. una pestaña de "Completar vendidos") se
    // ignora sin romper nada.
    for (const [tabIdPanel, estado] of resenasActivas) {
      if (estado.tabId === remitente.tab?.id) {
        avanzarLecturaResena(tabIdPanel, mensaje.payload?.resena || null);
        return;
      }
    }
    return;
  }

  if (!TIPOS_RELEVADOS.has(mensaje.tipo) || !mensaje.payload) return;
  // Optimización — las fichas que abre "Buscar 10 competidores" no son
  // una visita de la persona a un competidor que sigue: nunca alimentan
  // Seguimiento (content.js ya lo corta con _zilonix_competidor=1; esto
  // cubre un redirect que pierda el marcador).
  if (mensaje.tipo === "zilonix:dato-pagina-seguimiento" && competidoresDePestanaLectura(remitente.tab?.id) != null) return;
  chrome.tabs.query({}, (pestanas) => {
    // Issue #251 (revisión de Pablo, punto 4) — si NINGUNA pestaña
    // abierta ahora mismo es la de Seguimiento, se encola para
    // cuando se abra. Si YA hay una (p.url visible sin permiso nuevo:
    // esta extensión ya tiene un content script que matchea esa URL,
    // ver manifest.json), nunca se encola — el broadcast de abajo
    // (el mismo de siempre, sin confirmación de guardado) es quien la
    // entrega, y encolarla también replayaría después un dato viejo
    // encima de uno más fresco que ese broadcast ya guardó.
    if (mensaje.tipo === "zilonix:dato-pagina-seguimiento") {
      const hayPestanaSeguimientoAbierta = pestanas.some(
        (p) => typeof p.url === "string" && p.url.includes("/panel/investigacion/seguimiento")
      );
      if (!hayPestanaSeguimientoAbierta) encolarDatoPaginaSeguimiento(mensaje.payload);
    }
    for (const pestana of pestanas) {
      if (pestana.id == null || pestana.id === remitente.tab?.id) continue; // nunca de vuelta a la misma pestaña que lo mandó
      chrome.tabs.sendMessage(pestana.id, mensaje, () => {
        // "Could not establish connection" es el caso normal (pestaña
        // sin marcador-zilonix.js, es decir casi todas) — nunca un
        // error real que haga falta mostrar en ningún lado.
        void chrome.runtime.lastError;
      });
    }
    // Issue #252, punto 5 — apenas esta lectura de inventario/vendidos/
    // publicaciones quedó encolada (arriba) o se intentó entregar
    // (el broadcast de arriba, a la pestaña de Seguimiento que ya
    // estaba abierta), se PROGRAMA el cierre de la pestaña que la
    // mandó — nunca inmediato (corrección de Pablo, punto 5: el
    // MutationObserver de content.js puede seguir completando datos
    // con relecturas de la misma carga, ver programarCierrePorInactividad
    // arriba). `programarCierrePorInactividad`/`cerrarPestanaActualizarTodo`
    // no hacen nada si esta pestaña no es una que "Actualizar todo"
    // abrió de verdad — nunca cierra una pestaña que la persona abrió
    // a mano, ni una que ya se desregistró porque la persona la activó.
    if (mensaje.tipo === "zilonix:dato-pagina-seguimiento" && remitente.tab && remitente.tab.id != null) {
      programarCierrePorInactividad(remitente.tab.id);
    }
  });
});

// Issue #252, punto 5 — "si la persona activó o se puso a usar esa
// pestaña, no la cierres": dispara apenas Chrome le da el foco a
// CUALQUIER pestaña (la persona haciendo clic en ella, Alt+Tab, etc.)
// — mucho antes de que su lectura llegue o de que pasen los 45s.
chrome.tabs.onActivated.addListener(({ tabId }) => {
  // Corrección de Pablo (revisión del PR #260, punto 2) — "el worker
  // despertó" también cuenta acá (activar una pestaña dispara este
  // evento igual, aunque el worker estuviera dormido).
  cerrarPestanasActualizarTodoVencidas();
  desregistrarPestanaActualizarTodo(tabId);
});

// Issue #273 (Mateo) — interruptor global: "apagado" hace que
// content.js (lectores/mercadolibre.js + content.js, ver el comentario
// completo en content.js) ya NO inyecte el panel ni los botones solo,
// en ninguna página — pero la persona tiene que poder seguir abriendo
// el panel CUANDO SÍ quiere, con un clic real en el ícono de la
// extensión. `chrome.action.onClicked` solo se dispara cuando el
// manifest NO declara un `default_popup` (manifest.json tiene
// `"action": {}`, sin popup, a propósito) — un clic real de la
// persona, nunca algo que esta extensión dispara sola. Nunca necesita
// ningún permiso nuevo: `chrome.action` es parte del núcleo de
// Manifest V3, y `chrome.tabs.sendMessage` ya lo usa el resto de este
// archivo sin "tabs" en manifest.json (ver el comentario del
// encabezado, arriba del todo).
chrome.action.onClicked.addListener((tab) => {
  if (!tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { tipo: "zilonix:mostrar-panel" }, () => {
    // Pestaña sin ningún content script de esta extensión cargado (ej.
    // un sitio que esta extensión no lee) — nunca un error real que
    // haga falta mostrar en ningún lado, mismo criterio que el resto
    // de este archivo.
    void chrome.runtime.lastError;
  });
});
