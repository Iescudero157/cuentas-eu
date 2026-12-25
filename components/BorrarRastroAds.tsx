"use client";

import { useEffect } from "react";
import { borrarRastroAds } from "@/lib/rastro-ads";

/** Quita de este navegador lo que dejó la etiqueta de Google Ads. Se puede retirar a partir de abril de 2027. */
export default function BorrarRastroAds() {
  useEffect(() => {
    borrarRastroAds(document, window);
  }, []);
  return null;
}
