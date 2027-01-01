// Sesión de Supabase en el navegador (4-dic-2026): escuchar sus cambios y cerrarla sin que la pestaña se cuelgue.
//
// supabase-js ejecuta los avisos de onAuthStateChange con su candado de sesión cogido y espera a que terminen. Si un
// aviso espera a otra llamada del mismo cliente (una consulta, getSession...), esa llamada espera al candado y el
// candado espera al aviso: se quedan colgadas las dos, y con ellas todo lo que se pida después en esa pestaña
// (getSession, las consultas desde el navegador y signOut). La librería lo advierte en
// GoTrueClient.onAuthStateChange: «You can easily create a dead-lock by using await on a call to another method of
// the Supabase library». Así fallaban el 4-dic-2026 «Cerrar sesión» (no hacía nada) y Ajustes (el perfil no llegaba:
// campos vacíos y «Plan Gratis»), mientras las rutas /api del servidor seguían bien.
//
// Regla: el aviso solo actualiza el estado local; cualquier llamada a Supabase va después, fuera del aviso.
// Sin dependencias de React: lo usan lib/hooks/useAuth.tsx y los tests de Node (type-stripping), así que solo
// sintaxis borrable.

import type { AuthChangeEvent, Session } from "@supabase/supabase-js";

/** Lo que se usa del cliente de Supabase: un cliente real o, en las pruebas, uno simulado. */
export interface ClienteSesion {
  auth: {
    onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void): {
      data: { subscription: { unsubscribe(): void } };
    };
    signOut(): Promise<{ error: unknown }>;
  };
}

/** ¿Se está viendo la demo? La abre el visitante: con el botón (cookie) o con un enlace (?demo=1). */
export function esDemoAbierta(cookies: string, busqueda: string): boolean {
  return /(?:^|;\s*)kuentas_demo=1(?:;|$)/.test(cookies) || new URLSearchParams(busqueda).get("demo") === "1";
}

/** Una web que no existe (RFC 6761): solo sirve para leer el destino como lo leerá el navegador. */
const WEB_DE_REFERENCIA = "https://kuentas.invalid";

/**
 * A dónde se va tras entrar: solo a una página de la aplicación, nunca a otra web que venga en el enlace.
 * El navegador quita los tabuladores y los saltos de línea de una dirección y lee «\» como «/»: para él,
 * «/<tabulador>/otra.web» es «//otra.web», otra web. Por eso el destino se lee igual que lo leerá router.push y se
 * devuelve ya leído: lo que se comprueba es lo que se usa.
 */
export function destinoTrasEntrar(redirect: string | null): string {
  if (!redirect || !redirect.startsWith("/")) return "/dashboard";
  let destino: URL;
  try {
    destino = new URL(redirect, WEB_DE_REFERENCIA);
  } catch {
    return "/dashboard";
  }
  if (destino.origin !== WEB_DE_REFERENCIA || destino.pathname.startsWith("//")) return "/dashboard";
  return destino.pathname + destino.search + destino.hash;
}

/**
 * Escucha los cambios de sesión sin llamar a Supabase dentro del aviso.
 * - alCambiar recibe la sesión nueva en el momento: solo para estado local (nada de await ni de llamadas a Supabase).
 * - cargarPerfil se llama después, fuera del aviso (cuando la librería ya ha soltado el candado), si hay usuario.
 * Devuelve la función que deja de escuchar.
 */
export function escucharSesion(
  cliente: ClienteSesion,
  alCambiar: (session: Session | null, event: AuthChangeEvent) => void,
  cargarPerfil: (userId: string) => unknown,
): () => void {
  let activa = true;
  const {
    data: { subscription },
  } = cliente.auth.onAuthStateChange((event, session) => {
    // Síncrono a propósito (ver la cabecera): este aviso no puede esperar a nada de Supabase.
    alCambiar(session, event);
    const userId = session?.user?.id;
    if (!userId) return;
    setTimeout(async () => {
      if (!activa) return;
      try {
        await cargarPerfil(userId);
      } catch {
        // Sin perfil por ahora: se vuelve a pedir en el siguiente cambio de sesión o con refreshProfile.
      }
    }, 0);
  });
  return () => {
    activa = false;
    subscription.unsubscribe();
  };
}

/** Cookies de sesión de @supabase/ssr: sb-<proyecto>-auth-token, sus trozos (.0, .1...) y su code-verifier. */
const COOKIE_DE_SESION = /^sb-.+-auth-token(?:-code-verifier)?(?:\.\d+)?$/;

/** Borra de este navegador las cookies de sesión de Supabase. Devuelve los nombres borrados. */
export function borrarCookiesDeSesion(doc: { cookie: string }): string[] {
  const borradas: string[] = [];
  for (const trozo of doc.cookie.split(";")) {
    const nombre = trozo.split("=")[0].trim();
    if (COOKIE_DE_SESION.test(nombre)) {
      doc.cookie = `${nombre}=; path=/; max-age=0`;
      borradas.push(nombre);
    }
  }
  return borradas;
}

/** Lo que se espera a signOut antes de quitar la sesión a mano. */
export const ESPERA_CIERRE_MS = 5000;

/**
 * Cierra la sesión con signOut (revoca la sesión en Supabase y borra la de este navegador). Si signOut falla o no
 * contesta en esperaMs, borra a mano las cookies de sesión de este navegador: así «Cerrar sesión» siempre la quita
 * de aquí. Devuelve true si signOut terminó bien.
 */
export async function cerrarSesion(
  cliente: ClienteSesion,
  opciones: { esperaMs?: number; doc?: { cookie: string } } = {},
): Promise<boolean> {
  const esperaMs = opciones.esperaMs ?? ESPERA_CIERRE_MS;
  const doc = opciones.doc ?? (typeof document === "undefined" ? undefined : document);
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let ok = false;
  try {
    const resultado = await Promise.race([
      cliente.auth.signOut(),
      new Promise<null>((resolver) => {
        temporizador = setTimeout(() => resolver(null), esperaMs);
      }),
    ]);
    ok = resultado !== null && !resultado.error;
  } catch {
    ok = false;
  } finally {
    clearTimeout(temporizador);
  }
  if (!ok && doc) borrarCookiesDeSesion(doc);
  return ok;
}
