// Servicio de emisión Verifactu (V07): orquesta la emisión y la anulación de
// facturas de cuentas-app contra las funciones SQL transaccionales de la
// migración 20260913100000_sif_emision.sql.
//
// Flujo de emisión (D-01/D-02/D-03, art. 9 RD 1007/2023):
//   1. Carga factura + sif_config (feature flag `activo` por empresa).
//   2. DRY-RUN: construye y VALIDA el registro completo con construirRegistroAlta
//      (NIF, listas, aritmética ±10 €) con un número provisional — si la factura
//      es inválida se aborta ANTES de reservar número (sin huecos de correlativo).
//   3. RPC `sif_emitir_factura`: transacción atómica en Postgres (lock de la
//      cadena del obligado + número correlativo + huella SHA-256 + registro
//      append-only + outbox + factura borrador→emitida).
//   4. Reconstruye el XML oficial con los datos definitivos, verifica que la
//      huella TypeScript coincide con la calculada en SQL (defensa en
//      profundidad) y fija el XML una única vez (`sif_fijar_xml`).
//
// El XML es regenerable de forma determinista desde `sif_registros.registro`
// (jsonb) mediante reconstruirRegistroAlta/reconstruirRegistroAnulacion: es lo
// que usará el worker de remisión (V10) si el paso 4 no llegó a fijarlo.

import type { SupabaseClient } from '@supabase/supabase-js'

import {
  construirRegistroAlta,
  sistemaInformaticoParaEmitir,
  type Encadenamiento,
  type EntradaRegistroAlta,
  type FacturaRelacionada,
  type ImporteRectificacion,
  type OperacionExenta,
  type RegistroAltaGenerado,
  type SistemaInformatico,
  type TipoFactura,
  type TipoRectificativa,
} from './registro-alta.ts'
import {
  construirRegistroAnulacion,
  type EntradaRegistroAnulacion,
  type RegistroAnulacionGenerado,
} from './registro-anulacion.ts'
import {
  facturaAppARegistroAlta,
  facturaAppARegistroAnulacion,
  type FacturaApp,
} from './factura-app.ts'
import { situacionNifCliente, tipoRectificativaPara } from './factura-fiscal.ts'

// ---------------------------------------------------------------------------
// Tipos de fila (columnas usadas de las tablas reales)
// ---------------------------------------------------------------------------

/** Columnas de `invoices` que usa la emisión (V03 §invoices_estados_fiscales). */
export interface FilaInvoice {
  /** Fecha de la operación si es distinta de la de expedición (migración 20261126100000). */
  fecha_operacion?: string | null
  id: string
  user_id: string
  number: string
  date: string
  client_name: string | null
  client_nif: string | null
  items: FacturaApp['items'] | null
  subtotal: number
  iva: number
  iva_rate: number
  irpf: number
  irpf_rate: number
  total: number
  verifactu_estado: 'borrador' | 'emitida' | 'rectificada' | 'anulada' | 'sustituida'
  numero_fiscal: string | null
  tipo_factura: string | null
  rectifica_invoice_id: string | null
  tipo_rectificativa: 'S' | 'I' | null
  /** Causa de exención (lista L10, E1-E6) guardada con la factura; obligatoria si iva_rate = 0. */
  operacion_exenta?: string | null
}

/** Datos de la factura rectificada que necesita el registro de la rectificativa. */
export type FilaRectificada = Pick<FilaInvoice, 'numero_fiscal' | 'date' | 'subtotal' | 'iva'> & {
  /** Tipo con el que se registró la rectificada: si es F2 o R5, la rectificativa es R5. */
  tipo_factura?: string | null
}

/**
 * Simplificada a la que sustituye una factura completa F3 (canje, art. 15.6 RD 1619/2012):
 * lo que necesita el bloque FacturasSustituidas del registro.
 */
export type FilaSustituida = Pick<FilaInvoice, 'numero_fiscal' | 'date'> & {
  id?: string
  tipo_factura: string | null
}

