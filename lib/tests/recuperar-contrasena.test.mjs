// Quien olvida la contraseña puede poner otra: el enlace del correo abre la pantalla donde se escribe (1-ene-2027).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MINIMO_CONTRASENA, avisoAlGuardar, avisoAlPedir, estadoDelEnlace, faltaSesion } from '../auth/recuperar.ts'

const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('con qué se vuelve del correo: cada caso enseña lo suyo', () => {
  const casos = [
    [{ error: null, haySesion: true, traeCodigo: true }, 'valido'],
    [{ error: null, haySesion: true, traeCodigo: false }, 'valido'], // al recargar, el código ya no está en la dirección
    [{ error: { code: 'otp_expired' }, haySesion: false, traeCodigo: false }, 'caducado'],
    [{ error: { code: 'flow_state_not_found' }, haySesion: true, traeCodigo: true }, 'caducado'], // un enlace malo no cambia la contraseña de la sesión abierta
    [{ error: null, haySesion: false, traeCodigo: true }, 'otro-navegador'],
    [{ error: null, haySesion: false, traeCodigo: false }, 'sin-enlace'],
  ]
  for (const [entrada, sale] of casos) assert.equal(estadoDelEnlace(entrada), sale, JSON.stringify(entrada))
})

test('los avisos salen en castellano, nunca el texto en inglés de Supabase', () => {
  assert.match(avisoAlGuardar('same_password'), /ya tenías/)
  assert.match(avisoAlGuardar('weak_password'), /demasiado débil/)
  assert.match(avisoAlGuardar(undefined), /No hemos podido guardar/)
  assert.match(avisoAlPedir('over_email_send_rate_limit'), /Espera un minuto/)
  assert.match(avisoAlPedir('unexpected_failure'), /No hemos podido enviar el correo/)
  assert.ok(faltaSesion({ name: 'AuthSessionMissingError' }) && faltaSesion({ code: 'session_not_found' }) && faltaSesion({ code: 'reauthentication_needed' }))
  assert.ok(!faltaSesion({ name: 'AuthApiError', code: 'same_password' }))
})

test('la contraseña nueva pide lo mismo que el registro', () => {
  assert.match(leer('../../app/(auth)/registro/page.tsx'), new RegExp(`password\\.length < ${MINIMO_CONTRASENA}\\b`))
})

test('el enlace del correo llega a la pantalla y nadie lo manda antes al panel', () => {
  const entrar = leer('../../app/(auth)/login/page.tsx')
  const nueva = leer('../../app/(auth)/login/NuevaContrasena.tsx')
  assert.match(nueva, /redirectTo: `\$\{window\.location\.origin\}\/login\?reset=1`/)
  assert.match(entrar, /searchParams\.get\("reset"\) === "1"/)
  assert.match(entrar, /recupera \? <NuevaContrasena \/>/)
  assert.match(nueva, /auth\.updateUser\(\{ password: clave \}\)/)
  assert.ok(!/\balert\(/.test(entrar + nueva), 'sin ventanas del navegador')
  assert.match(leer('../../proxy.ts'), /if \(isAuthRoute && user && !poneContrasena\)/)
})
