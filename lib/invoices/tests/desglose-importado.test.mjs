// Base e IVA de los movimientos importados por CSV o por foto (23-dic-2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import { desgloseTicket, separarIva } from '../desglose-importado.ts'

test('un importe con IVA incluido se separa y siempre suma el total', () => {
  assert.deepEqual(separarIva(121, 21), { base: 100, iva: 21 })
  assert.deepEqual(separarIva(110, 10), { base: 100, iva: 10 })
  assert.deepEqual(separarIva(80, 0), { base: 80, iva: 0 })
  for (const t of [0.01, 9.99, 19.95, 1290]) {
    const { base, iva } = separarIva(t, 21)
    assert.equal(Math.round((base + iva) * 100), Math.round(t * 100))
  }
})

const ticket = { subtotal: 100, iva_rate: 21, iva_amount: 21, total: 121 }

test('ticket: se guarda la base, no el total', () => {
  assert.deepEqual(desgloseTicket(ticket, ticket), { base: 100, iva: 21 })
})

test('ticket con varios tipos y factura con retención: se respeta lo que dice el documento', () => {
  const mixto = { subtotal: 30, iva_rate: 21, iva_amount: 4.1, total: 34.1 }
  assert.deepEqual(desgloseTicket(mixto, mixto), { base: 30, iva: 4.1 })
  const retencion = { subtotal: 1000, iva_rate: 21, iva_amount: 210, total: 1060 }
  assert.deepEqual(desgloseTicket(retencion, retencion), { base: 1000, iva: 210 })
})

test('si el usuario corrige el total o el tipo, se recalculan base y cuota', () => {
  assert.deepEqual(desgloseTicket({ ...ticket, total: 242 }, ticket), { base: 200, iva: 42 })
  assert.deepEqual(desgloseTicket({ ...ticket, iva_rate: 10 }, ticket), { base: 110, iva: 11 })
  assert.deepEqual(desgloseTicket({ ...ticket, iva_rate: 0 }, ticket), { base: 121, iva: 0 })
})

test('datos incompletos o que no cuadran', () => {
  const soloTotal = { subtotal: null, iva_rate: 21, iva_amount: null, total: 121 }
  assert.deepEqual(desgloseTicket(soloTotal, soloTotal), { base: 100, iva: 21 })
  const soloBase = { subtotal: 100, iva_rate: 21, iva_amount: null, total: null }
  assert.deepEqual(desgloseTicket(soloBase, soloBase), { base: 100, iva: 21 })
  const malLeido = { subtotal: 121, iva_rate: 21, iva_amount: 21, total: 121 }
  assert.deepEqual(desgloseTicket(malLeido, malLeido), { base: 100, iva: 21 })
})

test('sin tipo de IVA en el documento no se supone el 21 %: se guarda cuando la persona lo elige', () => {
  const igic = { subtotal: null, iva_rate: null, iva_amount: null, total: 107 }
  assert.equal(desgloseTicket(igic, igic), null)
  assert.deepEqual(desgloseTicket({ ...igic, iva_rate: 0 }, igic), { base: 107, iva: 0 })
  assert.deepEqual(desgloseTicket({ ...igic, iva_rate: 10 }, igic), { base: 97.27, iva: 9.73 })
  const noCuadra = { subtotal: 100, iva_rate: null, iva_amount: null, total: 107 }
  assert.equal(desgloseTicket(noCuadra, noCuadra), null)
  assert.equal(desgloseTicket({}, {}), null)
  // Exenta: la cuota es cero y el documento cuadra, no hay nada que elegir
  const exenta = { subtotal: 50, iva_rate: null, iva_amount: 0, total: 50 }
  assert.deepEqual(desgloseTicket(exenta, exenta), { base: 50, iva: 0 })
})
