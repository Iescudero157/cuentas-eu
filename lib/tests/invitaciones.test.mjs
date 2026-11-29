// Programa de invitaciones (29-nov-2026): decisiones del cron y premio del padrino (lib/invitaciones.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decidirInvitacion,
  premioPadrino,
  normalizarEmail,
  normalizarCodigo,
  esCuentaExcluida,
  enlaceInvitacion,
  invitacionDelAlta,
  MAX_PREMIOS_12_MESES,
} from '../invitaciones.ts'

const AHORA = new Date('2026-12-01T10:00:00Z')
const base = () => ({
  ahora: AHORA,
  altaInvitado: new Date('2026-11-20T10:00:00Z'),
  emailConfirmado: true,
  emailInvitado: 'nueva@ejemplo.es',
  nifInvitado: '12345678Z',
  nifValido: true,
  primeraEmision: new Date('2026-11-25T10:00:00Z'),
  nifEnOtraCuenta: false,
  yaPremiado: false,
  padrino: { plan: 'gratis', plan_expires_at: null },
  emailPadrino: 'padrino@ejemplo.es',
  nifPadrino: '',
  premiosPadrino12Meses: 0,
  excluir: '',
})

test('premia cuando el invitado lo cumple todo dentro del plazo', () => {
  assert.deepEqual(decidirInvitacion(base()), { accion: 'premiar' })
})

test('espera mientras falte algo y no haya pasado el plazo', () => {
  assert.deepEqual(decidirInvitacion({ ...base(), primeraEmision: null }), { accion: 'esperar' })
  assert.deepEqual(decidirInvitacion({ ...base(), emailConfirmado: false }), { accion: 'esperar' })
  assert.deepEqual(decidirInvitacion({ ...base(), nifInvitado: '', nifValido: false }), { accion: 'esperar' })
})

test('descarta al pasar los 60 días o si la primera factura llegó tarde', () => {
  const sinFactura = { ...base(), ahora: new Date('2027-01-20T10:00:00Z'), primeraEmision: null }
  assert.deepEqual(decidirInvitacion(sinFactura), { accion: 'descartar', motivo: 'plazo_vencido' })
  const tarde = { ...base(), ahora: new Date('2027-01-25T10:00:00Z'), primeraEmision: new Date('2027-01-24T10:00:00Z') }
  assert.deepEqual(decidirInvitacion(tarde), { accion: 'descartar', motivo: 'plazo_vencido' })
})

test('un premio por NIF y email, nada a uno mismo y tope de 6 en 12 meses', () => {
  assert.equal(decidirInvitacion({ ...base(), nifPadrino: '12345678Z' }).motivo, 'a_uno_mismo')
  assert.equal(decidirInvitacion({ ...base(), emailInvitado: 'Padrino+2@ejemplo.es' }).motivo, 'a_uno_mismo')
  assert.equal(decidirInvitacion({ ...base(), nifEnOtraCuenta: true }).motivo, 'nif_repetido')
  assert.equal(decidirInvitacion({ ...base(), yaPremiado: true }).motivo, 'ya_premiado')
  assert.equal(decidirInvitacion({ ...base(), premiosPadrino12Meses: MAX_PREMIOS_12_MESES }).motivo, 'tope_anual')
  assert.deepEqual(decidirInvitacion({ ...base(), premiosPadrino12Meses: MAX_PREMIOS_12_MESES - 1 }), { accion: 'premiar' })
})

test('nada a cuentas de pago sin caducidad ni a cuentas internas o de prueba', () => {
  const sinCaducidad = { ...base(), padrino: { plan: 'business', plan_expires_at: null } }
  assert.equal(decidirInvitacion(sinCaducidad).motivo, 'padrino_sin_caducidad')
  assert.equal(decidirInvitacion({ ...base(), emailPadrino: 'info@milbrotes.com' }).motivo, 'cuenta_interna')
  assert.equal(decidirInvitacion({ ...base(), emailInvitado: 'qa@test.es', excluir: '@test.es' }).motivo, 'cuenta_interna')
  assert.equal(decidirInvitacion({ ...base(), altaInvitado: null }).motivo, 'invitado_sin_cuenta')
  assert.equal(decidirInvitacion({ ...base(), padrino: null }).motivo, 'padrino_sin_cuenta')
})

test('premio: en Gratis, un mes de Autónomo; con plan de pago, un mes más sobre su caducidad', () => {
  assert.deepEqual(premioPadrino({ plan: 'gratis' }, AHORA), { plan: 'autonomo', caducidad: new Date('2027-01-01T10:00:00Z') })
  assert.deepEqual(premioPadrino({ plan: 'creator', plan_expires_at: '2026-12-15T00:00:00Z' }, AHORA), {
    plan: 'creator',
    caducidad: new Date('2027-01-15T00:00:00Z'),
  })
  // En los 7 días de gracia: un mes desde hoy, con el mismo plan.
  assert.deepEqual(premioPadrino({ plan: 'autonomo', plan_expires_at: '2026-11-28T00:00:00Z' }, AHORA), {
    plan: 'autonomo',
    caducidad: new Date('2027-01-01T10:00:00Z'),
  })
  // Caducado hace más de 7 días: la app lo trata como Gratis.
  assert.deepEqual(premioPadrino({ plan: 'creator', plan_expires_at: '2026-11-01T00:00:00Z' }, AHORA), {
    plan: 'autonomo',
    caducidad: new Date('2027-01-01T10:00:00Z'),
  })
  assert.equal(premioPadrino({ plan: 'business', plan_expires_at: null }, AHORA), null)
})

test('códigos, emails y enlace', () => {
  assert.equal(normalizarCodigo(' ab3k9xyz '), 'AB3K9XYZ')
  assert.equal(normalizarCodigo('x1'), null)
  assert.equal(normalizarCodigo("ab'; drop"), null)
  assert.equal(normalizarEmail('Juan.Perez+kuentas@GMail.com'), 'juanperez@gmail.com')
  assert.equal(normalizarEmail('ana+1@empresa.es'), 'ana@empresa.es')
  assert.equal(esCuentaExcluida('alguien@mercadonet.es'), true)
  assert.equal(esCuentaExcluida('alguien@ejemplo.es', 'otra@ejemplo.es, alguien@ejemplo.es'), true)
  assert.equal(esCuentaExcluida('alguien@ejemplo.es'), false)
  assert.equal(enlaceInvitacion('AB3K9XYZ'), 'https://app.kuentas.eu/registro?inv=AB3K9XYZ')
  assert.equal(invitacionDelAlta('ab3k9xyz'), 'AB3K9XYZ')
  assert.equal(invitacionDelAlta(null), null) // en Node no hay sessionStorage
})
