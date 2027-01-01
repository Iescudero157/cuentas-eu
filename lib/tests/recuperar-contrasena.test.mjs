// Quien olvida la contraseña puede poner otra: el enlace del correo abre la pantalla donde se escribe (1-ene-2027).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ESPERA_ENTRE_CORREOS_MS, MINIMO_CONTRASENA, avisoAlGuardar, avisoAlPedir, enlaceSinCanjear, estadoDelEnlace, faltaSesion, marcaDelEnlace, pedidoHaceNada } from '../auth/recuperar.ts'

const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('con qué se vuelve del correo: cada caso enseña lo suyo', () => {
  const casos = [
    [{ error: null, haySesion: true, sinCanjear: false }, 'valido'], // canjeado, o al recargar: el código ya no está en la dirección
    [{ error: { code: 'otp_expired' }, haySesion: false, sinCanjear: false }, 'caducado'],
    [{ error: { code: 'flow_state_not_found' }, haySesion: true, sinCanjear: true }, 'caducado'], // un enlace malo no cambia la contraseña de la sesión abierta
    [{ error: null, haySesion: false, sinCanjear: true }, 'otro-navegador'],
    [{ error: null, haySesion: true, sinCanjear: true }, 'otro-navegador'], // S356-REV: la sesión abierta puede ser de OTRA cuenta
    [{ error: null, haySesion: false, sinCanjear: false }, 'sin-enlace'],
  ]
  for (const [entrada, sale] of casos) assert.equal(estadoDelEnlace(entrada), sale, JSON.stringify(entrada))
})

test('con el enlace de una cuenta no se cambia la contraseña de otra que esté abierta (S356-REV)', () => {
  const apuntado = marcaDelEnlace('codigo-1', 'usuario-a')
  // Sin código en la dirección (canjeado o nunca lo hubo): no hay nada sin canjear.
  assert.equal(enlaceSinCanjear({ queda: null, usuario: 'usuario-a', apuntado: null }), false)
  // El código sigue ahí: la librería no lo ha canjeado (otro navegador, o se entró o se pidió otro después).
  assert.equal(enlaceSinCanjear({ queda: 'codigo-1', usuario: null, apuntado: null }), true)
  assert.equal(enlaceSinCanjear({ queda: 'codigo-1', usuario: 'usuario-b', apuntado: null }), true, 'sesión abierta de no se sabe quién')
  assert.equal(enlaceSinCanjear({ queda: 'codigo-1', usuario: 'usuario-b', apuntado }), true, 'ese enlace abrió aquí la sesión de otra cuenta')
  assert.equal(enlaceSinCanjear({ queda: 'codigo-2', usuario: 'usuario-a', apuntado }), true, 'otro enlace')
  // El mismo enlace pulsado otra vez, con la sesión que él mismo abrió en este navegador: vale.
  assert.equal(enlaceSinCanjear({ queda: 'codigo-1', usuario: 'usuario-a', apuntado }), false)
  const nueva = leer('../../app/(auth)/login/NuevaContrasena.tsx')
  assert.match(nueva, /estadoDelEnlace\(\{ error, haySesion: Boolean\(usuario\), sinCanjear \}\)/)
  assert.match(nueva, /Para la cuenta <strong[^>]*>\{cuenta\}<\/strong>/, 'la pantalla dice de qué cuenta es la contraseña')
  assert.match(nueva, /autoComplete="username" value=\{cuenta\} readOnly hidden/, 'y se lo dice al gestor de contraseñas')
})

test('no se pide otro enlace nada más pedir uno: el segundo dejaría sin valor el primero (S356-REV)', () => {
  const ultimo = { email: 'prueba@example.com', cuando: 1_000_000 }
  assert.ok(pedidoHaceNada(ultimo, ' Prueba@Example.com ', 1_000_000 + ESPERA_ENTRE_CORREOS_MS - 1))
  assert.ok(!pedidoHaceNada(ultimo, 'prueba@example.com', 1_000_000 + ESPERA_ENTRE_CORREOS_MS))
  assert.ok(!pedidoHaceNada(ultimo, 'otra@example.com', 1_000_001))
  assert.ok(!pedidoHaceNada({ email: '', cuando: 0 }, 'prueba@example.com', 5))
  const entrar = leer('../../app/(auth)/login/page.tsx')
  assert.match(entrar, /disabled=\{pidiendo\}/, 'el botón de «He olvidado mi contraseña» no admite un doble clic')
  assert.match(leer('../../app/(auth)/login/NuevaContrasena.tsx'), /if \(pedidoHaceNada\(ultimo, email, Date\.now\(\)\)\) return avisoAlPedir\("over_email_send_rate_limit"\)/)
})

test('los avisos salen en castellano, nunca el texto en inglés de Supabase', () => {
  assert.match(avisoAlGuardar('same_password'), /ya tenías/)
  assert.match(avisoAlGuardar('weak_password'), /demasiado débil/)
  assert.match(avisoAlGuardar(undefined), /No hemos podido guardar/)
  assert.match(avisoAlPedir('over_email_send_rate_limit'), /Espera un minuto/)
  assert.match(avisoAlPedir('unexpected_failure'), /No hemos podido enviar el correo/)
  assert.ok(faltaSesion({ name: 'AuthSessionMissingError' }) && faltaSesion({ code: 'session_not_found' }) && faltaSesion({ code: 'reauthentication_needed' }))
  assert.ok(!faltaSesion({ name: 'AuthApiError', code: 'same_password' }))
  // S356-REV: la sesión que ya no se puede renovar, y la que no viene de un enlace cuando Supabase pide la contraseña actual.
  for (const code of ['refresh_token_not_found', 'refresh_token_already_used', 'current_password_required']) assert.ok(faltaSesion({ name: 'AuthApiError', code }), code)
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

test('en el móvil, Sara no tapa los botones de la pantalla de recuperar (S356-REV)', () => {
  const sara = leer('../../public/iavoz-widget.js')
  // Sus reglas para acceso y altas miraban si había un campo de contraseña: al pedir el enlace solo hay uno de email.
  assert.equal(sara.split('input[type=password],#recuperar').length - 1, 5)
  assert.ok(!/input\[type=password\](?!,#recuperar)/.test(sara), 'ninguna regla se queda sin la pantalla de recuperar')
  assert.match(leer('../../app/(auth)/login/NuevaContrasena.tsx'), /id="recuperar"/)
})
