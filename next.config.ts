import type { NextConfig } from "next";

// Las guías de 2025 del blog de la app llevan, con un 301, a la guía al día de kuentas.eu que trata lo mismo
// (S295, 1-ene-2027: cero clics en Google y en Bing en 90 días). Los ficheros de app/blog ya no se sirven: la
// redirección va antes. Destinos sin www, que es la dirección que responde sin otro salto.
const WEB_BLOG = "https://kuentas.eu/blog/";
const BLOG_RETIRADO: Record<string, string> = {
  "/blog": "",
  "/blog/modelo-303-autonomos-guia-completa": "modelo-303-iva-paso-a-paso-2026.html",
  "/blog/modelo-303-iva-trimestral-guia": "modelo-303-iva-paso-a-paso-2026.html",
  "/blog/gastos-deducibles-autonomo-lista-completa": "gastos-deducibles-autonomos-2026/",
  "/blog/gastos-deducibles-autonomos-lista-completa": "gastos-deducibles-autonomos-2026/",
  "/blog/como-hacer-factura-correcta-espana": "como-hacer-factura-autonomo.html",
  "/blog/como-hacer-factura-autonomo-espana": "como-hacer-factura-autonomo.html",
  "/blog/mejor-software-facturacion-autonomos-2025": "alternativas-a-holded-vs-billin-vs-quipu-comparativa-factura.html",
};

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  async redirects() {
    return Object.entries(BLOG_RETIRADO).map(([source, guia]) => ({
      source,
      destination: WEB_BLOG + guia,
      statusCode: 301 as const,
    }));
  },
  // V24 · Cabeceras de seguridad globales. CSP queda pendiente a propósito
  // (exige inventariar inline scripts/styles de Next; ver docs/verifactu/SEGURIDAD.md).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
