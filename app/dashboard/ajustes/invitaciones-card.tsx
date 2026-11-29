"use client";

import { useEffect, useState } from "react";
import { Gift, Copy, Check } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { DIAS_PLAZO_INVITADO, MAX_PREMIOS_12_MESES, enlaceInvitacion } from "@/lib/invitaciones";

// Programa de invitaciones (29-nov-2026): el enlace personal del usuario. La base crea el código la primera vez que se
// pide (mi_codigo_invitacion, migración 20261129100000_invitaciones.sql); sin la migración, la tarjeta no aparece.
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://app.kuentas.eu";

export default function InvitacionesCard() {
  const [codigo, setCodigo] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    let activo = true;
    createClient()
      .rpc("mi_codigo_invitacion")
      .then(({ data, error }) => {
        if (activo && !error && typeof data === "string" && data) setCodigo(data);
      });
    return () => {
      activo = false;
    };
  }, []);

  if (!codigo) return null;
  const enlace = enlaceInvitacion(codigo, APP_URL);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(enlace);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Sin permiso para el portapapeles: el enlace se puede copiar a mano del recuadro.
    }
  }

  return (
    <div className="bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
      <div className="flex items-center gap-2 mb-2">
        <Gift className="w-5 h-5 text-brand-blue" />
        <h3 className="font-semibold text-brand-text">Invita y gana meses gratis</h3>
      </div>
      <p className="text-sm text-brand-muted mb-4">
        Por cada persona que se registre con tu enlace, confirme su email, ponga su NIF y emita con VERI*FACTU su
        primera factura en {DIAS_PLAZO_INVITADO} días, te regalamos un mes: se suma a tu plan de pago o, si estás en
        Gratis, es un mes del plan Autónomo. Hasta {MAX_PREMIOS_12_MESES} meses al año.{" "}
        <a href="/terminos" className="text-brand-blue hover:underline">
          Condiciones
        </a>
        .
      </p>
      <div className="flex gap-2">
        <input
          readOnly
          value={enlace}
          aria-label="Tu enlace de invitación"
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 min-w-0 px-3 py-2 text-sm border border-brand-border rounded-lg bg-brand-gray text-brand-text"
        />
        <button
          type="button"
          onClick={copiar}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg bg-brand-blue text-white hover:opacity-90 transition"
        >
          {copiado ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          {copiado ? "Copiado" : "Copiar"}
        </button>
      </div>
    </div>
  );
}
