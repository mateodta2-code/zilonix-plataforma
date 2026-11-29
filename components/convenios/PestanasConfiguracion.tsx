import { Pestanas } from "@/components/marco/Pestanas";

// Pestañas de Administración → Configuración (28-nov): cada una es su propia
// ruta, así cada pantalla pide su propio permiso.
export function PestanasConfiguracion({ activa }: { activa: "general" | "bodegas" | "convenios" }) {
  return (
    <Pestanas
      pestanas={[
        { etiqueta: "General", href: "/panel/configuracion", activa: activa === "general" },
        { etiqueta: "Bodegas", href: "/panel/configuracion/bodegas", activa: activa === "bodegas" },
        { etiqueta: "Convenios", href: "/panel/configuracion/convenios", activa: activa === "convenios" },
      ]}
    />
  );
}
