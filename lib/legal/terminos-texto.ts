// Texto de los Términos y Condiciones de Zilonix Seller (v1.0, 1-dic-2026).
// Formato: Markdown acotado (títulos #/##/###, listas, tablas, **negrita**),
// el mismo que lee components/portada/TextoLegal.tsx.
//
// Coherencia con la Política de privacidad (lib/legal/privacidad-texto.ts):
// la Política remite a la «sección 12 de nuestros Términos» para el rol de
// Encargado: si se renumera, actualizar también la Política.
// Precios: PENDIENTES (el equipo no los ha cerrado). La sección 8 no fija
// montos; cuando se definan, se publican en el sitio, no aquí.
// Si cambia el texto, subir VERSION_TERMINOS en lib/legal/aceptacion.ts.
export const TEXTO_TERMINOS = `# Términos y Condiciones de Uso de Zilonix Seller
Versión: 1.0 · Fecha de entrada en vigor: 1 de diciembre de 2026 · URL: https://seller.zilonix.com/terminos
## 1. Quiénes somos y aceptación
Zilonix Seller (el **Servicio**) es una plataforma en línea de Zilonix SAS (**Zilonix**), NIT 901578593-5, con domicilio en la Calle 31 DA # 89-01, casa 81, Medellín, Colombia. Correo: gerencia@zilonix.com. Teléfono: 3183849442.
Estos Términos regulan el uso del Servicio. Al crear tu empresa en el Servicio marcas la casilla de aceptación: con eso declaras que leíste y aceptas estos Términos y la Política de Tratamiento de Datos Personales, y que tienes capacidad legal para obligarte en nombre propio o de la empresa que representas. La aceptación electrónica tiene plena validez conforme a la Ley 527 de 1999. Guardamos la fecha, la hora y la versión aceptada.
Si no estás de acuerdo con estos Términos, no uses el Servicio.
## 2. Definiciones
- **Cliente:** la persona natural o jurídica que crea una empresa en el Servicio y la administra.
- **Usuario:** cada persona que entra al Servicio, sea el Cliente o alguien de su equipo invitado por él.
- **Marketplace:** las plataformas de venta de terceros que el Cliente conecta, como Mercado Libre y Falabella.
- **Datos del Cliente:** la información que el Cliente carga o que llega desde sus cuentas de Marketplace: publicaciones, pedidos, inventario, finanzas y similares.
- **Datos de Compradores:** los datos personales de los compradores del Cliente que llegan desde los Marketplaces.
## 3. El Servicio
Zilonix Seller es un software como servicio (SaaS) para vendedores en línea. Entre otras funciones, permite ver pedidos y ventas en tiempo real, gestionar despachos, productos, inventario y bodegas, investigar productos, crear y optimizar publicaciones, administrar promociones y publicidad, calcular la utilidad de las ventas, atender preguntas y posventa, y trabajar en equipo con roles y permisos.
El Servicio es una herramienta de apoyo a la gestión. Zilonix no es parte de las ventas que el Cliente hace en los Marketplaces, no es vendedor ni comprador, y no responde por los productos, los envíos ni las obligaciones del Cliente frente a sus compradores o frente a los Marketplaces.
Las funciones pueden cambiar con el tiempo: agregamos módulos, mejoramos los existentes y, cuando haga falta, retiramos alguno, con aviso razonable si se trata de una función importante del plan contratado.
## 4. Registro, cuenta y equipo
- Para usar el Servicio debes crear una cuenta con datos verdaderos y mantenerlos actualizados. El inicio de sesión lo administra un proveedor especializado de autenticación.
- Eres responsable de mantener la confidencialidad de tu acceso y de todo lo que se haga desde tu cuenta. Si sospechas un acceso no autorizado, escríbenos de inmediato.
- El Cliente puede invitar a personas de su equipo y asignarles roles y permisos. El Cliente responde por las acciones de los Usuarios que invita y por los permisos que les da.
- El Servicio no está dirigido a menores de 18 años.
## 5. Conexión con los Marketplaces
- El Cliente conecta sus cuentas de Marketplace por los métodos oficiales de cada uno (por ejemplo, la autorización OAuth de Mercado Libre o las credenciales de API de Falabella). Zilonix nunca te pide la contraseña de tu cuenta de Mercado Libre.
- Al conectar una cuenta, el Cliente autoriza a Zilonix a consultar y, cuando el Cliente lo ordene desde el Servicio, modificar información de esa cuenta (por ejemplo, publicar, cambiar precios o stock, responder mensajes o activar promociones).
- El Cliente debe cumplir los términos y políticas de cada Marketplace. Zilonix no responde por sanciones, bloqueos, cobros o decisiones de un Marketplace sobre la cuenta del Cliente.
- El Servicio depende de las APIs de los Marketplaces. Si un Marketplace cambia, limita o suspende su API, algunas funciones pueden dejar de funcionar o tardar en sincronizar, sin que eso sea un incumplimiento de Zilonix. Haremos esfuerzos razonables para adaptarnos.
- El Cliente puede desconectar una cuenta en cualquier momento desde el Servicio o desde el propio Marketplace.
## 6. Inteligencia artificial
- Algunas funciones usan inteligencia artificial, por ejemplo para redactar textos de publicaciones, crear imágenes, analizar reseñas o sugerir respuestas.
- Para la mayoría de esas funciones el Cliente conecta **su propia llave de API** de un proveedor de IA (como OpenAI, Anthropic, Google o xAI). En ese caso, el uso lo cobra directamente ese proveedor al Cliente, según sus tarifas y condiciones, que el Cliente acepta con ese proveedor. Una suscripción mensual de consumo (como ChatGPT Plus o Claude Pro) no sirve como llave de API.
- La llave se guarda cifrada y no se muestra de nuevo en el navegador.
- Lo que genera la IA son **sugerencias**: pueden tener errores. El Servicio no publica ni envía nada generado por IA a un comprador o a un Marketplace sin que una persona del equipo del Cliente lo revise y lo confirme. El Cliente es responsable del contenido que decide publicar o enviar.
- Los Datos del Cliente y de Compradores no se usan para entrenar modelos de inteligencia artificial de terceros.
## 7. Extensión de Chrome e integraciones
- La extensión de Chrome «Zilonix Seller — Investigación» y las integraciones opcionales (como Canva) se usan solo si el Cliente las instala o conecta. Su tratamiento de datos se describe en la Política de privacidad.
- Las integraciones con servicios de terceros se rigen además por los términos de esos terceros.
## 8. Planes, precios y pagos
- El acceso al Servicio se ofrece en planes de suscripción. Los planes, precios y lo que incluye cada uno se publican en el sitio o se informan en la propuesta comercial antes de contratar. El precio que aplica es el vigente al momento de contratar o renovar.
- Salvo que se indique otra cosa, los precios se expresan en dólares de los Estados Unidos (USD) y no incluyen los impuestos que correspondan.
- Los cobros se hacen por el medio de pago que Zilonix habilite (procesador de pagos certificado o transferencia bancaria). Zilonix no guarda datos completos de tarjetas.
- Zilonix expide factura electrónica conforme a las normas de la DIAN. El Cliente debe entregar los datos de facturación correctos.
- Si un pago no se recibe a tiempo, Zilonix puede limitar o suspender el acceso, con aviso previo, hasta que se ponga al día. Los datos se conservan según la sección 10.
- Zilonix puede cambiar los precios con aviso de al menos **treinta (30) días** por correo o en el Servicio. El nuevo precio aplica desde la siguiente renovación; si no estás de acuerdo, puedes cancelar antes.
- Los servicios de terceros que el Cliente contrata aparte (proveedores de IA, Marketplaces, transportadoras, procesadores de pago) los cobra cada tercero y no están incluidos en el precio del Servicio.
## 9. Garantía de 14 días
Si no estás satisfecho con el Servicio, puedes pedir la devolución de tu primer pago dentro de los **catorce (14) días calendario** siguientes a ese pago, escribiendo a gerencia@zilonix.com. La garantía aplica una vez por Cliente y sobre el primer pago de la suscripción, no sobre renovaciones ni sobre cobros de terceros. La devolución se hace por el mismo medio de pago, o por el que se acuerde, en un plazo razonable.
Si te aplica el Estatuto del Consumidor (Ley 1480 de 2011), conservas además todos los derechos que esa ley te da, incluido el derecho de retracto cuando proceda.
## 10. Renovación, cancelación y terminación
- La suscripción se renueva por periodos iguales al contratado, salvo que el Cliente cancele antes de la renovación. No hay contratos de permanencia.
- El Cliente puede cancelar en cualquier momento. La cancelación tiene efecto al final del periodo ya pagado; salvo la garantía de la sección 9, no se devuelven periodos parciales.
- Zilonix puede terminar el contrato con aviso de treinta (30) días, devolviendo la parte proporcional de lo pagado por adelantado y no usado, o de inmediato por incumplimiento grave del Cliente (por ejemplo, uso ilícito o violación de la sección 11).
- Al terminar, el Cliente tiene **treinta (30) días** para exportar sus datos. Después, los Datos del Cliente y de Compradores se suprimen o anonimizan, salvo los que la ley obligue a conservar (por ejemplo, facturas y soportes contables), como se explica en la Política de privacidad.
## 11. Uso aceptable
El Cliente y sus Usuarios se obligan a no:
- usar el Servicio para fines ilícitos, fraudulentos o para vender productos prohibidos por la ley o por los Marketplaces;
- intentar acceder a datos de otras empresas, vulnerar la seguridad del Servicio o probarla sin autorización escrita;
- hacer ingeniería inversa, copiar, revender o sublicenciar el Servicio, salvo lo que la ley permita;
- sobrecargar el Servicio, automatizar el acceso por fuera de las funciones ofrecidas, o usarlo para enviar spam o mensajes no solicitados a compradores;
- cargar contenido que infrinja derechos de terceros (marcas, derechos de autor, imagen) o datos personales sin base legal;
- compartir accesos entre empresas distintas para eludir las reglas de los planes.
## 12. Datos personales y rol de Encargado
- Zilonix trata los datos personales conforme a la Ley 1581 de 2012 y a su Política de Tratamiento de Datos Personales, publicada en https://seller.zilonix.com/privacidad, que hace parte de estos Términos.
- Respecto de los Datos de Compradores y demás datos personales que llegan desde las cuentas de Marketplace del Cliente, **el Cliente es el Responsable** del tratamiento y **Zilonix actúa como Encargado**, por cuenta y según las instrucciones del Cliente, que se expresan en el uso que hace del Servicio. Esta sección constituye el contrato de transmisión de datos entre el Cliente y Zilonix (Decreto 1074 de 2015, art. 2.2.2.25.5.2).
- Como Encargado, Zilonix se obliga a: (a) tratar esos datos solo para prestar el Servicio; (b) aplicar medidas de seguridad razonables, como cifrado en tránsito, cifrado de credenciales, aislamiento por empresa y control de accesos; (c) guardar confidencialidad; (d) apoyar al Cliente para atender consultas y reclamos de los titulares; (e) avisar al Cliente sin demora injustificada de incidentes de seguridad que afecten sus datos; (f) usar los subencargados indicados en la Política de privacidad, que tienen obligaciones equivalentes; y (g) suprimir o devolver los datos al terminar, según la sección 10.
- El Cliente garantiza que cuenta con la autorización o base legal para el tratamiento de los datos de sus compradores y que cumple las normas de protección de datos que le aplican.
- Esta sección también da cumplimiento a lo que exigen los términos del programa de desarrolladores de Mercado Libre sobre el tratamiento de los datos de los usuarios de ese Marketplace.
## 13. Propiedad intelectual y contenido
- El Servicio, su software, diseño, marcas y documentación son de Zilonix o de sus licenciantes. Zilonix otorga al Cliente una licencia limitada, no exclusiva, intransferible y revocable para usarlo mientras su suscripción esté vigente y conforme a estos Términos.
- Los Datos del Cliente son del Cliente. El Cliente autoriza a Zilonix a usarlos solo para prestar, mantener y mejorar el Servicio, y para generar estadísticas agregadas y anónimas que no identifiquen al Cliente ni a sus compradores.
- El contenido que la IA genera a pedido del Cliente puede usarlo el Cliente libremente, sujeto a las condiciones del proveedor de IA que haya conectado.
- Si el Cliente envía sugerencias o comentarios sobre el Servicio, Zilonix puede usarlos sin obligación de pago.
## 14. Disponibilidad y soporte
- Zilonix hace esfuerzos razonables para que el Servicio esté disponible de forma continua, pero no garantiza que funcione sin interrupciones ni errores. Puede haber mantenimientos, que procuraremos avisar con antelación cuando sean programados, y fallas de proveedores de infraestructura o de los Marketplaces.
- El soporte se presta por los canales del Servicio (tickets) y por los medios de contacto publicados, en horario hábil de Colombia.
- Las cifras que muestra el Servicio (ventas, utilidad, comisiones, stock) se calculan con la información que entregan los Marketplaces y la que carga el Cliente; pueden tener diferencias o demoras. El Cliente debe verificar la información antes de tomar decisiones financieras, tributarias o contables importantes.
## 15. Limitación de responsabilidad
- El Servicio se presta «en el estado en que se encuentra», en la medida en que la ley lo permita.
- Zilonix no responde por: lucro cesante, pérdida de ventas o de oportunidades, daño a la reputación en un Marketplace, ni daños indirectos o consecuenciales; decisiones o fallas de los Marketplaces, de los proveedores de IA u otros terceros; contenido que el Cliente publique o envíe, incluido el generado con IA; ni el uso indebido del Servicio por parte del Cliente o de sus Usuarios.
- En cualquier caso, la responsabilidad total de Zilonix frente al Cliente por cualquier reclamación relacionada con el Servicio se limita al valor que el Cliente haya pagado a Zilonix en los doce (12) meses anteriores al hecho que la origina.
- Estas limitaciones no aplican en los casos de dolo o culpa grave, ni cuando la ley no permita limitar la responsabilidad.
## 16. Indemnidad
El Cliente mantendrá indemne a Zilonix frente a reclamaciones de terceros (incluidos compradores, Marketplaces y autoridades) que se originen en el incumplimiento de estos Términos por parte del Cliente o de sus Usuarios, en sus ventas o productos, o en el contenido que publique o envíe a través del Servicio.
## 17. Suspensión
Zilonix puede suspender temporalmente el acceso de un Cliente o Usuario, total o parcialmente, cuando sea necesario para proteger la seguridad del Servicio o de otros clientes, por orden de autoridad, por falta de pago según la sección 8, o ante un indicio serio de uso contrario a la sección 11. Cuando sea posible, avisaremos antes y explicaremos el motivo.
## 18. Cambios a estos Términos
Zilonix puede actualizar estos Términos. Los cambios importantes se informarán con al menos quince (15) días de anticipación por correo o en el Servicio, y se indicará la nueva versión y su fecha. Si sigues usando el Servicio después de la entrada en vigor, se entiende que aceptas la nueva versión; si no estás de acuerdo, puedes cancelar antes de esa fecha.
## 19. Ley aplicable y controversias
Estos Términos se rigen por las leyes de la República de Colombia. Las partes intentarán resolver cualquier diferencia de forma directa durante treinta (30) días desde que una de ellas la notifique por escrito. Si no se logra un acuerdo, la controversia se someterá a los jueces competentes de Medellín, Colombia, sin perjuicio de los derechos que la ley de protección al consumidor reconozca al Cliente cuando le aplique.
## 20. Disposiciones generales
- Si alguna cláusula se declara inválida, las demás siguen vigentes.
- Que Zilonix no exija en un momento el cumplimiento de una cláusula no significa que renuncie a ella.
- El Cliente no puede ceder este contrato sin autorización de Zilonix. Zilonix puede cederlo en caso de fusión, adquisición o reorganización, avisando al Cliente.
- Las comunicaciones se hacen por correo electrónico o dentro del Servicio. Para Zilonix: gerencia@zilonix.com.
- Estos Términos, junto con la Política de Tratamiento de Datos Personales y la Política de Cookies, son el acuerdo completo entre el Cliente y Zilonix sobre el Servicio.
`;
