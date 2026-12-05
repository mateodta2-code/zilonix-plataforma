### Corregido
- Promociones → «Aplicar regla»: cada promoción revisada ahora cae en Participaron, Fallaron u Omitidas, con su motivo (antes varias salidas no sumaban, p. ej. «Revisadas: 4 · 0 · 0 · 0»). El resultado dice cuántas promociones de cuántas publicaciones, y las omitidas ya no salen en rojo.
- Tolerancia en promociones compartidas con Mercado Libre: se compara contra lo que recibe el vendedor (precio + aporte de ML, según `meli_percentage`/`seller_percentage` sobre el precio original), y el tope de % de la cuenta se mide sobre la parte del vendedor.

### Agregado
- Promociones «Precio inteligente» (SMART): se aceptan por API con su `offer_id` (sin precio ni fechas, como dice la doc de ML) cuando el precio que propone Mercado Libre respeta el piso o la tolerancia guardada. Sin `offer_id`, quedan omitidas con motivo.
- Auditar: alerta «No cumplió la tolerancia» para las compartidas que no cumplieron la regla de tolerancia de la tienda (con cuánto recibiría y cuánto falta para el piso), conteo en la tanda y filtro por resultado.

### Cambiado
- La regla adicional de tolerancia guardada habilita por sí sola participar en compartidas (antes exigía un interruptor que solo existía en la pantalla vieja). A confirmar con Mateo.
- Reglas adicionales: la pantalla y el modal muestran «Activa» con la lista que se aplica, o «Guardada pero NO activa — pulsa Interpretar»; el resultado del lote avisa si no se aplicaron.
