"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { X } from "lucide-react";

// Aviso de la política de privacidad del 1-ene-2027 (la fecha y la clave cambian con cada versión de /privacidad:
// con la clave vieja, quien cerró el aviso anterior no vería este). Sale una vez por navegador: al cerrarlo queda apuntado en
// localStorage, sin tocar la base de datos. Va en el flujo de la página, no flotando: no tapa nada en el móvil.
const CLAVE = "kuentas_aviso_privacidad_20270101_ia";
const EVENTO = "kuentas:aviso-privacidad-cerrado";
let cerradoEnMemoria = false;

function suscribir(avisar: () => void) {
  window.addEventListener(EVENTO, avisar);
  return () => window.removeEventListener(EVENTO, avisar);
}

function estaCerrado(): boolean {
  if (cerradoEnMemoria) return true;
  try {
    return localStorage.getItem(CLAVE) !== null;
  } catch {
    return false;
  }
}

export default function AvisoPoliticaPrivacidad() {
  // En el servidor se da por cerrado: solo el navegador sabe si ya se cerró.
  const cerrado = useSyncExternalStore(suscribir, estaCerrado, () => true);
  if (cerrado) return null;

  function cerrar() {
    cerradoEnMemoria = true;
    try {
      localStorage.setItem(CLAVE, new Date().toISOString());
    } catch {
      // Sin almacenamiento: queda cerrado hasta recargar la página.
    }
    window.dispatchEvent(new Event(EVENTO));
  }

  return (
    <section
      aria-label="Política de privacidad actualizada"
      className="flex items-start gap-3 border-l-4 border-brand-blue bg-white rounded-md shadow-sm pl-4 pr-2 py-2 mb-6 text-sm text-brand-text leading-relaxed"
    >
      <p className="flex-1 py-1">
        Hemos actualizado la{" "}
        <Link href="/privacidad" className="text-brand-blue underline">política de privacidad</Link>{" "}
        el 1 de enero de 2027: la inteligencia artificial que lee tus tickets y propone la categoría de tus gastos es ahora de
        Anthropic.
      </p>
      <button
        type="button"
        onClick={cerrar}
        aria-label="Cerrar aviso"
        className="shrink-0 p-2 text-brand-muted hover:text-brand-text"
      >
        <X className="w-4 h-4" />
      </button>
    </section>
  );
}
