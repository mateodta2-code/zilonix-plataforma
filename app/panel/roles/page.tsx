import { redirect } from "next/navigation";

// Ahora vive como pestaña del panel único de Personas. Se conserva la
// ruta porque las acciones de roles hacen redirect("/panel/roles").
export default function RolesPage() {
  redirect("/panel/personas?seccion=roles");
}
