// ver_equipo — tabla del equipo (la misma del prompt de los gerentes).
export const EQUIPO = [
  { persona: "Mateo", rol: "Socio, visionario y desarrollador", area: "Rumbo de la empresa; Publicar, Ventas de otros vendedores, extensión de Chrome" },
  { persona: "Santiago", rol: "Socio, desarrollador", area: "Plataforma central: En vivo, Falabella, Publicidad y lo que aparezca" },
  { persona: "Franky", rol: "Socio, desarrollador", area: "Bodega e inventarios" },
  { persona: "Sharel", rol: "Socio, desarrolladora", area: "Finanzas y tesorería" },
  { persona: "Melissa", rol: "Comparte participación", area: "Community manager: Instagram, TikTok y Facebook de zilonix_seller" },
  { persona: "Débora", rol: "Comparte participación", area: "Operación: despachos, publicaciones, pruebas de la plataforma" },
  { persona: "Pablo", rol: "IA en Grok", area: "Coordinador de programación: GitHub, cambios de código, Mapa y Pendientes" },
];

export async function verEquipo() {
  return { equipo: EQUIPO };
}
