// Modelo 130 desde 2027 (RDL 43/2026, BOE-A-2026-24701, convalidado: BOE-A-2026-27040): 19 % por debajo de 250.000 €
// (art. 101.11.a LIRPF) y exención por debajo de 85.000 € (art. 109.2 RIRPF).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TRAMOS_CIFRA_NEGOCIOS, anoCifraNegocios, calculateYearTaxes, textoSinObligacion130, textoTipo, textoTipo130, tipoPagoFraccionado,
} from '../tax-calculator.ts'

const tramoDe = (importe) => TRAMOS_CIFRA_NEGOCIOS.filter((t) => t.desde !== null && importe >= t.desde && importe < t.hasta).map((t) => t.id)
const mov = (o = {}) => ({ id: 'x', type: 'ingreso', description: 'Trabajo', amount: 10000, iva: 2100, date: '2027-02-01', source: 'banco', ...o })
const calcular = (year, tramo) =>
  calculateYearTaxes([mov({ date: `${year}-02-01` }), mov({ date: `${year}-05-01` })], [], year, { tramo })

for (const [importe, tramo, tipo, avisa] of [
  [0, 'menos85', 0.19, true],
  [84999.99, 'menos85', 0.19, true],
  [85000, 'menos250', 0.19, false],
  [85000.01, 'menos250', 0.19, false],
  [249999.99, 'menos250', 0.19, false],
  [250000, 'desde250', 0.2, false],
  [250000.01, 'desde250', 0.2, false],
]) {
  test(`cifra de negocios de ${importe} €: ${tipo * 100} % en 2027${avisa ? ' y aviso de los 85.000 €' : ''}`, () => {
    assert.deepEqual(tramoDe(importe), [tramo])
    assert.equal(tipoPagoFraccionado(2027, tramo), tipo)
    assert.equal(textoSinObligacion130(2027, tramo) !== null, avisa)
  })
}

test('2027 al 19 %: casillas 04, 05 y 07 de dos trimestres, también en simplificada', () => {
  const [q1, q2] = calcular(2027, 'menos250')
  assert.deepEqual([q1.cuotaAcumulada, q1.irpfAPagar], [1900, 1900])
  assert.deepEqual([q2.cuotaAcumulada, q2.pagosAnteriores, q2.irpfAPagar], [3800, 1900, 1900])
  assert.equal(q1.irpfAPagarSimplificada, 1805) // 19 % de 10.000 − 5 %
  assert.equal(calcular(2027, 'sinActividad')[0].irpfAPagar, 1900)
  assert.equal(textoTipo(q1.tipoPagoFraccionado), '19 %')
})

test('2027 desde 250.000 € o sin el dato: 20 %, y sin el dato se dice', () => {
  assert.equal(calcular(2027, 'desde250')[0].irpfAPagar, 2000)
  assert.equal(calcular(2027, null)[0].irpfAPagar, 2000)
  assert.match(textoTipo130(2027, null), /no has indicado tu cifra de 2025, está calculado con el 20 %/)
  assert.match(textoSinObligacion130(2027, null), /Puede que en 2027 no tengas que presentar el 130/)
})

test('2026 no cambia: 20 % se indique lo que se indique, y sin avisos de 2027', () => {
  for (const { id } of TRAMOS_CIFRA_NEGOCIOS) {
    assert.deepEqual(calcular(2026, id), calcular(2026, undefined))
    assert.equal(textoTipo130(2026, id), null)
    assert.equal(textoSinObligacion130(2026, id), null)
  }
  const q = calcular(2026, 'menos85')
  assert.deepEqual([q[0].irpfAPagar, q[1].irpfAPagar, q[3].tipoPagoFraccionado], [2000, 2000, 0.2])
})

test('se mira el año de dos antes: la Renta del año anterior aún está en plazo en abril', () => {
  assert.equal(anoCifraNegocios(2027), 2025)
  assert.equal(anoCifraNegocios(2028), 2026)
})
