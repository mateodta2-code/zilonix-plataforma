import type { Metadata } from "next";
import DocumentoLegal from "@/components/portada/DocumentoLegal";
import { TEXTO_TERMINOS } from "@/lib/legal/terminos-texto";

export const metadata: Metadata = {
  title: "Términos y condiciones · Zilonix Seller",
};

// Pública, sin sesión (ver lib/rutas-publicas.ts y
// scripts/verificar-permisos.test.ts, donde está exenta de requierePermiso).
export default function TerminosPage() {
  return <DocumentoLegal markdown={TEXTO_TERMINOS} />;
}
