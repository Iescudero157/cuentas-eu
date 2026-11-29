// Programa de invitaciones de KUENTAS.EU: «un mes gratis por invitado» (29-nov-2026, aprobado por Iván).
//
// Cada usuario tiene un código (public.codigos_invitacion, migración 20261129100000_invitaciones.sql) y un enlace
// app.kuentas.eu/registro?inv=CODIGO, que ve en Ajustes. El alta guarda el código en sus metadatos (signUp
// options.data.inv) y un trigger de la base apunta la invitación sin hacer fallar nunca el alta. El cron diario
// /api/cron/invitaciones premia al padrino con un mes cuando el invitado confirmó su email, puso un NIF propio y emitió
// con VERI*FACTU su primera factura en los 60 días siguientes a su alta: alarga profiles.plan_expires_at (sin tocar
// Stripe ni el TPV) o, si la app trata al padrino como Gratis, le da un mes del plan Autónomo. Como máximo 6 premios
// en 12 meses por padrino; un premio por invitado, NIF y email; nada a cuentas de pago sin caducidad ni a cuentas
// internas o de prueba. Las condiciones públicas están en los términos (apartado 5).
//
// Sin dependencias salvo lib/plan.ts: lo importan la app y los tests de Node (type-stripping), así que solo sintaxis
// borrable.

import { estadoPlan, nuevaCaducidad, sumarUnMes } from "./plan.ts";
import type { DatosPlan, Plan } from "./plan.ts";

export const DIAS_PLAZO_INVITADO = 60;
export const MAX_PREMIOS_12_MESES = 6;
const DIA_MS = 86_400_000;
const RE_CODIGO = /^[A-Z0-9]{6,16}$/;
const CLAVE_SESION = "kuentas_inv";

/** Código tal como llega en el enlace (?inv=) → forma canónica, o null si no parece un código. */
export function normalizarCodigo(valor: string | null | undefined): string | null {
  const v = (valor ?? "").trim().toUpperCase();
  return RE_CODIGO.test(v) ? v : null;
}

/** Enlace de invitación de un código. */
export function enlaceInvitacion(codigo: string, base: string = "https://app.kuentas.eu"): string {
  return `${base.replace(/\/+$/, "")}/registro?inv=${encodeURIComponent(codigo)}`;
}

/** Guarda en la sesión del navegador el código del enlace (?inv=), para el formulario de alta que se elija. */
export function guardarInvitacion(valor: string | null | undefined): void {
  const codigo = normalizarCodigo(valor);
  if (!codigo) return;
  try {
    sessionStorage.setItem(CLAVE_SESION, codigo);
  } catch {
    // Sin almacenamiento de sesión: vale el ?inv= de la URL del formulario.
  }
}

/** Código de invitación para el alta: el de la URL o, si no viene, el guardado al entrar por /registro?inv=. */
export function invitacionDelAlta(valorUrl: string | null | undefined): string | null {
  const deUrl = normalizarCodigo(valorUrl);
  if (deUrl) return deUrl;
  try {
    return normalizarCodigo(sessionStorage.getItem(CLAVE_SESION));
  } catch {
    return null;
  }
}

