### Finanzas — Ventas y utilidad

- Los combos de una sola base con X10 a X99 ahora toman el costo de la tabla maestra: `FULBEN5952X25` = costo de `FULBEN5952` × 25 (antes solo X2 a X9 y salía «FALTA COSTO»). Empaque y envío de agencia se cobran una sola vez, igual que en los demás combos. X1, X01, X100 y `X25` sin base siguen sin ser combo; la fila exacta con costo sigue ganando.
- Recuadro de aviso arriba de los KPI (pestaña Ventas de Finanzas → Ventas) cuando hay ventas sin costo en el rango y filtros actuales: cuántas, recaudo fuera de la utilidad y cada venta con su cuenta, su orden y sus SKU, con enlace a la orden y a «Cargar costo». Si la maestra ya puede costear el SKU pero la venta se guardó antes, lo dice y manda a «Aplicar costos de la maestra» / «Recalcular costo». No sale en Pedidos ni en «Canceladas y devoluciones».
- «Aplicar costos de la maestra» y «Recalcular costo» con un SKU base ahora incluyen sus combos BASEX2 a BASEX99 (antes solo X2 y X3).
- Eliminar un SKU de la maestra avisa también si es la base de combos X4 a X99 con ventas, publicaciones o fila propia (antes solo X2 y X3).
- Promociones: un SKU X4 a X99 sin fila propia toma el costo de la base para la ganancia estimada. El precio mínimo sigue saliendo solo de la fila exacta o del mínimo combo X2/X3; para X4 a X99 no se inventa piso.
- Vinculación de publicaciones con la maestra (`skuEnMaestraSql`): mismo patrón X2 a X99 que el parser de combos. Una publicación `BASEX25-ROJOX2` ahora cuenta como vinculada si `BASE` y `ROJO` están en la maestra.
- Las ventas ya importadas de un combo X10 a X99 siguen sin costo hasta usar «Aplicar costos de la maestra» o «Recalcular costo». Sin migración.
