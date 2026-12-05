# feat-investigacion-5-busquedas (Refs #884)

- Investigación: se quita el falso «El escaneo tardó demasiado» (los temporizadores de límite ahora se cancelan al llegar resultado, verificación o captcha, y al desmontar). Con 0 publicaciones avisa «no trajo publicaciones».
- Hasta 5 búsquedas por plataforma aun sin IA: respaldo mecánico ampliado en ML y en las de español; la falla de la IA se registra (`console.error`, sin secretos) y el panel avisa cuántas búsquedas de respaldo se usaron.
- Alibaba encendido (interruptor remoto). Falabella Colombia nueva (solo listados, sin vendidos).
- Extensión 0.3.52 (reinstalar completa; permiso nuevo de `www.falabella.com.co`). El ZIP se genera con `npm run extension:zip`; no se publica en la Chrome Web Store.
- Investigación: las variantes de búsqueda usan la IA que cada empresa conectó en «Conectar IA» (ya no una llave global). Sin IA conectada se usan las búsquedas de respaldo y se avisa «Conecta tu IA para búsquedas más precisas».