/** Email canónico para no premiar dos veces a la misma persona: minúsculas, sin «+etiqueta» y, en Gmail, sin puntos. */
export function normalizarEmail(email: string | null | undefined): string {
  const v = (email ?? "").trim().toLowerCase();
  const arroba = v.lastIndexOf("@");
  if (arroba <= 0) return v;
  let local = v.slice(0, arroba).replace(/\+.*$/, "");
  let dominio = v.slice(arroba + 1);
  if (dominio === "googlemail.com") dominio = "gmail.com";
  if (dominio === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${dominio}`;
}

/** Dominios propios (Kuentas, MILBROTES y MERCADONET): sus cuentas son internas o de prueba. */
export const DOMINIOS_INTERNOS: readonly string[] = ["kuentas.eu", "milbrotes.com", "mercadonet.es"];

/**
 * ¿Cuenta interna o de prueba? Las de los dominios propios y las de la lista `extra` (variable de Vercel
 * KUENTAS_INVITACIONES_EXCLUIR: emails o «@dominio», separados por comas).
 */
export function esCuentaExcluida(email: string | null | undefined, extra: string | null | undefined = ""): boolean {
  const e = normalizarEmail(email);
  const dominio = e.includes("@") ? e.slice(e.lastIndexOf("@") + 1) : "";
  if (dominio && DOMINIOS_INTERNOS.includes(dominio)) return true;
  return (extra ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .some((x) => (x.startsWith("@") ? dominio === x.slice(1) : normalizarEmail(x) === e));
}

export interface DatosInvitacion {
  ahora: Date;
  /** Alta del invitado (auth.users.created_at); null si ya no tiene cuenta. */
  altaInvitado: Date | null;
  emailConfirmado: boolean;
  emailInvitado: string | null;
  /** NIF del perfil del invitado, normalizado (sin espacios, puntos ni guiones); "" si no lo tiene. */
  nifInvitado: string;
  nifValido: boolean;
  /** Primera factura del invitado emitida con VERI*FACTU (emitida_at), o null. */
  primeraEmision: Date | null;
  /** Otra cuenta tiene el mismo NIF. */
  nifEnOtraCuenta: boolean;
  /** Ya hubo un premio con ese NIF o con ese email. */
  yaPremiado: boolean;
  /** Plan del padrino; null si ya no tiene cuenta. */
  padrino: DatosPlan | null;
  emailPadrino: string | null;
  /** NIF del padrino, normalizado; "" si no lo tiene. */
  nifPadrino: string;
  /** Premios que ya recibió el padrino en los últimos 12 meses. */
  premiosPadrino12Meses: number;
  /** Lista KUENTAS_INVITACIONES_EXCLUIR. */
  excluir?: string | null;
}

export type MotivoDescarte =
  | "invitado_sin_cuenta"
  | "padrino_sin_cuenta"
  | "cuenta_interna"
  | "padrino_sin_caducidad"
  | "a_uno_mismo"
  | "nif_repetido"
  | "ya_premiado"
  | "tope_anual"
  | "plazo_vencido";

export type Decision =
  | { accion: "premiar" }
  | { accion: "esperar" }
  | { accion: "descartar"; motivo: MotivoDescarte };

/** Fin del plazo del invitado: 60 días desde su alta. */
export function finDelPlazo(alta: Date): Date {
  return new Date(alta.getTime() + DIAS_PLAZO_INVITADO * DIA_MS);
}

/** Qué hacer hoy con una invitación pendiente. */
export function decidirInvitacion(d: DatosInvitacion): Decision {
  if (!d.altaInvitado) return { accion: "descartar", motivo: "invitado_sin_cuenta" };
  if (!d.padrino) return { accion: "descartar", motivo: "padrino_sin_cuenta" };
  if (esCuentaExcluida(d.emailInvitado, d.excluir) || esCuentaExcluida(d.emailPadrino, d.excluir)) {
    return { accion: "descartar", motivo: "cuenta_interna" };
  }
  if (estadoPlan(d.padrino, d.ahora).situacion === "sin_caducidad") {
    return { accion: "descartar", motivo: "padrino_sin_caducidad" };
  }
  const emailInvitado = normalizarEmail(d.emailInvitado);
  if (emailInvitado && emailInvitado === normalizarEmail(d.emailPadrino)) {
    return { accion: "descartar", motivo: "a_uno_mismo" };
  }

  const fin = finDelPlazo(d.altaInvitado);
  const cumple =
    d.emailConfirmado &&
    d.nifInvitado !== "" &&
    d.nifValido &&
    d.primeraEmision !== null &&
    d.primeraEmision.getTime() <= fin.getTime();
  if (!cumple) {
    return d.ahora.getTime() > fin.getTime()
      ? { accion: "descartar", motivo: "plazo_vencido" }
      : { accion: "esperar" };
  }
  if (d.nifPadrino !== "" && d.nifInvitado === d.nifPadrino) return { accion: "descartar", motivo: "a_uno_mismo" };
  if (d.nifEnOtraCuenta) return { accion: "descartar", motivo: "nif_repetido" };
  if (d.yaPremiado) return { accion: "descartar", motivo: "ya_premiado" };
  if (d.premiosPadrino12Meses >= MAX_PREMIOS_12_MESES) return { accion: "descartar", motivo: "tope_anual" };
  return { accion: "premiar" };
}

export interface Premio {
  plan: Plan;
  caducidad: Date;
}

/**
 * Mes que gana el padrino: se suma a la caducidad de su plan de pago (vigente o en sus días de gracia) o, si la app le
 * trata como Gratis, es un mes del plan Autónomo desde hoy. null para las cuentas de pago sin caducidad.
 */
export function premioPadrino(padrino: DatosPlan, ahora: Date = new Date()): Premio | null {
  const e = estadoPlan(padrino, ahora);
  if (e.situacion === "sin_caducidad") return null;
  if (e.efectivo === "gratis") return { plan: "autonomo", caducidad: sumarUnMes(ahora) };
  return { plan: e.contratado, caducidad: nuevaCaducidad(padrino.plan_expires_at, ahora) };
}
