// Boletín de Kuentas: casilla OPCIONAL del registro (D6 del plan de email mensual de MILBROTES, 29-nov-2026).
// El alta va por el worker ivanescudero-leadmagnet v4 con DOBLE CONFIRMACIÓN: Brevo manda el correo «Confirma tu
// suscripción a Kuentas» (plantilla 241) y el contacto solo entra en la lista 129 «Kuentas · boletín
// (consentimiento)», con CONSENT_RGPD=true, CONSENT_FECHA y CONSENT_TEXTO, cuando pulsa el enlace.
// No bloquea el registro: si falla, la cuenta se crea igual.

const WORKER = "https://ivanescudero-leadmagnet.mercadonet.workers.dev/";
const LISTA_BOLETIN = 129;

export const BOLETIN_TEXTO =
  "Quiero recibir el boletín de Kuentas (novedades de facturación y VERI*FACTU, como mucho uno al mes). " +
  "Te pediremos que lo confirmes por correo y podrás darte de baja cuando quieras.";

export function apuntarBoletin(email: string, nombre: string, origen: string): void {
  try {
    fetch(WORKER, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        nombre,
        site: "kuentas.eu",
        brevo_list: LISTA_BOLETIN,
        nicho: "kuentas-boletin",
        subid: "kuentas-app-" + origen,
        magnet: "Boletín de Kuentas",
        consent_rgpd: "yes",
        consent_text: ("Registro en app.kuentas.eu: " + BOLETIN_TEXTO).slice(0, 240),
        source: "app.kuentas.eu:" + origen,
        lead_magnet_url: window.location.href.slice(0, 300),
      }),
    }).catch(() => { /* no bloquea el registro */ });
  } catch { /* no bloquea el registro */ }
}
