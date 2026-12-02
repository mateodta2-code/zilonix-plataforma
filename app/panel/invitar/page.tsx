import { redirect } from "next/navigation";

// Ahora vive como pestaña del panel único de Personas (los permisos los
// pide la sección). Se conserva la ruta para enlaces y favoritos.
export default function InvitarPage() {
  redirect("/panel/personas?seccion=invitar");
}
