"use client";

import { useSyncExternalStore } from "react";
import {
  anoCifraNegocios,
  dependeDeCifraNegocios,
  esTramoCifraNegocios,
  type TramoCifraNegocios,
} from "@/lib/tax-calculator";

// Lo que el usuario dice de su cifra de negocios para el porcentaje del 130 (desde 2027). Se guarda el tramo, no el
// importe, y solo en este navegador: en otro habrá que volver a indicarlo y, mientras, se calcula con el 20 %.
const EVENTO = "kuentas:tramo-cifra";
const enMemoria = new Map<string, TramoCifraNegocios>();
const clave = (usuarioId: string | undefined, year: number) =>
  `kuentas_cifra_negocios_${usuarioId ?? "demo"}_${anoCifraNegocios(year)}`;

function suscribir(avisar: () => void) {
  window.addEventListener(EVENTO, avisar);
  window.addEventListener("storage", avisar);
  return () => {
    window.removeEventListener(EVENTO, avisar);
    window.removeEventListener("storage", avisar);
  };
}

function leer(k: string): TramoCifraNegocios | null {
  try {
    const guardado = localStorage.getItem(k);
    if (esTramoCifraNegocios(guardado)) return guardado;
  } catch {
    // Sin almacenamiento: vale lo de esta visita.
  }
  return enMemoria.get(k) ?? null;
}

/** El tramo indicado para el 130 de ese año; `null` si no se ha indicado o si ese año no hace falta. */
export function useTramoCifra(usuarioId: string | undefined, year: number): TramoCifraNegocios | null {
  const k = clave(usuarioId, year);
  return useSyncExternalStore(suscribir, () => (dependeDeCifraNegocios(year) ? leer(k) : null), () => null);
}

export function guardarTramoCifra(usuarioId: string | undefined, year: number, tramo: TramoCifraNegocios) {
  const k = clave(usuarioId, year);
  enMemoria.set(k, tramo);
  try {
    localStorage.setItem(k, tramo);
  } catch {
    // Sin almacenamiento: vale hasta recargar la página.
  }
  window.dispatchEvent(new Event(EVENTO));
}
