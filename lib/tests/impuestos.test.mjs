// Previsiones 303/130 y calendario fiscal (23-dic-2026), con los casos que notificó Aurio.
import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateYearTaxes, esCobroDeFactura, getCurrentQuarter, getFiscalAlerts } from '../tax-calculator.ts'

const factura = (o = {}) => ({ subtotal: 1000, iva: 210, irpf: 150, date: '2026-12-10', ...o })
const mov = (o = {}) => ({ id: 'x', type: 'ingreso', description: 'Trabajo', amount: 500, iva: 105, date: '2026-11-15', source: 'banco', ...o })
const cobro = mov({ description: 'Cobro factura FACT-2026-001 — Cliente', amount: 1060, iva: 210, date: '2026-12-20' })

test('ingreso de 500 € y factura de 1.000 € + 210 − 150 cobrada: 303 = 315, 130 = 150', () => {
  const q4 = calculateYearTaxes([mov(), cobro], [factura()], 2026)[3]
  assert.equal(q4.ingresosBrutos, 1500)
  assert.equal(q4.ivaAPagar, 315)
  assert.equal(q4.retenciones, 150)
  assert.equal(q4.irpfAPagar, 150) // 20 % de 1.500 = 300, menos 150 retenidos
  assert.equal(q4.totalImpuestos, 465)
})

test('la factura cuenta en su trimestre aunque no esté cobrada, y el cobro posterior no la repite', () => {
  const f = factura({ date: '2026-09-30' })
  const sinCobrar = calculateYearTaxes([], [f], 2026)
  assert.equal(sinCobrar[2].ivaAPagar, 210)
  assert.deepEqual(calculateYearTaxes([cobro], [f], 2026), sinCobrar)
})

test('manda la fecha de la operación sobre la de la factura', () => {
  const t = calculateYearTaxes([], [factura({ date: '2026-10-02', fechaOperacion: '2026-09-30' })], 2026)
  assert.equal(t[2].ivaRepercutido, 210)
  assert.equal(t[3].ivaRepercutido, 0)
})

test('130 acumulado: descuenta pagos anteriores y compensa pérdidas del mismo año', () => {
  const t = calculateYearTaxes(
    [mov({ amount: 1000, date: '2026-02-01' }), mov({ type: 'gasto', amount: 400, iva: 0, date: '2026-05-01' }), mov({ amount: 1000, date: '2026-08-01' })],
    [], 2026)
  assert.deepEqual(t.map((q) => q.irpfAPagar), [200, 0, 120, 0]) // 3T: 20 % de 1.600 − 200
  assert.equal(t[2].pagosAnteriores, 200)
})

test('anuladas fuera, rectificativa por diferencias con su signo y canje F3 una sola vez', () => {
  const t = calculateYearTaxes([], [
    factura(),
    factura({ verifactuEstado: 'anulada' }),
    factura({ subtotal: -200, iva: -42, irpf: -30, verifactuEstado: 'emitida' }),
    factura({ subtotal: 100, iva: 21, irpf: 0, verifactuEstado: 'sustituida' }),
    factura({ subtotal: 100, iva: 21, irpf: 0, verifactuEstado: 'emitida', sustituyeInvoiceId: 'a' }),
  ], 2026)[3]
  assert.deepEqual([t.ingresosBrutos, t.ivaRepercutido, t.retenciones], [900, 189, 120])
})

test('facturas exentas: ingreso para el 130, fuera de la base con IVA del 303', () => {
  const t = calculateYearTaxes([], [factura({ iva: 0 })], 2026)[3]
  assert.deepEqual([t.ingresosBrutos, t.baseConIva], [1000, 0])
})

test('solo se reconocen los cobros que crea la app', () => {
  assert.ok(esCobroDeFactura(cobro))
  assert.ok(!esCobroDeFactura(mov({ description: 'Cobro factura de noviembre' })))
})

test('en diciembre salen el 303, el 130 y el 390 del 4T, con el plazo del sábado 30 pasado al lunes', () => {
  const a = getFiscalAlerts('2026-12-23')
  assert.deepEqual(a.map((x) => x.modelo).sort(), ['Modelo 130', 'Modelo 303', 'Modelo 390'])
  assert.ok(a.every((x) => x.dueDate === '2027-02-01' && x.daysLeft === 40 && !x.urgent))
})

test('en enero siguen los tres del ejercicio anterior; el último día faltan 0 y al siguiente ya no salen', () => {
  assert.equal(getFiscalAlerts('2027-01-10').length, 3)
  const ultimo = getFiscalAlerts('2027-02-01').filter((x) => x.description.includes('2026'))
  assert.equal(ultimo.length, 3)
  assert.ok(ultimo.every((x) => x.daysLeft === 0 && x.urgent))
  assert.ok(!getFiscalAlerts('2027-02-02').some((x) => x.description.includes('2026') && x.modelo !== 'Modelo 100'))
})

test('trimestre actual', () => {
  assert.deepEqual(['2026-03-31', '2026-04-01', '2026-12-23'].map((d) => getCurrentQuarter(d)), [1, 2, 4])
})
