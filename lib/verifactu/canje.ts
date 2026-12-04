// Canje de una factura simplificada por una factura completa a nombre del cliente.
//
// Base legal:
//  · RD 1619/2012 (BOE-A-2012-14696), art. 15.6: no son rectificativas las facturas que se expiden en
//    sustitución o canje de facturas simplificadas expedidas con anterioridad, siempre que estas
//    cumplieran el art. 7.1. Por eso el canje no pasa por la serie de rectificativas: es una factura
//    completa de la serie ordinaria que identifica a su destinatario (nombre, NIF y domicilio, art. 6.1).
//  · VERI*FACTU (Orden HAC/1177/2024, lista L2): TipoFactura F3, «factura emitida en sustitución de
//    facturas simplificadas facturadas y declaradas», con el bloque FacturasSustituidas (número, serie y
//    fecha de la simplificada; la AEAT lo considera opcional y Kuentas lo incluye siempre).
//
// La simplificada NO se toca (es inmutable, art. 8.2 RD 1007/2023): conserva su registro y pasa al estado
// «sustituida» para que sus importes no se cuenten dos veces. La factura completa repite conceptos e
// importes (el canje no cambia la operación), lleva fecha de hoy y, como fecha de operación, la de la
// simplificada (art. 6.1.k). Si la factura completa se anula, la simplificada vuelve a estar en vigor.

import type { SupabaseClient } from '@supabase/supabase-js'

import { cargarConfig, emitirFactura, ErrorEmision, hoyEnEspana, type ResultadoEmision } from './emision.ts'
import { normalizarNif, situacionNifCliente } from './factura-fiscal.ts'
import { ErrorValidacionRegistro } from './registro-alta.ts'

/** NombreRazon del destinatario en VERI*FACTU: hasta 120 caracteres. */
export const MAX_NOMBRE_CANJE = 120
export const MAX_DOMICILIO_CANJE = 300

/** Columnas de la simplificada que hacen falta para canjearla. */
export interface FacturaCanjeable {
  id: string
  user_id: string
  number: string
  numero_fiscal: string | null
  /** `aaaa-mm-dd`. */
  date: string
  fecha_operacion?: string | null
  due_date?: string | null
  verifactu_estado: string
  tipo_factura: string | null
  items: { description: string; quantity: number; unitPrice: number; total: number }[] | null
  subtotal: number
  iva: number
  iva_rate: number
  irpf: number
  irpf_rate: number
  total: number
  operacion_exenta?: string | null
  exencion_detalle?: string | null
  status?: string | null
  payment_method?: string | null
  payment_date?: string | null
}

/** Datos del destinatario que pide la factura completa. */
export interface DatosClienteCanje {
  nombre: string
  nif: string
  domicilio: string
  email?: string | null
  /** Cliente de la agenda (si se eligió de la lista). */
  clientId?: string | null
}

