// El trimestre que se presenta no desaparece al cambiar de trimestre ni de año (23-dic-2026, V1225-28).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fiscal from '../tax-calculator.ts'

const { calculateYearTaxes, getFiscalAlerts, periodosFiscales, textoDificilJustificacion, textoPeriodo } = fiscal

/** Lo que enseña Impuestos al abrirse un día: el trimestre en plazo o, si no hay, el trimestre en curso. */
const alAbrir = (hoy) => {
  const p = periodosFiscales(hoy)
  return { ...(p.enPlazo ? p.anterior : p.enCurso), enPlazo: p.enPlazo, limite: p.limite }
}

const CASOS = [
  // hoy, trimestre y año que se abren, en plazo, límite del trimestre anterior
  ['2026-12-31', 4, 2026, false, '2026-10-20'],
  ['2027-01-01', 4, 2026, true, '2027-02-01'],
  ['2027-01-30', 4, 2026, true, '2027-02-01'],
  ['2027-02-01', 4, 2026, true, '2027-02-01'],
  ['2027-02-02', 1, 2027, false, '2027-02-01'],
  ['2027-04-01', 1, 2027, true, '2027-04-20'],
  ['2027-04-20', 1, 2027, true, '2027-04-20'],
  ['2027-04-21', 2, 2027, false, '2027-04-20'],
]
for (const [hoy, trimestre, year, enPlazo, limite] of CASOS) {
  test(`el ${hoy} se abre en el ${trimestre}T de ${year}`, () => {
    assert.deepEqual(alAbrir(hoy), { trimestre, year, enPlazo, limite })
  })
}

test('el plazo de la pantalla es el del calendario fiscal, todos los días de dos años', () => {
  for (let d = Date.UTC(2026, 0, 1); d < Date.UTC(2028, 0, 1); d += 86_400_000) {
    const hoy = new Date(d).toISOString().slice(0, 10)
    const { anterior, limite, enPlazo } = periodosFiscales(hoy)
    const aviso = getFiscalAlerts(hoy).find((a) => a.modelo === 'Modelo 303' && a.description.includes(`(${anterior.trimestre}T ${anterior.year})`))
    assert.equal(Boolean(aviso), enPlazo, hoy)
    if (aviso) assert.equal(aviso.dueDate, limite, hoy)
  }
})

test('en enero, el 4T de 2026 sale con las mismas cifras que el 31 de diciembre', () => {
  const factura = (date, subtotal, o = {}) => ({ subtotal, iva: subtotal * 0.21, irpf: subtotal * 0.15, date, ...o })
  const mov = (type, date, amount, iva, description = 'Apunte') => ({ id: date, type, description, amount, iva, date, source: 'banco' })
  const facturas = [factura('2026-02-10', 3000), factura('2026-08-05', 1200), factura('2026-11-20', 2000), factura('2026-12-31', 800)]
  const movimientos = [mov('gasto', '2026-03-01', 400, 84), mov('gasto', '2026-12-15', 300, 63), mov('ingreso', '2026-10-05', 500, 105)]
  const ver = (hoy, tx, inv) => {
    const { year, trimestre } = alAbrir(hoy)
    return calculateYearTaxes(tx, inv, year)[trimestre - 1]
  }
  const el31 = ver('2026-12-31', movimientos, facturas)
  assert.equal(el31.ivaAPagar, 630) // 21 % de 2.800 + 105 − 63
  assert.ok(el31.irpfAPagar > 0)
  // Ya hay apuntes de 2027, entre ellos el cobro de una factura de diciembre
  const enEnero = [...movimientos, mov('ingreso', '2027-01-08', 906, 168, 'Cobro factura F-4 — Cliente'), mov('gasto', '2027-01-02', 50, 10.5)]
  for (const hoy of ['2027-01-01', '2027-01-30', '2027-02-01']) {
    assert.deepEqual(ver(hoy, enEnero, [factura('2027-01-04', 999), ...facturas]), el31, hoy)
  }
})

test('la pantalla dice qué trimestre se ve y hasta cuándo se presenta', () => {
  assert.equal(textoPeriodo(periodosFiscales('2027-01-10'), 'anterior'), 'Estás viendo el 4T de 2026: se presenta hasta el 1 de febrero de 2027.')
  assert.equal(
    textoPeriodo(periodosFiscales('2027-01-10'), 'enCurso'),
    'Estás viendo el 1T de 2027, el trimestre en curso. El 4T de 2026 se presenta hasta el 1 de febrero de 2027.'
  )
  assert.equal(textoPeriodo(periodosFiscales('2027-02-02'), 'enCurso'), 'Estás viendo el 1T de 2027, el trimestre en curso.')
  assert.equal(textoPeriodo(periodosFiscales('2027-02-02'), 'anterior'), 'Estás viendo el 4T de 2026: su plazo terminó el 1 de febrero de 2027.')
})

test('la regla del 10 % se dice con el año al que se aplica', () => {
  assert.match(textoDificilJustificacion(2026), /cuarto trimestre de 2026.*10 % y 3\.000 €/)
  assert.doesNotMatch(textoDificilJustificacion(2027), /2026/)
})
