// Revisión independiente de la segunda lectura (23-dic-2026, V1225-22-REV): lo que se le escapó.
import test from 'node:test'
import assert from 'node:assert/strict'
import { esPersonaJuridica, textoDificilJustificacion } from '../tax-calculator.ts'
import { retencionPorDefecto } from '../invoices/retencion-perfil.ts'
import { parseCSV } from '../invoices/extracto-csv.ts'

test('un autónomo no pasa por sociedad: NIF con el prefijo ES o texto que no es un NIF', () => {
  for (const nif of ['ES47234567B', 'ES-47234567-B', 'ESX1234567L', 'Pendiente', 'autónomo', 'B123']) {
    assert.equal(esPersonaJuridica(nif), false, nif)
    assert.equal(retencionPorDefecto({ nif, retencion_irpf: 15 }), 15, nif)
  }
  for (const nif of ['B12345674', 'ESB12345674', 'es b-12345674', 'P1234567D']) assert.equal(esPersonaJuridica(nif), true, nif)
})

test('comunidades de bienes y sociedades civiles: su retención es la del perfil (art. 89.2 LIRPF)', () => {
  assert.equal(retencionPorDefecto({ nif: 'E12345678', retencion_irpf: 15 }), 15)
  assert.equal(retencionPorDefecto({ nif: 'J12345678', retencion_irpf: 7 }), 7)
  assert.equal(retencionPorDefecto({ nif: 'E12345678', retencion_irpf: 0 }), 0)
  assert.equal(retencionPorDefecto({ nif: 'B12345674', retencion_irpf: 15 }), 0)
})

test('en 2027 se sigue diciendo el 10 % del 4T de 2026, que se presenta en enero', () => {
  assert.match(textoDificilJustificacion(2026), /10 % y 3\.000 €/)
  assert.match(textoDificilJustificacion(2027), /cuarto trimestre de 2026.*10 % y 3\.000 €/)
  assert.doesNotMatch(textoDificilJustificacion(2028), /2026/)
})

test('CSV con «Valor» como fecha y cargos y abonos aparte: la fecha no se lee como importe', () => {
  const csv = 'Fecha;Valor;Concepto;Debe;Haber;Saldo\n01/12/2026;02/12/2026;Luz;60,50;;100,00\n03/12/2026;03/12/2026;Cobro;;121,00;221,00\n'
  assert.deepEqual(parseCSV(csv).map((r) => [r.type, r.amount, r.valid]), [['gasto', 60.5, true], ['ingreso', 121, true]])
  // Sin columna de importe, «Valor» solo vale si no son fechas
  assert.equal(parseCSV('Fecha;Valor;Concepto\n01/12/2026;02/12/2026;Luz\n')[0].valid, false)
  assert.equal(parseCSV('Fecha;Concepto;Valor\n01/12/2026;Luz;-60,50\n')[0].amount, 60.5)
})

test('CSV separado por comas con el decimal en coma y sin comillas: fila no válida, no un importe sin céntimos', () => {
  assert.equal(parseCSV('fecha,concepto,importe\n01/12/2026,Luz,-60,50\n')[0].valid, false)
  assert.equal(parseCSV('fecha,concepto,importe\n01/12/2026,Luz,-60.50,\n')[0].valid, true)
})