/** Columnas de `sif_config` que usa la emisión. */
export interface FilaSifConfig {
  user_id: string
  nif_obligado: string
  nombre_razon: string
  numero_instalacion: string
  modalidad: 'verifactu' | 'no_verifactu'
  entorno_aeat: 'pruebas' | 'produccion'
  activo: boolean
}

/** Registro persistido en `sif_registros.registro` (jsonb) para un ALTA. */
export interface RegistroAltaPersistido {
  entrada: EntradaRegistroAlta
  sistemaInformatico: SistemaInformatico
  encadenamiento: Encadenamiento
  fechaHoraHusoGenRegistro: string
  tipoHuella: string
  huella: string
}

/** Registro persistido en `sif_registros.registro` (jsonb) para una ANULACIÓN. */
export interface RegistroAnulacionPersistido {
  entrada: EntradaRegistroAnulacion
  sistemaInformatico: SistemaInformatico
  encadenamiento: Encadenamiento
  fechaHoraHusoGenRegistro: string
  tipoHuella: string
  huella: string
}

interface FilaRpcEmision {
  registro_id: string
  correlativo: number
  numero: number
  num_serie_factura: string
  huella: string
  huella_anterior: string | null
  fecha_hora_huso_gen: string
  primer_registro: boolean
  fecha_expedicion: string
  tipo_factura: string
}

interface FilaRpcAnulacion {
  registro_id: string
  correlativo: number
  num_serie_factura: string
  huella: string
  huella_anterior: string | null
  fecha_hora_huso_gen: string
  primer_registro: boolean
  fecha_expedicion: string
}

export interface OpcionesEmision {
  /**
   * Serie a usar. Por defecto la de la clase de factura: `F` completas, `S`
   * simplificadas, `R` rectificativas y `RS` rectificativas de simplificadas
   * (arts. 6.1.a y 7.1.a RD 1619/2012). La base de datos rechaza una serie
   * que ya contenga facturas de otra clase.
   */
  serie?: string
  /** Fuerza el tipo (por defecto F1/F2 según destinatario; R* si rectificativa). */
  tipoFactura?: TipoFactura
  /** Causa de exención; por defecto, la guardada en la factura (`operacion_exenta`). */
  operacionExenta?: OperacionExenta
  /** Solo tests: «hoy» en España (`aaaa-mm-dd`). Por defecto, hoyEnEspana(). */
  hoy?: string
}

export type ResultadoEmision =
  | { sifActivo: false; motivo: string }
  | {
      sifActivo: true
      invoiceId: string
      registroId: string
      numeroFiscal: string
      correlativo: number
      huella: string
      fechaHoraHusoGenRegistro: string
      primerRegistro: boolean
      tipoFactura: string
      xmlPersistido: boolean
      advertencias: string[]
    }

export type ResultadoAnulacion =
  | { sifActivo: false; motivo: string }
  | {
      sifActivo: true
      invoiceId: string
      registroId: string
      numeroFiscalAnulado: string
      correlativo: number
      huella: string
      fechaHoraHusoGenRegistro: string
      xmlPersistido: boolean
      advertencias: string[]
    }

/** Error de negocio de la emisión, con código estable para la capa API. */
export class ErrorEmision extends Error {
  readonly codigo: string
  readonly detalles: readonly string[]
  constructor(codigo: string, mensaje: string, detalles: readonly string[] = []) {
    super(mensaje)
    this.name = 'ErrorEmision'
    this.codigo = codigo
    this.detalles = detalles
  }
}

// Número provisional SOLO para el dry-run de validación (el definitivo lo
// asigna sif_reservar_numero dentro de la transacción; formato D-01).
const NUM_PROVISIONAL = 'F-0000-000000'

// ---------------------------------------------------------------------------
// Funciones puras (testeables sin base de datos)
// ---------------------------------------------------------------------------

/**
 * Fecha de hoy en España peninsular (`aaaa-mm-dd`): la referencia con la que la
 * AEAT valida la fecha de expedición. Los servidores (Vercel) van en UTC, así
 * que no vale `new Date().toISOString()` entre las 0:00 y las 2:00 en España.
 */
