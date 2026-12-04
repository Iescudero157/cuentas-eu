// V33 — Canje de una factura simplificada por una factura completa (4-dic-2026).
// Art. 15.6 RD 1619/2012 (el canje no es una rectificativa) y TipoFactura F3 de VERI*FACTU
// («factura emitida en sustitución de facturas simplificadas facturadas y declaradas», FacturasSustituidas).
import test from 'node:test'
import assert from 'node:assert/strict'

import { construirRegistroAlta, sistemaInformaticoKuentas } from '../registro-alta.ts'
import { ErrorEmision, prepararEntradaAlta } from '../emision.ts'
import { prepararEntradaSubsanacion } from '../subsanacion.ts'
import { construirBorradorCanje, motivoNoCanjeable } from '../canje.ts'
import { depurarCanjes } from '../../invoices/canjes.ts'
import { invoiceEmailTemplate } from '../../email/templates.ts'
import { invoicePDFDataFromRow } from '../../pdf/invoice-pdf-data.ts'
import { construirExportClassicConta } from '../../export-contable/classicconta.ts'
import { PRODUCTOR_PRUEBAS } from './helpers/productor-pruebas.mjs'
import { validarRegistroXsd } from './helpers/xsd-validator.mjs'

const CONFIG = {
  user_id: 'u-1',
  nif_obligado: 'B98407901',
  nombre_razon: 'Empresa Test SL',
  numero_instalacion: 'KU-TEST',
  modalidad: 'verifactu',
  entorno_aeat: 'pruebas',
  activo: true,
}
const SI = sistemaInformaticoKuentas(CONFIG.numero_instalacion, PRODUCTOR_PRUEBAS)
const CUANDO = new Date('2026-12-04T10:00:00+01:00')
const HOY = '2026-12-04'

/** Simplificada emitida (F2) cobrada por el TPV el 2-dic. */
const SIMPLIFICADA = {
  id: 'f2-1',
  user_id: 'u-1',
  number: 'S-2026-000003',
  numero_fiscal: 'S-2026-000003',
  date: '2026-12-02',
  fecha_operacion: null,
  due_date: '2026-12-02',
  verifactu_estado: 'emitida',
  tipo_factura: 'F2',
  items: [{ description: 'Servicio de prueba', quantity: 1, unitPrice: 40, total: 40 }],
  subtotal: 40,
  iva: 8.4,
  iva_rate: 21,
  irpf: 0,
  irpf_rate: 0,
  total: 48.4,
  operacion_exenta: null,
  exencion_detalle: null,
  status: 'cobrada',
  payment_method: 'tarjeta',
  payment_date: '2026-12-02',
}

const DATOS = { nombre: '  Cliente   Ejemplo SL ', nif: 'a58818501', domicilio: 'Calle Mayor 1, 28001 Madrid', email: 'admin@ejemplo.es' }

/** Fila del borrador F3 tal como la lee la emisión (FilaInvoice). */
function filaF3(extra = {}) {
  const b = construirBorradorCanje(SIMPLIFICADA, DATOS, HOY)
  return {
    id: 'f3-1',
    user_id: 'u-1',
    number: b.number,
    date: b.date,
    client_name: b.client_name,
    client_nif: b.client_nif,
    items: b.items,
    subtotal: b.subtotal,
    iva: b.iva,
    iva_rate: b.iva_rate,
    irpf: b.irpf,
    irpf_rate: b.irpf_rate,
    total: b.total,
    verifactu_estado: 'borrador',
    numero_fiscal: null,
    tipo_factura: 'F3',
    rectifica_invoice_id: null,
    tipo_rectificativa: null,
    operacion_exenta: null,
    fecha_operacion: b.fecha_operacion,
    ...extra,
  }
}

const esError = (codigo) => (e) => e instanceof ErrorEmision && e.codigo === codigo

