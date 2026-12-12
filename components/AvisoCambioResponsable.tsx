"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { X } from "lucide-react";

// Aviso de protección de datos dentro de la app (RGPD, S63 D4): los usuarios de Kuentas no están en la lista del
// correo del 11-dic-2026, así que se les avisa aquí. El texto es el del aviso de /privacidad, palabra por palabra.
// Se cierra una vez por cuenta y navegador, y no sale a quien se registró cuando la política ya daba MILBROTES.
const ALTAS_ANTES_DE = Date.parse("2026-12-05T00:00:00Z");
const EVENTO = "kuentas:aviso-responsable-cerrado";
const clave = (usuarioId: string) => `kuentas_aviso_responsable_${usuarioId}`;
const cerradosEnMemoria = new Set<string>();

function suscribir(avisar: () => void) {
  window.addEventListener(EVENTO, avisar);
  return () => window.removeEventListener(EVENTO, avisar);
}

function estaCerrado(usuarioId: string): boolean {
  if (cerradosEnMemoria.has(usuarioId)) return true;
  try {
    return localStorage.getItem(clave(usuarioId)) !== null;
  } catch {
    return false;
  }
}

export default function AvisoCambioResponsable({ usuarioId, alta }: { usuarioId: string; alta: string }) {
  // En el servidor se da por cerrado: el aviso solo aparece en el navegador, donde se sabe si ya se cerró.
  const cerrado = useSyncExternalStore(suscribir, () => estaCerrado(usuarioId), () => true);
  if (cerrado || Date.parse(alta) >= ALTAS_ANTES_DE) return null;

  function cerrar() {
    cerradosEnMemoria.add(usuarioId);
    try {
      localStorage.setItem(clave(usuarioId), new Date().toISOString());
    } catch {
      // Sin almacenamiento: queda cerrado hasta recargar la página.
    }
    window.dispatchEvent(new Event(EVENTO));
  }

  return (
    <section
      aria-labelledby="aviso-responsable-titulo"
      className="relative border-l-4 border-brand-blue bg-white rounded-md shadow-sm px-4 py-3 pr-12 mb-6 text-sm text-brand-text leading-relaxed"
    >
      <h2 id="aviso-responsable-titulo" className="font-bold mb-2">Cambio de responsable del tratamiento</h2>
      <p>
        Desde el 30 de octubre de 2026, KUENTAS y el negocio digital al que pertenece se han
        transmitido de MERCADONET GLOBAL, S.L. (NIF B98407901) a <strong>MILBROTES, S.L.</strong>{" "}
        (NIF B05772710), que pasa a ser la responsable del tratamiento. Los datos que nos facilitaste
        antes de esa fecha se han traspasado a MILBROTES, S.L. como parte de la transmisión del negocio
        (artículo 21 de la Ley Orgánica 3/2018, LOPDGDD) y se siguen tratando para las mismas
        finalidades y con la misma base jurídica. Puedes oponerte o pedir su supresión en cualquier
        momento escribiendo a{" "}
        <a href="mailto:info@milbrotes.com" className="text-brand-blue underline">info@milbrotes.com</a>.
      </p>
      <p className="mt-2">
        <Link href="/privacidad" className="text-brand-blue underline">Política de Privacidad</Link>
      </p>
      <button
        type="button"
        onClick={cerrar}
        aria-label="Cerrar aviso"
        className="absolute top-2 right-2 p-2 text-brand-muted hover:text-brand-text"
      >
        <X className="w-4 h-4" />
      </button>
    </section>
  );
}
