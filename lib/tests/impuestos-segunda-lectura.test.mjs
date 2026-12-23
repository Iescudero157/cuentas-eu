// Segunda lectura de las previsiones 303/130 (23-dic-2026, V1225-22): compensación del IVA entre trimestres,
// gastos de difícil justificación, sociedades sin 130 y casos de contraste calculados a mano desde la norma.
import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateYearTaxes, dificilJustificacion, esPersonaJuridica, getFiscalAlerts } from '../tax-calculator.ts'

const F = (subtotal, iva, o = {}) => ({ subtotal, iva, irpf: 0, date: '2026-11-10', verifactuEstado: 'emitida', ...o })
const G = (amount, iva, date = '2026-11-12') => ({ id: 'g', type: 'gasto', description: 'Gasto', amount, iva, date, source: 'banco' })
const q = (tx, inv, n = 4, opc) => calculateYearTaxes(tx, inv, 2026, opc)[n - 1]

test('303: tipos del 21, 10 y 4 %, exentas y rectificativa en negativo (arts. 80, 90 y 91 LIVA)', () => {
  assert.equal(q([], [F(1000, 210), F(500, 50), F(200, 8)]).ivaRepercutido, 268)
  assert.deepEqual([q([], [F(1000, 0)]).ivaRepercutido, q([], [F(1000, 0)]).baseConIva], [0, 0])
  assert.equal(q([], [F(1000, 210), F(-200, -42)]).ivaRepercutido, 168)
  assert.equal(q([G(100, 21)], [F(1000, 210)]).ivaAPagar, 189)
})

test('303: un trimestre negativo queda a compensar y no se paga nada (art. 99.Cinco LIVA)', () => {
  const t = q([G(2000, 420)], [F(1000, 210)])
  assert.deepEqual([t.ivaResultado, t.ivaAPagar, t.ivaACompensar], [-210, 0, 210])
})

test('303: lo que queda a compensar baja el pago de los trimestres siguientes del mismo año', () => {
  const t = calculateYearTaxes([G(2380.95, 500, '2026-08-01')], [F(1428.57, 300), F(1000, 210, { date: '2026-12-01' })], 2026)
  assert.deepEqual([t[2].ivaAPagar, t[2].ivaACompensar], [0, 500])
  assert.deepEqual([t[3].ivaResultado, t[3].ivaCompensado, t[3].ivaAPagar, t[3].ivaACompensar], [510, 500, 10, 0])
  const queda = calculateYearTaxes([G(2380.95, 500, '2026-08-01')], [F(1428.57, 300)], 2026)[3]
  assert.deepEqual([queda.ivaCompensado, queda.ivaAPagar, queda.ivaACompensar], [300, 0, 200])
})

test('303: una rectificativa sola en el trimestre deja la cuota a favor', () => {
  const t = q([], [F(-200, -42)])
  assert.deepEqual([t.ivaRepercutido, t.ivaAPagar, t.ivaACompensar], [-42, 0, 42])
})

test('130: gastos de difícil justificación, 5 % con tope de 2.000 € (art. 30 RIRPF)', () => {
  assert.equal(dificilJustificacion(6000, 2026, 1), 300)
  assert.equal(dificilJustificacion(50000, 2025, 4), 2000)
  assert.equal(dificilJustificacion(-500, 2026, 4), 0)
  assert.equal(dificilJustificacion(6000, 2027, 4), 300)
})

test('130: en el 4T de 2026 son el 10 % con tope de 3.000 € (DA 67.ª LIRPF, RDL 43/2026)', () => {
  assert.equal(dificilJustificacion(6000, 2026, 4), 600)
  assert.equal(dificilJustificacion(40000, 2026, 4), 3000)
  // 10.000 de ingresos y 4.000 de gastos en el 1T: 20 % de 5.700 = 1.140; en el 4T, 20 % de 5.400 = 1.080
  const t = calculateYearTaxes([G(4000, 0, '2026-02-01')], [F(10000, 2100, { date: '2026-01-15' })], 2026)
  assert.deepEqual([t[0].irpfAPagar, t[0].irpfAPagarSimplificada], [1200, 1140])
  assert.deepEqual([t[3].dificilJustificacion, t[3].irpfAPagar, t[3].irpfAPagarSimplificada], [600, 0, 0])
  const tope = q([], [F(40000, 8400)])
  assert.deepEqual([tope.dificilJustificacion, tope.irpfAPagar, tope.irpfAPagarSimplificada], [3000, 8000, 7400])
})

test('130: acumulado, retenciones y pagos anteriores (art. 110 RIRPF, casillas 04 a 07)', () => {
  const dos = [F(10000, 2100, { date: '2026-01-15' }), F(10000, 2100, { date: '2026-04-15' })]
  assert.equal(q([G(4000, 0, '2026-02-01'), G(4000, 0, '2026-05-01')], dos, 2).irpfAPagar, 1200)
  assert.equal(q([G(2000, 0)], [F(10000, 2100, { irpf: 1500 })]).irpfAPagar, 100)
  assert.equal(q([G(8000, 0)], [F(10000, 2100, { irpf: 1500 })]).irpfAPagar, 0)
  const rect = q([], [F(1000, 210, { irpf: 150 }), F(-200, -42, { irpf: -30 })])
  assert.deepEqual([rect.ingresosAcumulados, rect.retencionesAcumuladas], [800, 120])
})

test('sociedades y demás entidades: sin modelo 130 ni Renta', () => {
  for (const nif of ['B12345674', 'A58818501', 'E12345678', 'J1234567A', ' b-12345674 ']) assert.ok(esPersonaJuridica(nif), nif)
  for (const nif of ['47234567B', 'X1234567L', 'K1234567A', '', null, undefined]) assert.ok(!esPersonaJuridica(nif), String(nif))
  const t = q([], [F(10000, 2100)], 4, { sin130: true })
  assert.deepEqual([t.ivaAPagar, t.irpfAPagar, t.irpfAPagarSimplificada, t.totalImpuestos], [2100, 0, 0, 2100])
  const a = getFiscalAlerts('2026-12-23', { sin130: true })
  assert.deepEqual(a.map((x) => x.modelo).sort(), ['Modelo 303', 'Modelo 390'])
  assert.ok(!getFiscalAlerts('2027-05-01', { sin130: true }).some((x) => x.modelo === 'Modelo 100'))
})

test('fechas: la factura del 31 de diciembre cobrada en enero es del 4T; plazos de enero de 2027', () => {
  const cobro = { id: 'c', type: 'ingreso', description: 'Cobro factura FACT-2026-009 — Cliente', amount: 1060, iva: 210, date: '2027-01-15', source: 'banco' }
  const f = F(1000, 210, { date: '2026-12-31' })
  assert.equal(calculateYearTaxes([cobro], [f], 2026)[3].ivaRepercutido, 210)
  assert.equal(calculateYearTaxes([cobro], [f], 2027)[0].ivaRepercutido, 0)
  // Calendario del contribuyente 2027 de la AEAT: 303, 130 y 390 del 4T, hasta el lunes 1 de febrero
  assert.ok(getFiscalAlerts('2027-01-02').every((x) => x.dueDate === '2027-02-01'))
  assert.equal(getFiscalAlerts('2027-04-01').find((x) => x.modelo === 'Modelo 303').dueDate, '2027-04-20')
})
