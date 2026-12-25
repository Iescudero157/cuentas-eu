// Boletín de Kuentas: casilla OPCIONAL del registro (D6 del plan de email mensual de MILBROTES, 29-nov-2026).
// El alta va por el worker ivanescudero-leadmagnet v4 con DOBLE CONFIRMACIÓN: Brevo manda el correo «Confirma tu
// suscripción a Kuentas» (plantilla 241) y el contacto solo entra en la lista 129 «Kuentas · boletín
// (consentimiento)», con CONSENT_RGPD=true, CONSENT_FECHA y CONSENT_TEXTO, cuando pulsa el enlace.
// No bloquea el registro: si falla, la cuenta se crea igual.

// Por iavoz.pro y no por *.workers.dev: las operadoras cortan esa dirección durante los partidos de LaLiga (13-dic-2026).
const WORKER = "https://ivanescudero-leadmagnet.iavoz.pro/";
const LISTA_BOLETIN = 129;

export const BOLETIN_TEXTO =
  "Quiero recibir el boletín de Kuentas (novedades de facturación y VERI*FACTU, como mucho uno al mes). " +
  "Te pediremos que lo confirmes por correo y podrás darte de baja cuando quieras.";

// Consentimiento único de empresas (29-nov-2026): casilla APARTE; lista 132 «MILBROTES para empresas
// (consentimiento)» con CONSENT_EMPRESAS. Va en la misma confirmación que el boletín si se marcan las dos.
export const EMPRESAS_TEXTO =
  "Quiero recibir de MILBROTES, S.L. novedades de sus herramientas para empresas (Kuentas, OFIZIO, IAVoz, " +
  "Camiseta.Studio y MILBROTES). Como mucho un correo al mes de cada una; puedo darme de baja en cada correo.";

export function apuntarBoletin(email: string, nombre: string, origen: string,
                               opciones: { boletin: boolean; empresas: boolean } = { boletin: true, empresas: false }): void {
  if (!opciones.boletin && !opciones.empresas) return;
  try {
    fetch(WORKER, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        nombre,
        site: "kuentas.eu",
        ...(opciones.boletin ? { brevo_list: LISTA_BOLETIN } : {}),
        nicho: "kuentas-boletin",
        subid: "kuentas-app-" + origen,
        magnet: "Boletín de Kuentas",
        consent_rgpd: opciones.boletin ? "yes" : "no",
        consent_text: opciones.boletin ? ("Registro en app.kuentas.eu: " + BOLETIN_TEXTO).slice(0, 240) : "",
        consent_empresas: opciones.empresas,
        empresas_text: opciones.empresas ? ("Registro en app.kuentas.eu: " + EMPRESAS_TEXTO).slice(0, 240) : "",
        source: "app.kuentas.eu:" + origen,
        lead_magnet_url: window.location.href.slice(0, 300),
      }),
    }).catch(() => { /* no bloquea el registro */ });
  } catch { /* no bloquea el registro */ }
}
