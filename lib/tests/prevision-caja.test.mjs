// La previsión de caja es de Creator y Business desde el 1-feb-2027; el CSV del banco, el envío por correo y la
// exportación en CSV son gratis (Iván, 2-ene-2027). Los textos dicen lo mismo que el código.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { accesoPrevisionCaja, previsionCajaCerrada } from '../plan.ts'
import { calcularPrevision, rangoPrevision } from '../prevision-caja.ts'

const leer = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const ENERO = new Date('2027-01-31T23:59:59+01:00')
const FEBRERO = new Date('2027-02-01T00:00:00+01:00')

test('se cierra a las 00:00 del 1-feb-2027, hora de Madrid', () => {
  assert.equal(previsionCajaCerrada(ENERO), false)
  assert.equal(previsionCajaCerrada(FEBRERO), true)
})

test('los cuatro planes, el 31-ene y el 1-feb', () => {
  const esperado = { gratis: ['aviso', 'cerrada'], autonomo: ['aviso', 'cerrada'], creator: ['abierta', 'abierta'], business: ['abierta', 'abierta'] }
  for (const [plan, [antes, despues]] of Object.entries(esperado)) {
    const datos = { plan, plan_expires_at: plan === 'gratis' ? null : '2027-06-01T00:00:00Z' }
    assert.equal(accesoPrevisionCaja(datos, ENERO), antes, plan)
    assert.equal(accesoPrevisionCaja(datos, FEBRERO), despues, plan)
  }
  assert.equal(accesoPrevisionCaja(null, FEBRERO), 'cerrada')
})

test('un Creator caducado la conserva los 7 días de gracia y después no', () => {
  const datos = { plan: 'creator', plan_expires_at: '2027-02-10T10:00:00Z' }
  assert.equal(accesoPrevisionCaja(datos, new Date('2027-02-17T09:59:00Z')), 'abierta')
  assert.equal(accesoPrevisionCaja(datos, new Date('2027-02-17T10:00:00Z')), 'cerrada')
  assert.equal(accesoPrevisionCaja({ plan: 'creator', plan_expires_at: null }, FEBRERO), 'abierta')
})

test('el cálculo: seis meses reales y tres previstos, con cambio de año', () => {
  assert.deepEqual(rangoPrevision('2027-01-31'), { desde: '2026-08-01', antesDe: '2027-02-01' })
  assert.deepEqual(rangoPrevision('2027-12-05'), { desde: '2027-07-01', antesDe: '2028-01-01' })
  const p = calcularPrevision([
    { type: 'ingreso', amount: '3000.00', date: '2026-11-03' },
    { type: 'ingreso', amount: 600, date: '2027-01-31' },
    { type: 'gasto', amount: 900, date: '2026-12-31' },
    { type: 'ingreso', amount: 9999, date: '2026-07-31' },
  ], '2027-01-31')
  assert.deepEqual(p.reales.map((m) => m.mes), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'])
  const base = p.escenarios.find((e) => e.id === 'base')
  assert.deepEqual(base.previstos, ['2027-02', '2027-03', '2027-04'].map((mes) => ({ mes, ingresos: 1200, gastos: 300 })))
  const conservador = p.escenarios.find((e) => e.id === 'conservador')
  assert.deepEqual(conservador.previstos[0], { mes: '2027-02', ingresos: 960, gastos: 315 })
  const vacia = calcularPrevision([], '2027-01-31')
  assert.ok(vacia.escenarios.every((e) => e.ingresosMes === 0 && e.gastosMes === 0))
})

test('el servidor mira el plan antes de leer los movimientos, y lo que es gratis no lo mira', () => {
  const ruta = leer('app/api/cashflow/route.ts')
  const puerta = ruta.indexOf('status: 402')
  assert.ok(puerta > 0 && puerta < ruta.indexOf('.from("transactions")'))
  assert.match(leer('app/dashboard/cashflow/page.tsx'), /fetch\("\/api\/cashflow"/)
  assert.doesNotMatch(leer('app/dashboard/cashflow/page.tsx'), /useTransactions/)
  for (const f of ['app/api/transactions/route.ts', 'app/api/invoices/[id]/email/route.ts']) {
    assert.doesNotMatch(leer(f), /planEfectivo|esPlanDePago|accesoPrevisionCaja/, f)
  }
})

test('/precios y la portada ponen cada función en su plan', () => {
  const trozo = (t, desde, hasta) => t.slice(t.indexOf(desde), hasta ? t.indexOf(hasta) : t.indexOf('];', t.indexOf(desde)))
  for (const [f, marca] of [['app/precios/page.tsx', (n) => `name: "${n}"`], ['app/page.tsx', (n) => `name: "${n}"`]]) {
    const t = leer(f)
    const gratis = trozo(t, marca('Gratis'), marca('Autónomo')).split('unavailable:')[0]
    const autonomo = trozo(t, marca('Autónomo'), marca('Creator'))
    const creator = trozo(t, marca('Creator'), marca('Business'))
    for (const re of [/CSV de(l| tu) banco/, /Envío de facturas por email/, /Exportación.* en CSV/]) assert.match(gratis, re, f)
    assert.doesNotMatch(gratis, /[Pp]revisión de caja/, f)
    assert.match(autonomo, /Facturas ilimitadas[\s\S]*con IA[\s\S]*sin el pie de Kuentas/, f)
    assert.doesNotMatch(autonomo + creator, /CSV|por email"/, f)
    assert.match(creator, /Previsión de caja a 3 meses/, f)
  }
  for (const f of ['app/page.tsx', 'app/layout.tsx', 'app/precios/page.tsx', 'app/precios/layout.tsx', 'app/dashboard/layout.tsx', 'app/dashboard/cashflow/page.tsx']) {
    assert.doesNotMatch(leer(f), /cash flow/i, f)
  }
})
