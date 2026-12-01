// Texto de la Política de Cookies de Zilonix Seller (v1.0, 1-dic-2026).
// Formato: Markdown acotado, el mismo de components/portada/TextoLegal.tsx.
//
// La lista sale del código real (1-dic-2026): cookies() de Next en app/ y
// lib/ (empresa_actual, bodega_actual, *_oauth_state, *_code_verifier,
// ml_transferencia_pendiente, zx_superadmin) y localStorage/sessionStorage
// en components/ y lib/. No hay analítica ni publicidad de terceros. Si se
// agrega una cookie o una herramienta de analítica, actualizar este texto
// (y, si no es necesaria, pedir consentimiento antes de activarla).
export const TEXTO_COOKIES = `# Política de Cookies de Zilonix Seller
Versión: 1.0 · Fecha de entrada en vigor: 1 de diciembre de 2026 · URL: https://seller.zilonix.com/cookies
## 1. Qué son las cookies
Las cookies son pequeños archivos que un sitio guarda en tu navegador para recordar información entre una página y otra. Algo parecido hace el **almacenamiento local** del navegador (localStorage y sessionStorage). En esta política llamamos «cookies» a ambos.
Esta política explica qué cookies usa Zilonix Seller, de Zilonix SAS (NIT 901578593-5, Medellín, Colombia), y complementa la Política de Tratamiento de Datos Personales.
## 2. Lo más importante
- **Solo usamos cookies necesarias** para que el Servicio funcione (iniciar sesión, saber en qué empresa estás, conectar tus cuentas de forma segura) y para recordar tus preferencias de pantalla.
- **No usamos cookies de publicidad** ni de seguimiento, **ni herramientas de analítica de terceros**, y no vendemos información de navegación.
- La página pública de inicio no guarda cookies propias de Zilonix mientras no inicies sesión.
## 3. Cookies necesarias
Sin estas el Servicio no funciona, por eso no se pueden desactivar desde el Servicio.
| Cookie | Quién la pone | Para qué sirve | Duración |
|---|---|---|---|
| Cookies de sesión de Clerk (por ejemplo, __session y __client_uat) | Clerk, Inc., nuestro proveedor de inicio de sesión | Mantener tu sesión iniciada de forma segura | Mientras dure la sesión, según la configuración de Clerk |
| empresa_actual | Zilonix | Recordar qué empresa tienes abierta cuando perteneces a varias | Hasta que cierres el navegador o cambies de empresa |
| bodega_actual | Zilonix | Recordar qué bodega tienes abierta en el módulo de bodega | Hasta que cierres el navegador o cambies de bodega |
| ml_oauth_state, ml_code_verifier, canva_oauth_state, canva_code_verifier, mp_oauth_state | Zilonix | Proteger la conexión de tus cuentas de Mercado Libre, Canva o Mercado Pago (evitan que alguien suplante esa conexión) | Máximo 10 minutos, solo durante la conexión |
| ml_transferencia_pendiente | Zilonix | Terminar de forma segura el paso de una cuenta de Mercado Libre de una empresa a otra | 10 minutos |
| zx_superadmin | Zilonix | Solo para el equipo interno de Zilonix: verificación adicional del panel de administración | Corta, solo durante esa sesión interna |
Las cookies de Zilonix son de tipo «httpOnly»: el código de la página no puede leerlas, solo el servidor, lo que las protege de robos por scripts.
## 4. Preferencias guardadas en tu navegador
El Servicio guarda en el almacenamiento local de tu navegador algunas preferencias, para no preguntarte lo mismo cada vez. Esta información **no se envía a nuestros servidores** ni a terceros.
| Qué se guarda | Para qué |
|---|---|
| Tema claro u oscuro y fondo de pantalla | Mostrarte el Servicio como lo elegiste |
| Menú lateral contraído o expandido | Recordar cómo dejaste el menú |
| Guía de inicio vista u oculta, avisos cerrados | No volver a mostrarte lo que ya cerraste |
| Celebración de la meta del día ya mostrada | Que un TV encendido no repita la celebración |
| Vista elegida en «En vivo» (mapa o constelación) | Abrir el bloque como lo dejaste |
| Búsquedas recientes de Investigación y accionables descartados en Optimización | Retomar tu trabajo donde lo dejaste |
Si activas los **avisos de venta nueva**, tu navegador guarda además el permiso de notificaciones y una suscripción de avisos, que se registra en tu cuenta para poder enviarte el aviso. Puedes desactivarlos desde el Servicio o desde la configuración del navegador.
La **extensión de Chrome** de Zilonix Seller, si la instalas, usa su propio almacenamiento, descrito en la Política de privacidad.
## 5. Cómo controlar las cookies
- Puedes ver y borrar las cookies y el almacenamiento local desde la configuración de tu navegador (en Chrome: Configuración → Privacidad y seguridad → Cookies y otros datos de sitios).
- Si bloqueas o borras las cookies necesarias, se cerrará tu sesión y algunas partes del Servicio dejarán de funcionar hasta que vuelvas a iniciar sesión.
- Si borras el almacenamiento local, solo se pierden tus preferencias de pantalla; tus datos de la cuenta siguen guardados en el Servicio.
## 6. Cambios a esta política
Si empezamos a usar cookies que no sean necesarias, como analítica o publicidad, actualizaremos esta política y, antes de activarlas, te pediremos tu consentimiento. La versión y la fecha vigentes se indican al inicio.
## 7. Contacto
Para preguntas sobre esta política o sobre tus datos personales: gerencia@zilonix.com.
`;
