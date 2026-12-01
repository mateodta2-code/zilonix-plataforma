import type { Metadata } from "next";
import DocumentoLegal from "@/components/portada/DocumentoLegal";
import { TEXTO_COOKIES } from "@/lib/legal/cookies-texto";

export const metadata: Metadata = {
  title: "Política de cookies · Zilonix Seller",
};

// Pública, sin sesión — misma nota que app/terminos/page.tsx.
export default function CookiesPage() {
  return <DocumentoLegal markdown={TEXTO_COOKIES} />;
}