export function hoyEnEspana(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora)
}

/** Mapea la fila de `invoices` al modelo del adaptador factura-app. */
export function filaAFacturaApp(inv: FilaInvoice, numSerie: string): FacturaApp {
  return {
    invoice_number: numSerie,
    date: inv.date,
    client_name: inv.client_name,
    client_nif: inv.client_nif,
    items: inv.items ?? [],
    subtotal: Number(inv.subtotal),
    iva: Number(inv.iva),
    iva_rate: Number(inv.iva_rate),
    irpf: Number(inv.irpf),
    irpf_rate: Number(inv.irpf_rate),
    total: Number(inv.total),
    operacion_exenta: inv.operacion_exenta ?? null,
    fecha_operacion: inv.fecha_operacion ?? null,
  }
}

/**
 * Construye la entrada del registro de alta para una factura de la app,
 * incluyendo el bloque de rectificativa (R1-R5) o el de canje de una
 * simplificada (F3, FacturasSustituidas) si procede.
 */
export function prepararEntradaAlta(
  invoice: FilaInvoice,
  config: FilaSifConfig,
  opciones: OpcionesEmision = {},
  rectificada?: FilaRectificada | null,
  sustituida?: FilaSustituida | null
): EntradaRegistroAlta {
  // La AEAT rechaza el registro si la fecha de expedición es posterior a la
  // fecha actual (error 1112), y el registro ya habría entrado en la cadena:
  // se corta aquí, antes de reservar número.
  const fecha = String(invoice.date ?? '').slice(0, 10)
  const hoy = opciones.hoy ?? hoyEnEspana()
  if (fecha > hoy) {
    throw new ErrorEmision(
      'fecha_futura',
      `La fecha de la factura (${fecha}) es posterior a hoy (${hoy}). La AEAT no admite facturas con fecha ` +
        'de expedición futura: emítela el día que corresponda.'
    )
  }
  const fechaOp = invoice.fecha_operacion ? String(invoice.fecha_operacion).slice(0, 10) : ''
  if (fechaOp && fechaOp > hoy) {
    throw new ErrorEmision(
      'fecha_operacion_futura',
      'La fecha de la operación (' + fechaOp + ') es posterior a hoy (' + hoy + '): la AEAT la rechaza (error 1125).'
    )
  }

  const esRectificativa = invoice.rectifica_invoice_id !== null || /^R[1-5]$/.test(opciones.tipoFactura ?? '')
  const tipoGuardado = invoice.tipo_factura && /^R[1-5]$/.test(invoice.tipo_factura)
    ? (invoice.tipo_factura as TipoFactura)
    : undefined

  // F3 = factura completa expedida en canje de una simplificada (art. 15.6 RD 1619/2012),
  // y solo eso: sin la simplificada sustituida no se emite una F3.
  const esCanje = Boolean(sustituida)
  if (!esCanje && (opciones.tipoFactura === 'F3' || invoice.tipo_factura === 'F3')) {
    throw new ErrorEmision(
      'f3_solo_canje',
      'Una factura F3 solo se emite al canjear una factura simplificada: usa «Factura completa a nombre del ' +
        'cliente» en la simplificada.'
    )
  }
  if (esCanje) {
    if (esRectificativa || (opciones.tipoFactura && opciones.tipoFactura !== 'F3')) {
      throw new ErrorEmision('canje_invalido', 'La factura de un canje es una factura completa F3, no una rectificativa.')
    }
    if (sustituida?.tipo_factura !== 'F2' || !sustituida.numero_fiscal) {
      throw new ErrorEmision(
        'sustituida_invalida',
        'La factura sustituida no es una factura simplificada emitida (F2) o no tiene número fiscal.'
      )
    }
    // La F3 identifica siempre al destinatario (la AEAT la rechaza sin él, error 1189).
    if (situacionNifCliente(invoice.client_nif) !== 'valido') {
      throw new ErrorEmision(
        'nif_cliente_invalido',
        'La factura completa necesita el NIF español válido del cliente. Kuentas todavía no admite documentos ' +
          'de identificación extranjeros (NIF-IVA, pasaporte…).'
      )
    }
  }

  // Un NIF escrito pero no válido (errata o documento extranjero) convertía la
  // factura en simplificada sin avisar: ahora se corta. En una subsanación el
  // tipo viene fijado por el registro previo y no se vuelve a juzgar.
  if (!opciones.tipoFactura && !esRectificativa && situacionNifCliente(invoice.client_nif) === 'invalido') {
    throw new ErrorEmision(
      'nif_cliente_invalido',
      `El NIF del cliente («${String(invoice.client_nif).trim()}») no es un NIF español válido. Corrígelo o, si el cliente ` +
        'no se identifica, déjalo vacío para emitir una factura simplificada. Kuentas todavía no admite ' +
        'documentos de identificación extranjeros (NIF-IVA, pasaporte…).'
    )
  }

  // Tipo de la rectificativa: R5 si rectifica a una simplificada (F2/R5); si
  // no, el elegido al crearla (R1-R4), y R1 por defecto (lista L2).
  const tipoRectificativaFinal = esRectificativa
    ? (opciones.tipoFactura ?? tipoRectificativaPara(rectificada?.tipo_factura, tipoGuardado))
    : undefined

  const entrada = facturaAppARegistroAlta(
    filaAFacturaApp(invoice, NUM_PROVISIONAL),
    { nif: config.nif_obligado, nombreRazon: config.nombre_razon },
    {
      tipoFactura: esRectificativa ? tipoRectificativaFinal : esCanje ? 'F3' : opciones.tipoFactura,
      operacionExenta: opciones.operacionExenta,
    }
  )

  if (esCanje && sustituida?.numero_fiscal) {
    // Número, serie y fecha de la simplificada sustituida (la AEAT la considera
    // opcional; Kuentas la identifica siempre).
    const facturaSustituida: FacturaRelacionada = {
      idEmisorFactura: config.nif_obligado,
      numSerieFactura: sustituida.numero_fiscal,
      fechaExpedicion: String(sustituida.date).slice(0, 10),
    }
    entrada.facturasSustituidas = [facturaSustituida]
  }

  if (esRectificativa) {
    if (!rectificada?.numero_fiscal) {
      throw new ErrorEmision(
        'rectificada_invalida',
        'La factura rectificada no existe, no es del usuario o no tiene número fiscal (solo se rectifican facturas emitidas)'
      )
    }
    const tipoRect: TipoRectificativa = invoice.tipo_rectificativa ?? 'I'
    const facturaRectificada: FacturaRelacionada = {
      idEmisorFactura: config.nif_obligado,
      numSerieFactura: rectificada.numero_fiscal,
      fechaExpedicion: rectificada.date,
    }
    entrada.tipoRectificativa = tipoRect
    entrada.facturasRectificadas = [facturaRectificada]
    if (tipoRect === 'S') {
      const importe: ImporteRectificacion = {
        baseRectificada: Number(rectificada.subtotal),
        cuotaRectificada: Number(rectificada.iva),
      }
      entrada.importeRectificacion = importe
    }
  }

  return entrada
}

