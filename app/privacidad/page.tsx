import type { Metadata } from "next";
import DocumentoLegal from "@/components/portada/DocumentoLegal";
import { TEXTO_PRIVACIDAD } from "@/lib/legal/privacidad-texto";

export const metadata: Metadata = {
  title: "Política de privacidad · Zilonix Seller",
};

// Pública, sin sesión.
export default function PrivacidadPage() {
  return <DocumentoLegal markdown={TEXTO_PRIVACIDAD} />;
}
