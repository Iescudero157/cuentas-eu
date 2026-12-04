// Sesión de Supabase en el navegador sin bloqueos (lib/auth/sesion-navegador.ts, 4-dic-2026).
// Con el supabase-js real del proyecto y un Supabase falso dentro de la prueba (sin red ni base de datos):
// - control: el aviso de antes (async, esperando a la consulta del perfil) deja colgados getSession, las consultas y
//   signOut de ese cliente, como pasó en app.kuentas.eu el 4-dic-2026;
// - con escucharSesion, el perfil llega y cerrarSesion termina, también si el aviso salta con el candado cogido;
// - cerrarSesion borra a mano las cookies de sesión si signOut falla o no contesta.
// Ejecutar (Node >= 22.18, con type-stripping nativo de TypeScript): npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'

import { borrarCookiesDeSesion, cerrarSesion, escucharSesion } from '../auth/sesion-navegador.ts'

const URL_FALSA = 'http://supabase-falso.test'
const USUARIO_ID = '11111111-2222-4333-8444-555555555555'
const PERFIL = { id: USUARIO_ID, name: 'Cuenta de prueba', nif: '00000000T', plan: 'business' }
const COLGADO = Symbol('colgado')

function sesionFalsa() {
  const ahora = Math.floor(Date.now() / 1000)
  const parte = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return {
    access_token: `${parte({ alg: 'HS256' })}.${parte({ sub: USUARIO_ID, exp: ahora + 3600 })}.firma`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: ahora + 3600,
    refresh_token: 'refresco-de-prueba',
    user: { id: USUARIO_ID, aud: 'authenticated', role: 'authenticated', email: 'prueba@ejemplo.test' },
  }
}

// Cliente real de supabase-js con una sesión ya guardada (como la cookie de la app) y un fetch que hace de Supabase.
let clientes = 0
function clienteConSesion() {
  const peticiones = []
  const almacen = new Map()
  const storageKey = `sb-prueba${++clientes}-auth-token`
  almacen.set(storageKey, JSON.stringify(sesionFalsa()))
  const responder = (estado, cuerpo) =>
    new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
      status: estado,
      headers: { 'Content-Type': 'application/json' },
    })
  const fetchFalso = async (entrada, init = {}) => {
    const url = new URL(typeof entrada === 'string' ? entrada : entrada.url)
    peticiones.push(`${(init.method || 'GET').toUpperCase()} ${url.pathname}`)
    if (url.pathname === '/auth/v1/token') return responder(200, sesionFalsa())
    if (url.pathname === '/auth/v1/logout') return responder(204)
    if (url.pathname === '/rest/v1/profiles') return responder(200, PERFIL)
    return responder(404, { error: 'no existe' })
  }
  const cliente = createClient(URL_FALSA, 'clave-anonima-de-prueba', {
    auth: {
      storageKey,
      storage: {
        getItem: async (k) => almacen.get(k) ?? null,
        setItem: async (k, v) => void almacen.set(k, v),
        removeItem: async (k) => void almacen.delete(k),
      },
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { fetch: fetchFalso },
  })
  return { cliente, peticiones, sesionGuardada: () => almacen.has(storageKey) }
}

// Lo que tarde más de ms se da por colgado (sin dejar temporizadores vivos).
async function enMenosDe(ms, promesa) {
  let t
  try {
    return await Promise.race([promesa, new Promise((r) => (t = setTimeout(() => r(COLGADO), ms)))])
  } finally {
    clearTimeout(t)
  }
}

const cargarPerfil = (cliente) => async (userId) => {
  const { data } = await cliente.from('profiles').select('*').eq('id', userId).single()
  return data
}

test('control: el aviso de antes (async y esperando al perfil) deja el cliente colgado', async () => {
  // Si esto deja de colgarse tras actualizar supabase-js, la librería ha cambiado: revisar este fichero.
  const { cliente, peticiones } = clienteConSesion()
  cliente.auth.onAuthStateChange(async (_evento, sesion) => {
    if (sesion?.user) await cargarPerfil(cliente)(sesion.user.id)
  })
  assert.equal(await enMenosDe(1500, cliente.auth.signOut()), COLGADO, 'signOut tendría que quedarse colgado')
  assert.equal(await enMenosDe(300, cliente.auth.getSession()), COLGADO)
  assert.ok(!peticiones.includes('GET /rest/v1/profiles'), 'la consulta del perfil ni llega a salir')
  assert.ok(!peticiones.includes('POST /auth/v1/logout'), 'ni la de cerrar sesión')
})

test('escucharSesion: el perfil llega y cerrarSesion termina (aviso con el candado cogido al arrancar)', async () => {
  const { cliente, peticiones, sesionGuardada } = clienteConSesion()
  const sesiones = []
  let resolverPerfil
  const perfil = new Promise((r) => (resolverPerfil = r))
  const leer = cargarPerfil(cliente)
  escucharSesion(
    cliente,
    (sesion, evento) => sesiones.push([evento, sesion?.user?.id ?? null]),
    async (userId) => resolverPerfil(await leer(userId)),
  )
  assert.deepEqual(await enMenosDe(1500, perfil), PERFIL)
  assert.ok(sesiones.some(([evento, id]) => evento === 'SIGNED_IN' && id === USUARIO_ID), JSON.stringify(sesiones))
  assert.equal((await enMenosDe(1500, cliente.auth.getSession())).data.session.user.id, USUARIO_ID)
  assert.equal(await enMenosDe(1500, cerrarSesion(cliente, { doc: { cookie: '' } })), true)
  assert.ok(peticiones.includes('POST /auth/v1/logout'), peticiones.join(', '))
  assert.equal(sesionGuardada(), false, 'la sesión guardada tiene que desaparecer')
  assert.deepEqual(sesiones.at(-1), ['SIGNED_OUT', null])
})