test('borrador del canje: mismos conceptos e importes, F3, fecha de hoy y fecha de operación de la simplificada', () => {
  const b = construirBorradorCanje(SIMPLIFICADA, DATOS, HOY)
  assert.equal(b.tipo_factura, 'F3')
  assert.equal(b.sustituye_invoice_id, 'f2-1')
  assert.equal(b.number, 'CANJE-S-2026-000003')
  assert.equal(b.date, HOY)
  assert.equal(b.fecha_operacion, '2026-12-02')
  assert.deepEqual(b.items, SIMPLIFICADA.items)
  assert.deepEqual([b.subtotal, b.iva, b.iva_rate, b.irpf, b.irpf_rate, b.total], [40, 8.4, 21, 0, 0, 48.4])
  assert.equal(b.client_name, 'Cliente Ejemplo SL')
  assert.equal(b.client_nif, 'A58818501')
  assert.equal(b.client_address, 'Calle Mayor 1, 28001 Madrid')
  assert.equal(b.client_email, 'admin@ejemplo.es')
  // El cobro es el de la simplificada: no se crea otro
  assert.equal(b.status, 'cobrada')
  assert.equal(b.payment_method, 'tarjeta')
  assert.equal(b.payment_date, '2026-12-02')
  // Vencimiento nunca anterior a la fecha de la factura completa
  assert.equal(b.due_date, HOY)
})

test('borrador del canje: si la operación es de hoy no se indica fecha de operación; respeta la que ya tenía', () => {
  assert.equal(construirBorradorCanje({ ...SIMPLIFICADA, date: HOY }, DATOS, HOY).fecha_operacion, null)
  assert.equal(
    construirBorradorCanje({ ...SIMPLIFICADA, fecha_operacion: '2026-11-30' }, DATOS, HOY).fecha_operacion,
    '2026-11-30'
  )
})

test('solo se canjea una simplificada (F2) emitida, sin rectificar, anular ni canjear antes', () => {
  assert.equal(motivoNoCanjeable(SIMPLIFICADA), null)
  for (const [cambio, texto] of [
    [{ tipo_factura: 'F1' }, /ya es una factura completa/],
    [{ tipo_factura: 'F3' }, /ya es una factura completa/],
    [{ tipo_factura: 'R5' }, /rectificativa/],
    [{ verifactu_estado: 'sustituida' }, /ya se canjeó/],
    [{ verifactu_estado: 'rectificada' }, /rectificativas/],
    [{ verifactu_estado: 'anulada' }, /anulada/],
    [{ verifactu_estado: 'borrador', numero_fiscal: null }, /emitida/],
  ]) {
    assert.match(motivoNoCanjeable({ ...SIMPLIFICADA, ...cambio }), texto)
    assert.throws(() => construirBorradorCanje({ ...SIMPLIFICADA, ...cambio }, DATOS, HOY), esError('no_canjeable'))
  }
})

test('datos del cliente: nombre, NIF español válido y domicilio obligatorios; correo opcional pero válido', () => {
  const casos = [
    [{ nombre: 'A' }, 'nombre_requerido'],
    [{ nombre: 'x'.repeat(121) }, 'nombre_largo'],
    [{ nif: '' }, 'nif_invalido'],
    [{ nif: 'B12345678' }, 'nif_invalido'],
    [{ nif: 'FR12345678901' }, 'nif_invalido'],
    [{ domicilio: 'C/' }, 'domicilio_requerido'],
    [{ email: 'no-es-un-correo' }, 'email_invalido'],
  ]
  for (const [cambio, codigo] of casos) {
    assert.throws(() => construirBorradorCanje(SIMPLIFICADA, { ...DATOS, ...cambio }, HOY), esError(codigo), codigo)
  }
  assert.equal(construirBorradorCanje(SIMPLIFICADA, { ...DATOS, email: '' }, HOY).client_email, null)
})

test('registro F3: identifica a la simplificada en FacturasSustituidas y al destinatario, y valida contra el XSD', async () => {
  const entrada = prepararEntradaAlta(filaF3(), CONFIG, { hoy: HOY }, null, SIMPLIFICADA)
  assert.equal(entrada.tipoFactura, 'F3')
  assert.deepEqual(entrada.facturasSustituidas, [
    { idEmisorFactura: 'B98407901', numSerieFactura: 'S-2026-000003', fechaExpedicion: '2026-12-02' },
  ])
  assert.equal(entrada.destinatarios?.[0]?.nif, 'A58818501')

  const { xml } = construirRegistroAlta(entrada, {
    encadenamiento: { primerRegistro: true },
    sistemaInformatico: SI,
    fechaGeneracion: CUANDO,
  })
  assert.match(xml, /<sf:TipoFactura>F3<\/sf:TipoFactura>/)
  assert.match(xml, /<sf:FacturasSustituidas>\s*<sf:IDFacturaSustituida>/)
  assert.match(xml, /<sf:NumSerieFactura>S-2026-000003<\/sf:NumSerieFactura>/)
  assert.match(xml, /<sf:FechaExpedicionFactura>02-12-2026<\/sf:FechaExpedicionFactura>/)
  assert.match(xml, /<sf:FechaOperacion>02-12-2026<\/sf:FechaOperacion>/)
  assert.doesNotMatch(xml, /FacturasRectificadas|TipoRectificativa/)
  const r = await validarRegistroXsd(xml)
  assert.ok(r.valida, r.errores.join('\n'))
})