/** Fila lista para insertar en `invoices` como borrador de la factura completa (F3). */
export interface BorradorCanje {
  number: string
  client_id: string | null
  client_name: string
  client_nif: string
  client_address: string
  client_email: string | null
  items: { description: string; quantity: number; unitPrice: number; total: number }[]
  subtotal: number
  iva: number
  iva_rate: number
  irpf: number
  irpf_rate: number
  total: number
  date: string
  due_date: string
  fecha_operacion: string | null
  status: string
  payment_method: string | null
  payment_date: string | null
  sustituye_invoice_id: string
  tipo_factura: 'F3'
  operacion_exenta: string | null
  exencion_detalle: string | null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function limpiar(texto: string | null | undefined): string {
  return String(texto ?? '').trim().replace(/\s+/g, ' ')
}

/** Por qué no se puede canjear esta factura (null si se puede). */
export function motivoNoCanjeable(original: Pick<FacturaCanjeable, 'verifactu_estado' | 'tipo_factura' | 'numero_fiscal'>): string | null {
  if (original.verifactu_estado === 'sustituida') {
    return 'Esta factura simplificada ya se canjeó por una factura completa.'
  }
  if (original.verifactu_estado === 'borrador' || !original.numero_fiscal) {
    return 'Solo se canjea una factura simplificada emitida.'
  }
  if (original.tipo_factura !== 'F2') {
    return original.tipo_factura === 'R5'
      ? 'Una rectificativa de una simplificada no se canjea.'
      : 'Esta factura ya es una factura completa: no hay nada que canjear.'
  }
  if (original.verifactu_estado === 'anulada') {
    return 'Una factura anulada no tiene efectos: no se canjea.'
  }
  if (original.verifactu_estado === 'rectificada') {
    return 'Esta simplificada tiene rectificativas: Kuentas solo canjea simplificadas sin rectificar.'
  }
  if (original.verifactu_estado !== 'emitida') {
    return `Solo se canjea una factura simplificada emitida (estado actual: "${original.verifactu_estado}").`
  }
  return null
}

/**
 * Construye la factura completa que sustituye a la simplificada `original`. Función pura: valida y
 * copia, sin tocar la base de datos. Lanza ErrorEmision con un código estable si no procede.
 */
export function construirBorradorCanje(
  original: FacturaCanjeable,
  datos: DatosClienteCanje,
  hoy: string
): BorradorCanje {
  const motivo = motivoNoCanjeable(original)
  if (motivo) throw new ErrorEmision('no_canjeable', motivo)

  const nombre = limpiar(datos.nombre)
  if (nombre.length < 2) {
    throw new ErrorEmision('nombre_requerido', 'Indica el nombre o la razón social del cliente.')
  }
  if (nombre.length > MAX_NOMBRE_CANJE) {
    throw new ErrorEmision('nombre_largo', `El nombre no puede superar los ${MAX_NOMBRE_CANJE} caracteres.`)
  }
  if (situacionNifCliente(datos.nif) !== 'valido') {
    throw new ErrorEmision(
      'nif_invalido',
      'El NIF del cliente no es un NIF español válido. Revísalo: la factura completa lo necesita. Kuentas ' +
        'todavía no admite documentos extranjeros (NIF-IVA, pasaporte…).'
    )
  }
  const domicilio = limpiar(datos.domicilio)
  if (domicilio.length < 5) {
    throw new ErrorEmision('domicilio_requerido', 'Indica el domicilio del cliente: la factura completa lo lleva.')
  }
  if (domicilio.length > MAX_DOMICILIO_CANJE) {
    throw new ErrorEmision('domicilio_largo', `El domicilio no puede superar los ${MAX_DOMICILIO_CANJE} caracteres.`)
  }
  const email = limpiar(datos.email)
  if (email && !EMAIL.test(email)) {
    throw new ErrorEmision('email_invalido', 'El correo del cliente no es válido.')
  }

  // Fecha de la operación = la de la simplificada (su fecha de operación o, si no la tenía, su fecha de
  // expedición). Si coincide con hoy no se indica (art. 6.1.k: solo cuando es distinta).
  const fechaOperacion = String(original.fecha_operacion ?? original.date).slice(0, 10)
  // El vencimiento de la simplificada, pero nunca anterior a la fecha de la factura completa.
  const vencimiento = String(original.due_date ?? hoy).slice(0, 10)

  return {
    // Número provisional: el definitivo lo asigna el servidor al emitir (serie ordinaria F).
    number: `CANJE-${original.numero_fiscal}`,
    client_id: datos.clientId ?? null,
    client_name: nombre,
    client_nif: normalizarNif(datos.nif),
    client_address: domicilio,
    client_email: email || null,
    items: (original.items ?? []).map((i) => ({
      description: i.description,
      quantity: Number(i.quantity),
      unitPrice: Number(i.unitPrice),
      total: Number(i.total),
    })),
    subtotal: Number(original.subtotal),
    iva: Number(original.iva),
    iva_rate: Number(original.iva_rate),
    irpf: Number(original.irpf),
    irpf_rate: Number(original.irpf_rate),
    total: Number(original.total),
    date: hoy,
    due_date: vencimiento < hoy ? hoy : vencimiento,
    fecha_operacion: fechaOperacion !== hoy ? fechaOperacion : null,
    // El cobro es el de la simplificada: si ya constaba cobrada, la completa también (sin cobro nuevo).
    status: original.status || 'pendiente',
    payment_method: original.payment_method ?? null,
    payment_date: original.payment_date ?? null,
    sustituye_invoice_id: original.id,
    tipo_factura: 'F3',
    operacion_exenta: original.operacion_exenta ?? null,
    exencion_detalle: original.exencion_detalle ?? null,
  }
}

const COLUMNAS_CANJEABLE =
  'id, user_id, number, numero_fiscal, date, fecha_operacion, due_date, verifactu_estado, tipo_factura, items, subtotal, iva, iva_rate, irpf, irpf_rate, total, operacion_exenta, exencion_detalle, status, payment_method, payment_date'

export type ResultadoCanje =
  | { sifActivo: false; motivo: string }
  | { sifActivo: true; invoiceId: string; sustituyeInvoiceId: string; emision: Extract<ResultadoEmision, { sifActivo: true }> }

/**
 * Crea la factura completa que sustituye a la simplificada `invoiceId` y la emite en el acto (número
 * correlativo de la serie F + registro de alta F3 encadenado + cola de remisión). La simplificada pasa a
 * «sustituida» en la misma transacción. Si la emisión falla no queda ningún resto: se retira el borrador.
 */
export async function emitirCanje(
  supabase: SupabaseClient,
  userId: string,
  invoiceId: string,
  datos: DatosClienteCanje,
  opciones: { hoy?: string } = {}
): Promise<ResultadoCanje> {
  const config = await cargarConfig(supabase, userId)
  if (!config) return { sifActivo: false, motivo: 'El obligado no tiene configuración Verifactu (sif_config)' }
  if (!config.activo) return { sifActivo: false, motivo: 'Módulo Verifactu desactivado para este obligado' }

  const { data: original, error: errOriginal } = await supabase
    .from('invoices')
    .select(COLUMNAS_CANJEABLE)
    .eq('id', invoiceId)
    .eq('user_id', userId)
    .maybeSingle()
  if (errOriginal) throw new ErrorEmision('factura_error', `Error leyendo la factura: ${errOriginal.message}`)
  if (!original) throw new ErrorEmision('factura_no_encontrada', 'Factura no encontrada')

  // El cliente de la agenda solo se enlaza si es de esta cuenta.
  let clientId: string | null = null
  if (datos.clientId) {
    const { data: cliente } = await supabase
      .from('clients')
      .select('id')
      .eq('id', datos.clientId)
      .eq('user_id', userId)
      .maybeSingle()
    clientId = (cliente?.id as string | undefined) ?? null
  }

  const borrador = construirBorradorCanje(
    original as unknown as FacturaCanjeable,
    { ...datos, clientId },
    opciones.hoy ?? hoyEnEspana()
  )

  const { data: creada, error: errCrear } = await supabase
    .from('invoices')
    .insert({ user_id: userId, ...borrador })
    .select('id')
    .single()
  if (errCrear || !creada) {
    if (errCrear && (errCrear.code === '42703' || /sustituye_invoice_id/.test(errCrear.message ?? ''))) {
      throw new ErrorEmision(
        'canje_no_disponible',
        'El canje aún no está disponible: falta aplicar en la base de datos la migración 20261204100000.'
      )
    }
    throw new ErrorEmision('canje_error', `No se pudo crear la factura completa: ${errCrear?.message ?? 'sin datos'}`)
  }

  try {
    const emision = await emitirFactura(supabase, userId, creada.id as string)
    if (!emision.sifActivo) {
      await supabase.from('invoices').delete().eq('id', creada.id).eq('user_id', userId)
      return emision
    }
    return { sifActivo: true, invoiceId: creada.id as string, sustituyeInvoiceId: invoiceId, emision }
  } catch (e) {
    // La RPC es atómica: si falló no consumió número ni eslabón de cadena, la factura sigue en
    // borrador y la simplificada sigue «emitida»; se retira el borrador para no dejar restos.
    await supabase.from('invoices').delete().eq('id', creada.id).eq('user_id', userId)
    if (e instanceof ErrorEmision || e instanceof ErrorValidacionRegistro) throw e
    throw new ErrorEmision('canje_error', e instanceof Error ? e.message : 'Error emitiendo la factura completa')
  }
}
