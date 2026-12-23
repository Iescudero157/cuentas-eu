// Importes y columnas de los CSV del banco (23-dic-2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import { columnasCsv, decimalDeColumna, leerImporte } from '../importe-csv.ts'

const leer = (t) => leerImporte(t, decimalDeColumna([t]))

test('formato español e inglés', () => {
  const casos = {
    '12.50': 12.5, '12,50': 12.5, '12.5': 12.5, '1.234,56': 1234.56, '1,234.56': 1234.56,
    '1.234.567,89': 1234567.89, '1.234.567': 1234567, '1234.56': 1234.56, '1234': 1234, '0.125': 0.125, '1234.567': 1234.567,
  }
  for (const [t, n] of Object.entries(casos)) assert.equal(leer(t), n, t)
})

test('signo, moneda y espacios', () => {
  assert.equal(leer('-121,00 €'), -121)
  assert.equal(leer('− 12.50'), -12.5)
  assert.equal(leer('121.00-'), -121)
  assert.equal(leer('+5 EUR'), 5)
  assert.ok(Number.isNaN(leer('')))
  assert.ok(Number.isNaN(leer('abc')))
})

test('los importes dudosos se leen como el resto de la columna; sin pistas, en español', () => {
  assert.equal(leerImporte('1.234', decimalDeColumna(['1.234', '56,78'])), 1234)
  assert.equal(leerImporte('1,234', decimalDeColumna(['1,234', '56.78'])), 1234)
  assert.equal(leer('1.234'), 1234)
})

test('un campo entre comillas puede llevar el separador', () => {
  assert.deepEqual(columnasCsv('2026-12-10,"Hosting, dominio","-1.210,50"', ','), ['2026-12-10', 'Hosting, dominio', '-1.210,50'])
  assert.deepEqual(columnasCsv('a;"b ""c""";', ';'), ['a', 'b "c"', ''])
})
