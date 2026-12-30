// Factura rectificativa pedida desde el PC de la empresa (Iván, 30-dic-2026), sin entrar en app.kuentas.eu.
//
// Lógica pura, sin red ni base de datos, para poder probarla: validación de la petición y comprobación del total.
// La usa app/api/tpv/rectificativa/route.ts. Los importes, la serie y el registro de alta los pone el motor de
// siempre (lib/verifactu/rectificacion.ts), que aquí no se toca.

import { EMPRESAS_TPV, type EmpresaTpv } from './factura-tpv.ts'

export interface PeticionRectificativaTpv {
  empresa: EmpresaTpv
  /** Número fiscal de la factura que se rectifica, tal cual sale impreso (p. ej. F-2026-000016). */
  factura: string
  /** `total`: deja sin efecto todo lo vigente. `importe`: la base correcta es `base_correcta_cent`. */
  modo: 'total' | 'importe'
  base_correcta_cent?: number
  /** R1-R4 si la original es completa; si es simplificada, el motor pone R5. */
  tipo?: string
  motivo: string
  /** Total que tiene que salir, en céntimos y con su signo. Si no coincide, no se emite. */
  total_esperado_cent: number
  /** true salvo que se pida `emitir: true`: calcula y enseña la rectificativa, sin escribir nada. */
  solo_comprobar: boolean
}

export type ResultadoValidacionRectificativa =
  | { ok: true; peticion: PeticionRectificativaTpv }
  | { ok: false; error: string }

const TOPE_CENT = 10_000_000

const enteroEnRango = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= TOPE_CENT

export function validarPeticionRectificativa(body: unknown): ResultadoValidacionRectificativa {
  if (!body || typeof body !== 'object') return { ok: false, error: 'El cuerpo debe ser un objeto JSON' }
  const b = body as Record<string, unknown>
  const empresa = String(b.empresa ?? '').toLowerCase()
  if (!(EMPRESAS_TPV as readonly string[]).includes(empresa)) return { ok: false, error: 'empresa desconocida' }
  const factura = typeof b.factura === 'string' ? b.factura.trim() : ''
  if (!/^[0-9A-Za-z][0-9A-Za-z/_.-]{2,59}$/.test(factura)) return { ok: false, error: 'número de factura no válido' }
  if (b.modo !== 'total' && b.modo !== 'importe') return { ok: false, error: 'modo debe ser «total» o «importe»' }
  const base = b.base_correcta_cent
  if (b.modo === 'importe') {
    if (!enteroEnRango(base) || base < 0) return { ok: false, error: 'base_correcta_cent debe ser un entero en céntimos, cero o más' }
  } else if (base !== undefined) {
    return { ok: false, error: 'base_correcta_cent solo va con el modo «importe»' }
  }
  if (b.tipo !== undefined && (typeof b.tipo !== 'string' || !/^R[1-5]$/.test(b.tipo))) {
    return { ok: false, error: 'tipo debe ser de R1 a R5' }
  }
  const motivo = typeof b.motivo === 'string' ? b.motivo.replace(/\s+/g, ' ').trim() : ''
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: 'el motivo debe tener entre 5 y 300 caracteres' }
  const esperado = b.total_esperado_cent
  if (!enteroEnRango(esperado) || esperado === 0) {
    return { ok: false, error: 'total_esperado_cent debe ser un entero en céntimos, con su signo y distinto de cero' }
  }
  if (b.emitir !== undefined && typeof b.emitir !== 'boolean') return { ok: false, error: 'emitir debe ser true o false' }
  return {
    ok: true,
    peticion: {
      empresa: empresa as EmpresaTpv,
      factura,
      modo: b.modo,
      ...(b.modo === 'importe' ? { base_correcta_cent: base as number } : {}),
      ...(b.tipo !== undefined ? { tipo: b.tipo as string } : {}),
      motivo,
      total_esperado_cent: esperado,
      solo_comprobar: b.emitir !== true,
    },
  }
}

/** Compara en céntimos enteros, para que los decimales no engañen. */
export function totalCuadra(totalEur: number | string | null | undefined, esperadoCent: number): boolean {
  if (totalEur === null || totalEur === undefined || totalEur === '') return false
  return Math.round(Number(totalEur) * 100) === esperadoCent
}

/**
 * Con la factura ya rectificada, decide si la última rectificativa es la misma que se pide ahora (petición repetida).
 * El motivo va dentro de la descripción de la línea, detrás de «Rectificación de la factura … de …: ».
 */
export function esMismaRectificativa(
  previa: { total: number | string | null; items: unknown },
  p: PeticionRectificativaTpv
): boolean {
  if (!totalCuadra(previa.total, p.total_esperado_cent)) return false
  const linea = Array.isArray(previa.items) ? (previa.items[0] as { description?: unknown } | undefined) : undefined
  return typeof linea?.description === 'string' && linea.description.endsWith(`: ${p.motivo}`)
}
