"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, Loader2, ArrowLeft, Sparkles, Zap, Building2, Star, ShieldCheck, Lock } from "lucide-react";
import { PASARELA_COBRO } from "@/lib/pasarela";
import { rebajaVigente } from "@/lib/plan";

// Pasarela de cobro (interruptor en lib/pasarela.ts): Stripe Checkout desde el 13-nov-2026; antes, el TPV de BBVA.
const CON_STRIPE = PASARELA_COBRO === "stripe";

const plans = [
  {
    id: "gratis",
    name: "Gratis",
    price: "0",
    desc: "Para probar sin compromiso",
    icon: Star,
    color: "text-brand-muted",
    features: [
      "Dashboard financiero básico",
      "Hasta 5 facturas/mes",
      "Facturación VERI*FACTU: QR y envío a la AEAT (se activa a petición)",
      "🤖 La IA propone la categoría de cada gasto",
      "📊 Estimación IRPF e IVA en tiempo real",
      "Resumen mensual de ingresos/gastos",
      "Plazos fiscales en pantalla (303, 130, 100)",
      "📥 Importación del CSV de tu banco",
      "📧 Envío de facturas por email",
      "📤 Exportación de facturas, ingresos y gastos en CSV",
      "App web y móvil",
    ],
    unavailable: [
      "Escaneo OCR de facturas y tickets",
      "Previsión de caja",
    ],
    cta: "Empezar gratis",
    highlighted: false,
    href: "/registro",
  },
  {
    id: "autonomo",
    name: "Autónomo",
    price: "9,99",
    desc: "Todo lo que necesita un autónomo",
    icon: Zap,
    color: "text-brand-blue",
    features: [
      "Todo lo del plan Gratis",
      "Facturas ilimitadas",
      "🔍 Escaneo OCR de facturas y tickets con IA",
      "📄 PDF de tus facturas sin el pie de Kuentas",
      "Soporte prioritario",
    ],
    cta: "Suscribirme ahora",
    highlighted: true,
    href: null,
  },
  {
    id: "creator",
    name: "Creator",
    price: "19,99",
    desc: "Con previsión de caja",
    icon: Sparkles,
    color: "text-purple-600",
    features: [
      "Todo de Autónomo",
      "📈 Previsión de caja a 3 meses, con tres escenarios (hasta el 31 de enero de 2027, abierta en todos los planes)",
    ],
    cta: "Suscribirme ahora",
    highlighted: false,
    href: null,
  },
  {
    id: "business",
    name: "Business",
    price: "29,99",
    desc: "Para empresas y pymes",
    icon: Building2,
    color: "text-brand-success",
    features: [
      "Todo de Creator",
      "📒 Exportación a ClassicConta (AIG)",
      "Soporte por email",
    ],
    cta: "Contactar ventas",
    highlighted: false,
    href: "mailto:info@milbrotes.com?subject=Plan Business KUENTAS.EU",
  },
];

