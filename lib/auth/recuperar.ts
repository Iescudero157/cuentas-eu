// Recuperar la contraseña (1-ene-2027). El correo de Supabase vuelve a /login?reset=1 con un código de un solo uso que
// solo vale en el navegador donde se pidió (PKCE). Hasta ese día la pantalla no usaba el código ni dejaba poner la
// contraseña nueva: quien la olvidaba se quedaba fuera de su cuenta.
// Sin dependencias de React ni de Supabase: lo usan la pantalla y los tests de Node (type-stripping), así que solo
// sintaxis borrable.

/** La misma que pide el registro. */
export const MINIMO_CONTRASENA = 8;

/** Lo que se enseña a quien llega a /login?reset=1. */
export type EstadoEnlace = "comprobando" | "valido" | "caducado" | "otro-navegador" | "sin-enlace";

/** Dónde apunta el navegador el enlace que le ha abierto una sesión: su código, ya gastado, y de quién es. */
export const ENLACE_CANJEADO = "kuentas_enlace_canjeado";

/** Lo que se apunta: con ese código, este navegador abrió la sesión de ese usuario. */
export function marcaDelEnlace(codigo: string, usuario: string): string {
  return `${codigo} ${usuario}`;
}

/**
 * ¿Se ha quedado el código en la dirección sin canjear? La librería solo lo canjea (y lo quita) si este navegador guarda
 * lo que se creó al pedir el correo: no lo guarda otro navegador, ni este si después se ha entrado, salido o pedido
 * otro enlace. Un código sin canjear no dice de qué cuenta es, así que la sesión que haya abierta puede ser de otra:
 * solo vale si es el mismo código con el que este navegador abrió esa misma sesión (el enlace pulsado dos veces).
 */
export function enlaceSinCanjear(o: { queda: string | null; usuario: string | null; apuntado: string | null }): boolean {
  if (!o.queda) return false;
  return !(o.usuario && o.apuntado === marcaDelEnlace(o.queda, o.usuario));
}

/** Con qué se ha vuelto del correo, una vez que la librería ha mirado la dirección. */
export function estadoDelEnlace(o: { error: unknown; haySesion: boolean; sinCanjear: boolean }): Exclude<EstadoEnlace, "comprobando"> {
  if (o.error) return "caducado";
  // Antes que la sesión: con el enlace de una cuenta no se cambia la contraseña de otra que esté abierta.
  if (o.sinCanjear) return "otro-navegador";
  return o.haySesion ? "valido" : "sin-enlace";
}

/** Con estos errores la sesión ya no vale, o Supabase no deja cambiar la contraseña con ella (es antigua, o no viene de un enlace y pide la actual). */
const SIN_SESION = [
  "session_not_found",
  "session_expired",
  "refresh_token_not_found",
  "refresh_token_already_used",
  "bad_jwt",
  "no_authorization",
  "user_not_found",
  "reauthentication_needed",
  "current_password_required",
];

/** La sesión ya no vale para cambiar la contraseña: hay que pedir otro enlace. */
export function faltaSesion(error: { name?: string; code?: string }): boolean {
  return error.name === "AuthSessionMissingError" || SIN_SESION.includes(error.code ?? "");
}

/**
 * Lo que Supabase hace esperar, por defecto, entre dos correos a la misma cuenta. Pedir otro antes no manda nada y
 * además deja sin valor el que ya va de camino (el servidor cambia el reto y la librería borra lo guardado).
 */
export const ESPERA_ENTRE_CORREOS_MS = 60_000;

/** ¿Se acaba de pedir, desde esta misma página, un enlace para ese email? Entonces no se pide otro todavía. */
export function pedidoHaceNada(ultimo: { email: string; cuando: number }, email: string, ahora: number): boolean {
  return ultimo.email === email.trim().toLowerCase() && ahora - ultimo.cuando < ESPERA_ENTRE_CORREOS_MS;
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
