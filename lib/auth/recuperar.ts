// Recuperar la contraseña (1-ene-2027). El correo de Supabase vuelve a /login?reset=1 con un código de un solo uso que
// solo vale en el navegador donde se pidió (PKCE). Hasta ese día la pantalla no usaba el código ni dejaba poner la
// contraseña nueva: quien la olvidaba se quedaba fuera de su cuenta.
// Sin dependencias de React ni de Supabase: lo usan la pantalla y los tests de Node (type-stripping), así que solo
// sintaxis borrable.

/** La misma que pide el registro. */
export const MINIMO_CONTRASENA = 8;

/** Lo que se enseña a quien llega a /login?reset=1. */
export type EstadoEnlace = "comprobando" | "valido" | "caducado" | "otro-navegador" | "sin-enlace";

/** Con qué se ha vuelto del correo, una vez que la librería ha mirado la dirección. */
export function estadoDelEnlace(o: { error: unknown; haySesion: boolean; traeCodigo: boolean }): Exclude<EstadoEnlace, "comprobando"> {
  if (o.error) return "caducado";
  if (o.haySesion) return "valido";
  return o.traeCodigo ? "otro-navegador" : "sin-enlace";
}

/** La sesión ya no vale, o es demasiado antigua para cambiar la contraseña con ella: hay que pedir otro enlace. */
export function faltaSesion(error: { name?: string; code?: string }): boolean {
  return (
    error.name === "AuthSessionMissingError" ||
    ["session_not_found", "session_expired", "bad_jwt", "no_authorization", "user_not_found", "reauthentication_needed"].includes(error.code ?? "")
  );
}

/** Por qué no se ha guardado la contraseña nueva. */
export function avisoAlGuardar(codigo: string | undefined): string {
  switch (codigo) {
    case "same_password":
      return "Esa es la contraseña que ya tenías. Escribe otra distinta, o entra con ella.";
    case "weak_password":
      return "La contraseña es demasiado débil. Usa al menos 8 caracteres con letras y números.";
    case "over_request_rate_limit":
      return "Demasiados intentos seguidos. Espera un minuto y vuelve a probar.";
    default:
      return "No hemos podido guardar la contraseña. Inténtalo de nuevo.";
  }
}

/** Por qué no ha salido el correo con el enlace. */
export function avisoAlPedir(codigo: string | undefined): string {
  switch (codigo) {
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Acabas de pedir un enlace. Espera un minuto antes de pedir otro.";
    case "email_address_invalid":
    case "validation_failed":
      return "Ese email no es válido. Revísalo.";
    default:
      return "No hemos podido enviar el correo. Inténtalo de nuevo en unos minutos.";
  }
}
