// Desde mayo de 2026 la app cargaba la etiqueta de Google Ads sin permiso (LSSI, art. 22.2). Ya no la
// carga, pero su cookie dura 90 días: se borra en la siguiente visita. También la respuesta al antiguo aviso de
// cookies, que ya no hace falta: la app solo usa cookies técnicas (app/privacidad/page.tsx, apartado 9).

type ConAlmacen = { localStorage: { removeItem(clave: string): void } };

export function borrarRastroAds(doc: { cookie: string }, ventana: ConAlmacen): void {
  // _gcl_au la tiene todo el que entró; quien llegó desde un anuncio trae además _gcl_aw, _gcl_gs y parecidas.
  const nombres = new Set(["_gcl_au"]);
  for (const par of String(doc.cookie || "").split(";")) {
    const nombre = par.split("=")[0].trim();
    if (/^_(gcl|gac)_/.test(nombre)) nombres.add(nombre);
  }
  for (const nombre of nombres) {
    for (const dominio of ["", "; domain=.kuentas.eu"]) {
      doc.cookie = `${nombre}=; path=/; max-age=0${dominio}`;
    }
  }
  try {
    ventana.localStorage.removeItem("_gcl_ls");
    ventana.localStorage.removeItem("kuentas_cookie_consent");
  } catch {
    // Sin almacenamiento no hay nada que borrar.
  }
}
