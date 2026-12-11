"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { leerCodigoSocio, rutaConCodigoSocio } from "@/lib/socio-ref";

// Enlace «Volver» de las altas (/registro/empresa y /registro/profesional): vuelve a /registro
// conservando el ?ref= del socio, igual que /registro lo pasa a la página de alta elegida.

const CLASES = "inline-flex items-center gap-1.5 text-sm text-brand-muted hover:text-brand-blue transition mb-6";

function Enlace({ href }: { href: string }) {
  return (
    <Link href={href} className={CLASES}>
      <ArrowLeft className="w-4 h-4" /> Volver
    </Link>
  );
}

function EnlaceConCodigoSocio() {
  const codigoSocio = leerCodigoSocio(useSearchParams());
  return <Enlace href={rutaConCodigoSocio("/registro", codigoSocio)} />;
}

export default function VolverRegistro() {
  return (
    <Suspense fallback={<Enlace href="/registro" />}>
      <EnlaceConCodigoSocio />
    </Suspense>
  );
}
