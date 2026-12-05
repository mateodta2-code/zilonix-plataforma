// Rama feat-promociones — tipos espejo de las respuestas JSON de
// app/api/ml/promociones/* para usar del lado del cliente sin
// importar nada del servidor (mismo criterio que
// app/panel/publicar/clip/tipos-cliente.ts).
export type CandidatoClienteCliente = {
  id: string;
  cuentaMlId: string;
  nicknameCuenta: string;
  itemId: string;
  skuCodigo: string | null;
  tituloProducto: string | null;
  thumbnail: string | null;
  tieneVariantes: boolean;
  tipoPromocion: string;
  estadoMl: string;
  esCompartida: boolean;
  soloEnMl: boolean;
  precioOriginal: string | null;
  precioActual: string | null;
  precioMinimo: string | null;
  precioSugerido: string | null;
  // Rama feat-promociones-editar-precio — techo real de Mercado Libre
  // para esta promoción puntual (ya se calculaba, nunca se mostraba).
  maxDiscountedPrice: string | null;
  gananciaEstimada: string | null;
  cumpleReglas: boolean;
  motivoRevisarManual: string | null;
  actualizadoTs: string;
  // Rama feat-promociones-editar-precio, punto 2 — derivado de la
  // ÚLTIMA fila de promociones_acciones para esta combinación (nunca
  // guardado en promociones_candidatos). null = nunca se decidió nada.
  estadoDecision: "pendiente" | "aceptada" | "rechazada" | "ejecutada" | "fallida" | null;
  // Punto 4 — el motivo real de un rechazo automático del servidor
  // (HTTP 200, "rechazo blando"), solo presente cuando estadoDecision
  // === "rechazada".
  motivoRechazo: string | null;
  // Rama fix-promociones-aprobadas-participando — el motivo real de
  // que Mercado Libre haya rechazado esta fila DESPUÉS de aprobada (al
  // intentar lanzarla), solo presente cuando estadoDecision === "fallida".
  motivoFalla: string | null;
};

// Rama fix-promociones-aprobadas-participando, punto 3 — pestaña
// "Participando": lo que la cuenta YA tiene activo en Mercado Libre
// (estado started/pending), con fechas reales (nunca guardadas en
// promociones_candidatos — se leen en vivo, ver
// lib/ml/promocionesParticipando.ts) y si se puede "Dejar de
// participar" por API o solo desde Mercado Libre.
export type FilaParticipandoCliente = {
  cuentaMlId: string;
  nicknameCuenta: string;
  itemId: string;
  skuCodigo: string | null;
  tituloProducto: string | null;
  thumbnail: string | null;
  tipoPromocion: string;
  promotionIdMl: string | null;
  estadoMl: string;
  precioOriginal: number | null;
  precioActual: number | null;
  precioMinimo: number | null;
  maxDiscountedPrice: number | null;
  gananciaEstimada: number | null;
  cumpleReglas: boolean;
  fechaInicio: string;
  fechaFin: string;
  puedeSalirApi: boolean;
};

// Rama feat-promociones-editar-precio, punto 2 — un número por cada
// botón de filtro, para que "Pendientes (12)"/"Aprobadas (3)"/etc. no
// tengan que adivinarse contando `filas.length` de la página actual.
export type ConteosCandidatosCliente = {
  todas: number;
  cumplen: number;
  revisar: number;
  "sin-minimo": number;
  "solo-ml": number;
  aprobadas: number;
  rechazadas: number;
};

export type EstadoCuentaBusquedaCliente = "en_cola" | "buscando" | "listo" | "error";
export type ProgresoCuentaBusquedaCliente = {
  cuentaId: string;
  nickname: string;
  estado: EstadoCuentaBusquedaCliente;
  productosRevisados: number;
  itemsConPromociones: number;
  // Code review de Pablo — MED 8: true si la paginación por offset de
  // Mercado Libre cortó antes de terminar el catálogo real de esta
  // cuenta (ver listarTodosLosItemsActivos en lib/ml/promociones.ts).
  catalogoIncompleto: boolean;
  error: string | null;
};
export type TrabajoBusquedaCliente = { id: string; empresaId: string; creadoTs: number; terminadoTs: number | null; cuentas: ProgresoCuentaBusquedaCliente[] };

export type ReglasCuentaCliente = {
  cuentaId: string;
  nickname: string;
  descuentoMaximoPct: number;
  participarCompartidas: boolean;
  igualarAlPiso: boolean;
  busquedaAutomaticaHora: string | null;
};

export type AccionHistorialCliente = {
  id: string;
  cuentaMlId: string;
  nicknameCuenta: string;
  itemId: string;
  tituloProducto: string | null;
  tipoPromocion: string;
  promotionIdMl: string | null;
  accion: "participar" | "modificar" | "salir";
  precioAntes: string | null;
  precioDespues: string | null;
  estado: "pendiente" | "aceptada" | "rechazada" | "ejecutada" | "fallida";
  aprobadoPor: string | null;
  aprobadoTs: string | null;
  ejecutadoPor: string | null;
  ejecutadoPorNombre: string | null;
  ejecutadoTs: string | null;
  modoSimulacion: boolean;
  // Solo campos conocidos y recortados — el servidor nunca manda el JSON crudo de ML.
  detalle: {
    regla: "todas" | "maximo" | "tabla-maestra" | "salir" | "manual" | null;
    origen: string | null;
    ok: boolean | null;
    status: number | null;
    respuesta: string | null;
    lote: string | null;
    maximoPct: number | null;
    limite: "piso" | "tope" | "ml" | "ninguno" | null;
    sku: string | null;
    nombrePromocion: string | null;
    motivo: string | null;
    alerta?: "tolerancia" | null;
  };
  error: string | null;
  creadoTs: string;
  // Auditar: ejecutada que hoy queda por debajo del piso vigente (diferencia = precio − piso, negativa).
  bajoPiso?: { piso: number; precio: number; diferencia: number } | null;
};

// Promo-E — encabezado de una tanda (una ejecución) de la bitácora.
export type TandaBitacoraCliente = {
  clave: string;
  total: number;
  participo: number;
  modifico: number;
  salio: number;
  conError: number;
  omitidas: number;
  noApi: number;
  bajoPiso?: number;
  pendientes?: number;
  // Compartidas que no cumplieron la regla de tolerancia de la tienda.
  tolerancia?: number;
  simulada: boolean;
  regla: string | null;
  usuarioNombre: string | null;
  cuentaMlId: string;
  nicknameCuenta: string;
  fecha: string;
};