// Espera (como mucho ms) a que se cumpla la condición.
async function hasta(condicion, ms) {
  const limite = Date.now() + ms
  while (!condicion() && Date.now() < limite) await new Promise((r) => setTimeout(r, 5))
  return condicion()
}

test('escucharSesion: un TOKEN_REFRESHED con el candado cogido tampoco cuelga nada', async () => {
  const { cliente, peticiones } = clienteConSesion()
  const eventos = []
  const perfiles = []
  const leer = cargarPerfil(cliente)
  const dejar = escucharSesion(
    cliente,
    (_sesion, evento) => eventos.push(evento),
    async (userId) => perfiles.push(await leer(userId)),
  )
  assert.ok(await hasta(() => perfiles.length >= 1, 1500), 'el perfil del arranque tiene que llegar')
  const antes = perfiles.length
  const refresco = await enMenosDe(1500, cliente.auth.refreshSession())
  assert.notEqual(refresco, COLGADO)
  assert.equal(refresco.error, null)
  assert.ok(peticiones.includes('POST /auth/v1/token'), peticiones.join(', '))
  assert.ok(eventos.includes('TOKEN_REFRESHED'), eventos.join(', '))
  assert.ok(await hasta(() => perfiles.length > antes, 1500), 'tras el refresco se vuelve a pedir el perfil')
  assert.deepEqual(perfiles.at(-1), PERFIL)
  const consulta = await enMenosDe(1500, cliente.from('profiles').select('*').eq('id', USUARIO_ID).single())
  assert.deepEqual(consulta.data, PERFIL)
  dejar()
  assert.equal(await enMenosDe(1500, cerrarSesion(cliente, { doc: { cookie: '' } })), true)
})

test('escucharSesion: tras dejar de escuchar no se pide el perfil', async () => {
  let aviso
  const cliente = {
    auth: {
      onAuthStateChange: (cb) => ((aviso = cb), { data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
    },
  }
  const pedidos = []
  const dejar = escucharSesion(cliente, () => {}, (id) => pedidos.push(id))
  aviso('SIGNED_IN', { user: { id: 'u1' } })
  dejar()
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(pedidos, [])
})

// document.cookie de pega: lee "a=1; b=2" y entiende "nombre=valor; path=/; max-age=0".
function documentoFalso(cookies) {
  const tarro = new Map(Object.entries(cookies))
  return {
    tarro,
    get cookie() {
      return [...tarro].map(([k, v]) => `${k}=${v}`).join('; ')
    },
    set cookie(linea) {
      const [par, ...atributos] = linea.split(';')
      const nombre = par.slice(0, par.indexOf('=')).trim()
      if (atributos.some((a) => a.trim().toLowerCase() === 'max-age=0')) tarro.delete(nombre)
      else tarro.set(nombre, par.slice(par.indexOf('=') + 1))
    },
  }
}

const COOKIES = {
  'sb-hehrjpiypwmlrrjddcpg-auth-token': 'base64-eyJ',
  'sb-hehrjpiypwmlrrjddcpg-auth-token.0': 'base64-trozo0',
  'sb-hehrjpiypwmlrrjddcpg-auth-token.1': 'trozo1',
  'sb-hehrjpiypwmlrrjddcpg-auth-token-code-verifier': 'abc',
  kuentas_demo: '1',
  _ga: 'GA1.1',
  'kuentas_cookies': 'esenciales',
}

test('borrarCookiesDeSesion: quita la sesión de Supabase (con sus trozos) y deja las demás', () => {
  const doc = documentoFalso(COOKIES)
  const borradas = borrarCookiesDeSesion(doc)
  assert.equal(borradas.length, 4)
  assert.deepEqual([...doc.tarro.keys()].sort(), ['_ga', 'kuentas_cookies', 'kuentas_demo'])
})

test('cerrarSesion: si signOut no contesta, borra las cookies de sesión y no se queda esperando', async () => {
  const doc = documentoFalso(COOKIES)
  const cliente = { auth: { signOut: () => new Promise(() => {}) } }
  const inicio = Date.now()
  assert.equal(await cerrarSesion(cliente, { esperaMs: 50, doc }), false)
  assert.ok(Date.now() - inicio < 1000)
  assert.ok(![...doc.tarro.keys()].some((k) => k.startsWith('sb-')))
})

test('cerrarSesion: si signOut devuelve error o lanza, también borra las cookies de sesión', async () => {
  for (const signOut of [async () => ({ error: new Error('sin red') }), async () => { throw new Error('roto') }]) {
    const doc = documentoFalso(COOKIES)
    assert.equal(await cerrarSesion({ auth: { signOut } }, { esperaMs: 1000, doc }), false)
    assert.ok(![...doc.tarro.keys()].some((k) => k.startsWith('sb-')))
  }
})

test('cerrarSesion: si signOut va bien, no toca las cookies (ya las quita la librería)', async () => {
  const doc = documentoFalso(COOKIES)
  assert.equal(await cerrarSesion({ auth: { signOut: async () => ({ error: null }) } }, { doc }), true)
  assert.equal(doc.tarro.size, Object.keys(COOKIES).length)
})