/**
 * DRY-RUN de validación: ejecuta el generador completo (NIF, listas oficiales,
 * aritmética ±10 €) con número provisional y cadena ficticia. Lanza
 * ErrorValidacionRegistro si la factura no es conforme. Sus totales
 * recalculados (cuotaTotal/importeTotal) son los que van a la RPC.
 */
export function validarEmision(
  entrada: EntradaRegistroAlta,
  sistemaInformatico: SistemaInformatico
): RegistroAltaGenerado {
  return construirRegistroAlta(entrada, {
    encadenamiento: { primerRegistro: true },
    sistemaInformatico,
  })
}

/**
 * Regenera el registro de ALTA (XML + huella) desde el jsonb persistido en
 * `sif_registros.registro`. Determinista: mismo jsonb ⇒ mismo XML y huella.
 */
export function reconstruirRegistroAlta(registro: RegistroAltaPersistido): RegistroAltaGenerado {
  return construirRegistroAlta(registro.entrada, {
    encadenamiento: registro.encadenamiento,
    sistemaInformatico: registro.sistemaInformatico,
    fechaGeneracion: new Date(registro.fechaHoraHusoGenRegistro),
  })
}

/** Regenera el registro de ANULACIÓN desde el jsonb persistido. */
export function reconstruirRegistroAnulacion(
  registro: RegistroAnulacionPersistido
): RegistroAnulacionGenerado {
  return construirRegistroAnulacion(registro.entrada, {
    encadenamiento: registro.encadenamiento,
    sistemaInformatico: registro.sistemaInformatico,
    fechaGeneracion: new Date(registro.fechaHoraHusoGenRegistro),
  })
}