export default function PreciosPage() {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const redsysFormRef = useRef<HTMLFormElement>(null);
  const [redsysParams, setRedsysParams] = useState<{
    url: string; sig: string; params: string; sigVer: string;
  } | null>(null);

  // Rebaja de Black Friday (26 a 29-nov-2026; la ventana está en lib/plan.ts). Se decide en el navegador, después
  // de pintar, para que el HTML generado al compilar no la lleve dentro: fuera de plazo no aparece nada.
  const [enRebaja, setEnRebaja] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setEnRebaja(rebajaVigente()), 0);
    return () => clearTimeout(id);
  }, []);

  // Si se vuelve atrás desde la página de pago, el navegador puede restaurar esta tal cual (bfcache): sin esto, el
  // botón se quedaría en «Redirigiendo...».
  useEffect(() => {
    const alVolver = (e: PageTransitionEvent) => { if (e.persisted) setLoading(null); };
    window.addEventListener("pageshow", alVolver);
    return () => window.removeEventListener("pageshow", alVolver);
  }, []);

  async function handleCheckout(planId: string) {
    setLoading(planId);
    let redirigiendo = false;
    try {
      if (CON_STRIPE) {
        // Stripe Checkout: pago único de un mes (sin suscripción ni cargo automático).
        const res = await fetch("/api/stripe/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan: planId, origen: "precios" }),
        });
        const data = await res.json().catch(() => ({}));

        if (res.status === 401) { router.push(`/registro?plan=${planId}`); return; }
        if (!res.ok || !data.url) throw new Error(data.error ?? "No se pudo iniciar el pago. Inténtalo de nuevo.");

        redirigiendo = true;
        window.location.href = data.url;
        return;
      }

      const res  = await fetch("/api/redsys/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planId }),
      });
      const data = await res.json();

      if (res.status === 401) { router.push(`/registro?plan=${planId}`); return; }
      if (!res.ok) throw new Error(data.error ?? "Error TPV BBVA");

      setRedsysParams({
        url:    data.redsysUrl,
        sig:    data.Ds_Signature,
        params: data.Ds_MerchantParameters,
        sigVer: data.Ds_SignatureVersion,
      });
      // Pequeño delay para que React renderice el form oculto antes del submit
      setTimeout(() => redsysFormRef.current?.submit(), 100);
    } catch (err) {
      console.error("Checkout error:", err);
      const msg = err instanceof Error ? err.message : "No se pudo iniciar el pago. Inténtalo de nuevo.";
      alert(msg);
    } finally {
      if (!redirigiendo) setLoading(null);
    }
  }

  return (
    <div className="min-h-screen bg-brand-gray">
      {/* Formulario oculto de Redsys — se auto-envía al TPV BBVA */}
      {redsysParams && (
        <form
          ref={redsysFormRef}
          method="POST"
          action={redsysParams.url}
          style={{ display: "none" }}
        >
          <input name="Ds_SignatureVersion"   value={redsysParams.sigVer} readOnly />
          <input name="Ds_MerchantParameters" value={redsysParams.params} readOnly />
          <input name="Ds_Signature"          value={redsysParams.sig}    readOnly />
        </form>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-28">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-brand-muted hover:text-brand-blue transition mb-10"
        >
          <ArrowLeft className="w-4 h-4" /> Volver
        </Link>

        {/* Cabecera */}
        <div className="text-center mb-14">
          <h1 className="text-4xl font-extrabold text-brand-text">
            Planes simples, sin sorpresas
          </h1>
          <p className="mt-3 text-lg text-brand-muted">
            Empieza gratis, con la estimación de tu IVA e IRPF incluida. Cancela cuando quieras.
          </p>
          <div className="mt-4 mx-auto flex w-fit items-center gap-2 bg-brand-blue/10 text-brand-blue px-4 py-2 rounded-full text-sm font-medium">
            <Sparkles className="w-4 h-4 shrink-0" />
            IA gratis: propone la categoría de cada gasto. Desde el plan Autónomo: lee tus tickets y facturas
          </div>

          {/* Sello de seguridad de la pasarela de pago */}
          <div className="mt-5 inline-flex items-center gap-3 bg-white border border-brand-border px-5 py-3 rounded-xl shadow-sm">
            <Lock className="w-4 h-4 text-brand-blue shrink-0" />
            {CON_STRIPE ? (
              <span className="text-sm text-brand-muted">
                Pago seguro a través de{" "}
                <span className="font-semibold text-brand-text">Stripe</span>
                {" "}· Visa · Mastercard · Amex
              </span>
            ) : (
              <span className="text-sm text-brand-muted">
                Pago seguro a través del{" "}
                <span className="font-semibold text-brand-text">TPV Virtual BBVA</span>
                {" "}(Redsys SHA-256) · Visa · Mastercard · Amex
              </span>
            )}
            <ShieldCheck className="w-4 h-4 text-brand-success shrink-0" />
          </div>
        </div>

        {enRebaja && (
          <div className="mb-10 mx-auto max-w-3xl rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-brand-text text-center">
            <strong>Black Friday, del 26 al 29 de noviembre:</strong> el mes que pagues estos días cuesta un 30 % menos.
            Autónomo, 6,99 € (precio de los últimos 30 días: 9,99 €); Creator, 13,99 € (19,99 €); Business, 20,99 €
            (29,99 €). El descuento se aplica solo en la página de pago. Los meses siguientes se pagan al precio habitual.
          </div>
        )}

        {/* Tarjetas de planes */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {plans.map((plan) => {
            const IconComp = plan.icon;
            return (
              <div
                key={plan.id}
                id={plan.id}
                className={`scroll-mt-8 rounded-2xl p-8 border-2 bg-white transition relative flex flex-col ${
                  plan.highlighted
                    ? "border-brand-blue shadow-xl shadow-brand-blue/10"
                    : "border-brand-border hover:border-brand-blue/30"
                }`}
              >
                {plan.highlighted && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-brand-blue text-white text-xs font-bold px-4 py-1 rounded-full whitespace-nowrap">
                    RECOMENDADO
                  </div>
                )}

                <div className="flex items-center gap-2 mb-2">
                  <IconComp className={`w-5 h-5 ${plan.color}`} />
                  <h3 className="text-lg font-bold text-brand-text">{plan.name}</h3>
                </div>
                <p className="text-sm text-brand-muted mb-4">{plan.desc}</p>

                <div className="mb-6">
                  <span className="text-4xl font-extrabold text-brand-text">{plan.price}</span>
                  <span className="text-brand-muted ml-1">EUR/mes</span>
                </div>

                <ul className="space-y-2.5 mb-6 flex-1">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2 text-sm text-brand-text">
                      <Check className="w-4 h-4 text-brand-success mt-0.5 shrink-0" />
                      {f}
                    </li>
                  ))}
                  {"unavailable" in plan && plan.unavailable?.map((f) => (
                    <li key={f} className="flex items-start gap-2 text-sm text-brand-muted line-through opacity-50">
                      <span className="w-4 h-4 shrink-0 text-center leading-none mt-0.5">✕</span>
                      {f}
                    </li>
                  ))}
                </ul>

                {/* CTA */}
                {plan.href ? (
                  <a
                    href={plan.href}
                    className={`block text-center py-2.5 rounded-lg font-semibold text-sm transition ${
                      plan.highlighted
                        ? "bg-brand-blue text-white hover:opacity-90"
                        : "bg-brand-gray text-brand-text hover:bg-brand-blue/10"
                    }`}
                  >
                    {plan.cta}
                  </a>
                ) : plan.id === "gratis" ? (
                  <Link
                    href="/registro"
                    className="block text-center py-2.5 rounded-lg font-semibold text-sm bg-brand-gray text-brand-text hover:bg-brand-blue/10 transition"
                  >
                    {plan.cta}
                  </Link>
                ) : (
                  <button
                    onClick={() => handleCheckout(plan.id)}
                    disabled={loading === plan.id}
                    className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-lg font-semibold text-sm transition disabled:opacity-60 ${
                      plan.highlighted
                        ? "bg-brand-blue text-white hover:opacity-90"
                        : "bg-brand-gray text-brand-text hover:bg-brand-blue/10"
                    }`}
                  >
                    {loading === plan.id ? (
                      <><Loader2 className="w-4 h-4 animate-spin" /> {CON_STRIPE ? "Redirigiendo al pago seguro..." : "Redirigiendo al banco..."}</>
                    ) : (
                      plan.cta
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Pie de página */}
        <div className="mt-10 text-center space-y-2">
          <p className="text-sm text-brand-muted">
            Pago procesado por {CON_STRIPE ? "Stripe" : "el TPV Virtual BBVA (Redsys)"} · Cifrado SSL 256 bits · Factura en EUR · IVA incluido
          </p>
          <p className="text-sm text-brand-muted">
            <a href="mailto:info@milbrotes.com" className="text-brand-blue hover:underline">
              Contactar soporte
            </a>
            {" · "}
            <Link href="/privacidad" className="text-brand-blue hover:underline">
              Política de privacidad
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
