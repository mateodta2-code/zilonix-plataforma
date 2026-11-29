import type { MetadataRoute } from "next";

// App web instalable (28-nov): con este manifest el celular ofrece
// «Instalar» / «Agregar a pantalla de inicio» y la app abre sin barra del
// navegador. Las notificaciones de venta nueva las recibe public/sw.js.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Zilonix Seller",
    short_name: "Zilonix",
    description: "Tus ventas de Mercado Libre y Falabella en un solo lugar.",
    start_url: "/panel",
    scope: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    lang: "es",
    icons: [
      { src: "/iconos/icono-192.png", sizes: "192x192", type: "image/png" },
      { src: "/iconos/icono-512.png", sizes: "512x512", type: "image/png" },
      { src: "/iconos/icono-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