test('una F3 solo sale de un canje: sin simplificada sustituida no se emite', () => {
  const normal = filaF3({ tipo_factura: null })
  assert.throws(() => prepararEntradaAlta(normal, CONFIG, { hoy: HOY, tipoFactura: 'F3' }), esError('f3_solo_canje'))
  assert.throws(() => prepararEntradaAlta(filaF3(), CONFIG, { hoy: HOY }), esError('f3_solo_canje'))
})

test('canje: exige NIF válido del cliente, una F2 con número y no admite mezclarse con una rectificativa', () => {
  assert.throws(
    () => prepararEntradaAlta(filaF3({ client_nif: null }), CONFIG, { hoy: HOY }, null, SIMPLIFICADA),
    esError('nif_cliente_invalido')
  )
  assert.throws(
    () => prepararEntradaAlta(filaF3(), CONFIG, { hoy: HOY }, null, { ...SIMPLIFICADA, tipo_factura: 'F1' }),
    esError('sustituida_invalida')
  )
  assert.throws(
    () => prepararEntradaAlta(filaF3(), CONFIG, { hoy: HOY }, null, { ...SIMPLIFICADA, numero_fiscal: null }),
    esError('sustituida_invalida')
  )
  assert.throws(
    () => prepararEntradaAlta(filaF3({ rectifica_invoice_id: 'x' }), CONFIG, { hoy: HOY }, SIMPLIFICADA, SIMPLIFICADA),
    esError('canje_invalido')
  )
})

test('subsanación de una F3: repite FacturasSustituidas con el número definitivo', () => {
  const emitida = filaF3({ verifactu_estado: 'emitida', numero_fiscal: 'F-2026-000045', number: 'F-2026-000045' })
  const entrada = prepararEntradaSubsanacion(
    emitida,
    CONFIG,
    { num_serie_factura: 'F-2026-000045', estado_remision: 'rejected', tipo_factura: 'F3' },
    { hoy: HOY },
    null,
    SIMPLIFICADA
  )
  assert.equal(entrada.tipoFactura, 'F3')
  assert.equal(entrada.numSerieFactura, 'F-2026-000045')
  assert.equal(entrada.subsanacion, 'S')
  assert.equal(entrada.facturasSustituidas?.[0]?.numSerieFactura, 'S-2026-000003')
})

test('sumas por periodo: cada operación de un canje cuenta una sola vez, en el periodo de la simplificada', () => {
  const f2 = { id: 'f2', verifactu_estado: 'sustituida', tipo_factura: 'F2', total: 48.4 }
  const f3 = { id: 'f3', verifactu_estado: 'emitida', tipo_factura: 'F3', sustituye_invoice_id: 'f2', total: 48.4 }
  const otra = { id: 'f1', verifactu_estado: 'emitida', tipo_factura: 'F1', total: 100 }
  const ids = (r) => r.contables.map((f) => f.id)

  // Las dos en el periodo: cuenta la completa
  let r = depurarCanjes([f2, f3, otra])
  assert.deepEqual(ids(r), ['f3', 'f1'])
  assert.deepEqual(r.omitidas.map((o) => [o.fila.id, o.motivo]), [['f2', 'sustituida_en_periodo']])
  // Solo la simplificada (la completa es de un periodo posterior): cuenta la simplificada
  r = depurarCanjes([f2, otra])
  assert.deepEqual(ids(r), ['f2', 'f1'])
  // Solo la completa (la simplificada es de un periodo anterior): no se repite
  r = depurarCanjes([f3, otra])
  assert.deepEqual(ids(r), ['f1'])
  assert.deepEqual(r.omitidas.map((o) => [o.fila.id, o.motivo]), [['f3', 'sustituta_de_otro_periodo']])
  // El enlace puede venir aparte (consultas con columnas explícitas)
  const { sustituye_invoice_id: _quitado, ...f3SinColumna } = f3
  r = depurarCanjes([f2, f3SinColumna], new Map([['f3', 'f2']]))
  assert.deepEqual(ids(r), ['f3'])
  // Canje anulado: la simplificada vuelve a «emitida» y cuenta ella (las anuladas las quita antes la consulta)
  r = depurarCanjes([{ ...f2, verifactu_estado: 'emitida' }, { ...f3, verifactu_estado: 'anulada' }])
  assert.ok(ids(r).includes('f2'))
  assert.deepEqual(ids(depurarCanjes([{ ...f2, verifactu_estado: 'emitida' }])), ['f2'])
})