// ---------------------------------------------------------------------------
// Acceso a datos
// ---------------------------------------------------------------------------

// `fecha_operacion` existe desde la migración 20261126100000 y `operacion_exenta` desde la 20261120100000
// (aplicarlas ANTES
// de desplegar este código: sin la columna, la lectura de la factura falla).
const COLUMNAS_INVOICE =
  'id, user_id, number, date, client_name, client_nif, items, subtotal, iva, iva_rate, irpf, irpf_rate, total, verifactu_estado, numero_fiscal, tipo_factura, rectifica_invoice_id, tipo_rectificativa, operacion_exenta, fecha_operacion'

export async function cargarConfig(supabase: SupabaseClient, userId: string): Promise<FilaSifConfig | null> {
  const { data, error } = await supabase
    .from('sif_config')
    .select('user_id, nif_obligado, nombre_razon, numero_instalacion, modalidad, entorno_aeat, activo')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new ErrorEmision('config_error', `Error leyendo sif_config: ${error.message}`)
  return (data as FilaSifConfig | null) ?? null
}

export async function cargarInvoice(
  supabase: SupabaseClient,
  userId: string,
  invoiceId: string
): Promise<FilaInvoice> {
  const { data, error } = await supabase
    .from('invoices')
    .select(COLUMNAS_INVOICE)
    .eq('id', invoiceId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new ErrorEmision('factura_error', `Error leyendo la factura: ${error.message}`)
  if (!data) throw new ErrorEmision('factura_no_encontrada', 'Factura no encontrada')
  return data as unknown as FilaInvoice
}

/**
 * Simplificada a la que sustituye la factura `invoiceId` (canje F3), o null si
 * no sustituye a ninguna. Sin la migración 20261204100000 (no existe la columna)
 * también devuelve null: entonces no hay canjes y una F3 no se emite.
 */
export async function cargarSustituida(
  supabase: SupabaseClient,
  userId: string,
  invoiceId: string
): Promise<FilaInvoice | null> {
  const { data, error } = await supabase
    .from('invoices')
    .select('sustituye_invoice_id')
    .eq('id', invoiceId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    // 42703: la columna aún no existe (migración sin aplicar) → no hay canje posible.
    if (error.code === '42703' || /sustituye_invoice_id/.test(error.message ?? '')) return null
    throw new ErrorEmision('factura_error', `Error leyendo la factura: ${error.message}`)
  }
  if (!data) return null
  const sustituyeId = (data as { sustituye_invoice_id?: string | null }).sustituye_invoice_id
  return sustituyeId ? cargarInvoice(supabase, userId, sustituyeId) : null
}

/**
 * Tras el commit de la RPC: reconstruye el XML oficial desde el jsonb
 * persistido, verifica que la huella TS coincide con la SQL y fija el XML
 * (una única vez). Nunca lanza: la emisión ya está registrada; cualquier
 * problema aquí se devuelve como advertencia (el worker V10 puede regenerar
 * el XML desde `registro`).
 */
export async function fijarXmlVerificado(
  supabase: SupabaseClient,
  userId: string,
  registroId: string,
  huellaSql: string,
  tipo: 'alta' | 'anulacion'
): Promise<{ xmlPersistido: boolean; advertencias: string[] }> {
  const advertencias: string[] = []
  try {
    const { data, error } = await supabase
      .from('sif_registros')
      .select('registro')
      .eq('id', registroId)
      .single()
    if (error || !data) {
      advertencias.push(`No se pudo releer el registro para fijar el XML: ${error?.message ?? 'sin datos'}`)
      return { xmlPersistido: false, advertencias }
    }

    const generado =
      tipo === 'alta'
        ? reconstruirRegistroAlta(data.registro as RegistroAltaPersistido)
        : reconstruirRegistroAnulacion(data.registro as RegistroAnulacionPersistido)

    if (generado.huella !== huellaSql) {
      // Divergencia SQL/TS: NO fijar un XML cuya huella no coincide con la
      // registrada. El registro queda sin XML y debe revisarse (V12).
      advertencias.push(
        `ALERTA: huella TS (${generado.huella}) ≠ huella SQL (${huellaSql}); XML no fijado, revisar integridad`
      )
      return { xmlPersistido: false, advertencias }
    }

    const { data: fijado, error: errFijar } = await supabase.rpc('sif_fijar_xml', {
      p_user_id: userId,
      p_registro_id: registroId,
      p_xml: generado.xml,
    })
    if (errFijar) {
      advertencias.push(`No se pudo fijar el XML: ${errFijar.message}`)
      return { xmlPersistido: false, advertencias }
    }
    return { xmlPersistido: fijado === true, advertencias }
  } catch (e) {
    advertencias.push(`Excepción fijando el XML: ${e instanceof Error ? e.message : String(e)}`)
    return { xmlPersistido: false, advertencias }
  }
}

// ---------------------------------------------------------------------------
// Servicio principal
// ---------------------------------------------------------------------------

/**
 * Emite una factura bajo Verifactu. Si el obligado no tiene el módulo activo
 * (feature flag `sif_config.activo`), devuelve `{ sifActivo: false }` y la
 * factura queda como hasta ahora (flujo legacy, sin registro).
 */
export async function emitirFactura(
  supabase: SupabaseClient,
  userId: string,
  invoiceId: string,
  opciones: OpcionesEmision = {}
): Promise<ResultadoEmision> {
  const config = await cargarConfig(supabase, userId)
  if (!config) return { sifActivo: false, motivo: 'El obligado no tiene configuración Verifactu (sif_config)' }
  if (!config.activo) return { sifActivo: false, motivo: 'Módulo Verifactu desactivado para este obligado' }
  if (config.modalidad !== 'verifactu') {
    throw new ErrorEmision('modalidad_no_soportada', 'La modalidad no-VERI*FACTU no está soportada en v1 (DEC-V14, docs/verifactu/DECISIONES.md)')
  }

  const invoice = await cargarInvoice(supabase, userId, invoiceId)
  if (invoice.verifactu_estado !== 'borrador') {
    throw new ErrorEmision(
      'no_borrador',
      `La factura ya está "${invoice.verifactu_estado}": una factura solo se emite una vez (art. 9 RD 1007/2023)`
    )
  }

  let rectificada: FilaInvoice | null = null
  if (invoice.rectifica_invoice_id) {
    rectificada = await cargarInvoice(supabase, userId, invoice.rectifica_invoice_id)
  }
  // Canje (F3): la simplificada sustituida. Solo se consulta para una F3, así la
  // emisión normal no depende de la columna sustituye_invoice_id (migración 20261204100000).
  const sustituida =
    invoice.tipo_factura === 'F3' || opciones.tipoFactura === 'F3'
      ? await cargarSustituida(supabase, userId, invoiceId)
      : null

  const sistemaInformatico = sistemaInformaticoParaEmitir(config.numero_instalacion)
  const entrada = prepararEntradaAlta(invoice, config, opciones, rectificada, sustituida)
  const dryRun = validarEmision(entrada, sistemaInformatico) // lanza ErrorValidacionRegistro si no es conforme

  const { data, error } = await supabase.rpc('sif_emitir_factura', {
    p_user_id: userId,
    p_invoice_id: invoiceId,
    p_registro: { entrada, sistemaInformatico },
    p_cuota_total: Number(dryRun.cuotaTotal),
    p_importe_total: Number(dryRun.importeTotal),
    p_serie: opciones.serie ?? null,
  })
  if (error) throw new ErrorEmision('rpc_emision', `sif_emitir_factura: ${error.message}`)
  const fila = (Array.isArray(data) ? data[0] : data) as FilaRpcEmision | undefined
  if (!fila) throw new ErrorEmision('rpc_emision', 'sif_emitir_factura no devolvió resultado')

  const { xmlPersistido, advertencias } = await fijarXmlVerificado(
    supabase, userId, fila.registro_id, fila.huella, 'alta'
  )

  return {
    sifActivo: true,
    invoiceId,
    registroId: fila.registro_id,
    numeroFiscal: fila.num_serie_factura,
    correlativo: Number(fila.correlativo),
    huella: fila.huella,
    fechaHoraHusoGenRegistro: fila.fecha_hora_huso_gen,
    primerRegistro: fila.primer_registro,
    tipoFactura: fila.tipo_factura,
    xmlPersistido,
    advertencias,
  }
}

/**
 * Anula una factura EMITIDA generando el registro de anulación encadenado
 * (D-12: la anulación sustituye al borrado; art. 11 RD 1007/2023).
 */
export async function anularFactura(
  supabase: SupabaseClient,
  userId: string,
  invoiceId: string,
  opciones: { refExterna?: string } = {}
): Promise<ResultadoAnulacion> {
  const config = await cargarConfig(supabase, userId)
  if (!config) return { sifActivo: false, motivo: 'El obligado no tiene configuración Verifactu (sif_config)' }
  if (!config.activo) return { sifActivo: false, motivo: 'Módulo Verifactu desactivado para este obligado' }
  if (config.modalidad !== 'verifactu') {
    throw new ErrorEmision('modalidad_no_soportada', 'La modalidad no-VERI*FACTU no está soportada en v1 (DEC-V14, docs/verifactu/DECISIONES.md)')
  }

  const invoice = await cargarInvoice(supabase, userId, invoiceId)
  if (invoice.verifactu_estado !== 'emitida' || !invoice.numero_fiscal) {
    throw new ErrorEmision(
      'no_emitida',
      `Solo se anulan facturas emitidas (estado actual: "${invoice.verifactu_estado}")`
    )
  }

  const sistemaInformatico = sistemaInformaticoParaEmitir(config.numero_instalacion)
  const entrada = facturaAppARegistroAnulacion(
    { invoice_number: invoice.numero_fiscal, date: invoice.date },
    { nif: config.nif_obligado, nombreRazon: config.nombre_razon },
    { refExterna: opciones.refExterna }
  )
  // Dry-run de validación (misma razón que en la emisión)
  construirRegistroAnulacion(entrada, { encadenamiento: { primerRegistro: true }, sistemaInformatico })

  const { data, error } = await supabase.rpc('sif_anular_factura', {
    p_user_id: userId,
    p_invoice_id: invoiceId,
    p_registro: { entrada, sistemaInformatico },
  })
  if (error) throw new ErrorEmision('rpc_anulacion', `sif_anular_factura: ${error.message}`)
  const fila = (Array.isArray(data) ? data[0] : data) as FilaRpcAnulacion | undefined
  if (!fila) throw new ErrorEmision('rpc_anulacion', 'sif_anular_factura no devolvió resultado')

  const { xmlPersistido, advertencias } = await fijarXmlVerificado(
    supabase, userId, fila.registro_id, fila.huella, 'anulacion'
  )

  return {
    sifActivo: true,
    invoiceId,
    registroId: fila.registro_id,
    numeroFiscalAnulado: fila.num_serie_factura,
    correlativo: Number(fila.correlativo),
    huella: fila.huella,
    fechaHoraHusoGenRegistro: fila.fecha_hora_huso_gen,
    xmlPersistido,
    advertencias,
  }
}