test('correo de la factura completa: dice a qué simplificada sustituye y, si ya está cobrada, no pide el pago', () => {
  const base = {
    to: 'admin@ejemplo.es', clientName: 'Cliente <Ejemplo>', issuerName: 'Empresa Test SL', invoiceNumber: 'F-2026-000045',
    invoiceDate: '04 de diciembre de 2026', dueDate: '04 de diciembre de 2026', total: 48.4,
    items: SIMPLIFICADA.items, subtotal: 40, iva: 8.4, ivaRate: 21, irpf: 0, irpfRate: 0, documento: 'factura',
  }
  const { html } = invoiceEmailTemplate({
    ...base,
    sustituye: 'Esta factura se expide en sustitución de la factura simplificada S-2026-000003, de 02 de diciembre de 2026.',
    pagada: true,
  })
  assert.match(html, /en sustitución de la factura simplificada S-2026-000003/)
  assert.match(html, /Consta como pagada/)
  assert.doesNotMatch(html, /vencimiento para el pago/)
  assert.match(html, /Cliente &lt;Ejemplo&gt;/)
  // Sin canje ni cobro, el correo de siempre
  const normal = invoiceEmailTemplate(base).html
  assert.match(normal, /vencimiento para el pago/)
  assert.doesNotMatch(normal, /sustitución/)
})

test('PDF: la completa imprime la simplificada sustituida y la simplificada, la factura que la sustituye', () => {
  const fila = {
    number: 'F-2026-000045', client_name: 'Cliente Ejemplo SL', client_nif: 'A58818501', client_address: 'Calle Mayor 1',
    date: HOY, due_date: HOY, status: 'cobrada', items: SIMPLIFICADA.items, subtotal: 40, iva: 8.4, iva_rate: 21,
    irpf: 0, irpf_rate: 0, total: 48.4, tipo_factura: 'F3', verifactu_estado: 'emitida',
  }
  const completa = invoicePDFDataFromRow(fila, null, null, null, null, {
    sustituye: { numero: 'S-2026-000003', fecha: '2026-12-02' },
    sustituidaPor: null,
  })
  assert.equal(completa.titulo, 'FACTURA')
  assert.deepEqual(completa.sustituye, { numero: 'S-2026-000003', fecha: '2026-12-02' })
  assert.equal(completa.rectifica, null)
  const simplificada = invoicePDFDataFromRow(
    { ...fila, number: 'S-2026-000003', tipo_factura: 'F2', verifactu_estado: 'sustituida' },
    null, null, null, null,
    { sustituye: null, sustituidaPor: { numero: 'F-2026-000045', fecha: HOY } }
  )
  assert.equal(simplificada.titulo, 'FACTURA SIMPLIFICADA')
  assert.deepEqual(simplificada.sustituidaPor, { numero: 'F-2026-000045', fecha: HOY })
  assert.equal(invoicePDFDataFromRow(fila, null).sustituye, null)
})

test('ClassicConta: las facturas omitidas por un canje se explican en los avisos y en el LEEME', () => {
  const r = construirExportClassicConta(
    [{
      numero: 'F-2026-000045', fecha: HOY, clienteNombre: 'Cliente Ejemplo SL', clienteNif: 'A58818501',
      clienteDireccion: null, clienteEmail: null, clienteId: null, base: 40, cuotaIva: 8.4, tipoIva: 21,
      retencionIrpf: 0, totalFactura: 48.4, rectificativa: false,
    }],
    { avisosPrevios: ['Factura simplificada S-2026-000003: no se exporta porque la sustituye una factura completa del mismo período.'] }
  )
  assert.equal(r.avisos.length, 1)
  assert.match(r.leemeTxt, /S-2026-000003: no se exporta/)
  assert.match(r.leemeTxt, /Canje de simplificadas \(F3\)/)
})
