// La IA de la app (leer tickets y proponer la categoría) con la respuesta de OpenAI simulada: no sale nada a internet.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { ErrorIA, MODELO_IA, cuerpoPeticion, leerJson, pedirJson } from '../ai/openai.ts'
import { AVISO_IA_CAIDA, AVISO_IA_ILEGIBLE, AVISO_NO_ES_TICKET, leerTicket, limpiarTicket, peticionTicket } from '../ai/ticket.ts'
import { peticionCategoria } from '../ai/categoria.ts'

const raiz = new URL('../../', import.meta.url)
const BUENO = { is_document: true, date: '2026-11-14', vendor: 'Casa Inventada', description: 'Menú', subtotal: 31.64, iva_rate: 10,
  iva_amount: 3.16, total: 34.8, type: 'gasto', category: 'comida', deductible: true, confidence: 0.95, notes: null }
const CATEGORIA = { category: 'software', confidence: 0.9, deductible: true, reason: 'Programa de diseño.' }

const json = (cuerpo, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado })
const chat = (content, extra = {}) => json({ choices: [{ finish_reason: 'stop', message: { content }, ...extra }] })
const error = (estado, code, message = code) => json({ error: { code, message } }, estado)
const CERCADO = (o) => '```json\n' + JSON.stringify(o) + '\n```'

/** Caso, respuesta de OpenAI, motivo que se apunta y estado que recibe la pantalla del escaneo. */
const FALLOS = [
  ['respuesta vacía', () => chat(''), 'respuesta_ilegible', 422],
  ['texto que no es JSON', () => chat('Lo siento, no lo veo.'), 'respuesta_ilegible', 422],
  ['JSON cortado', () => chat('{"date": "2026-', { finish_reason: 'length' }), 'respuesta_cortada', 422],
  ['el modelo se niega', () => chat(null, { message: { content: null, refusal: 'No' } }), 'rechazo_del_modelo', 422],
  ['modelo retirado', () => error(404, 'model_not_found'), 'modelo_no_disponible', 503],
  ['demasiadas peticiones', () => error(429, 'rate_limit_exceeded'), 'demasiadas_peticiones', 503],
  ['cuenta sin saldo', () => error(429, 'credit_balance_exhausted'), 'sin_saldo', 503],
  ['clave mala', () => error(401, 'invalid_api_key', 'Incorrect API key provided: sk-abc'), 'clave', 503],
  ['avería de OpenAI, sin JSON', () => new Response('<html>502</html>', { status: 502 }), 'servicio', 503],
  ['sin conexión', () => { throw new TypeError('fetch failed') }, 'sin_respuesta', 503],
]

test('el JSON se lee tal cual, entre comillas de código y con texto alrededor', () => {
  for (const t of [JSON.stringify(BUENO), CERCADO(BUENO), `Aquí tienes:\n${JSON.stringify(BUENO)}\nListo.`]) assert.deepEqual(leerJson(t), BUENO)
  for (const t of ['', '   ', 'hola', '[1,2]', '{"a":', 'null']) assert.equal(leerJson(t), null)
})

test('la petición lleva los parámetros del modelo nuevo y un esquema estricto completo', () => {
  for (const p of [peticionTicket('image/png', 'QUJD'), peticionCategoria('Figma', 12)]) {
    const c = cuerpoPeticion(p)
    assert.equal(c.model, MODELO_IA)
    assert.equal('max_tokens' in c || 'temperature' in c, false)
    assert.ok(c.max_completion_tokens > 0)
    const { strict, schema } = c.response_format.json_schema
    assert.equal(strict, true)
    assert.equal(schema.additionalProperties, false)
    assert.deepEqual(schema.required, Object.keys(schema.properties))
  }
  const imagen = cuerpoPeticion(peticionTicket('image/png', 'QUJD')).messages[1].content[0]
  assert.deepEqual(imagen.image_url, { url: 'data:image/png;base64,QUJD', detail: 'high' })
})

test('el nombre del modelo está en un solo sitio y no queda ninguno de los que se apagan', () => {
  const ficheros = ['app', 'components', 'lib'].flatMap((d) =>
    readdirSync(new URL(d, raiz), { recursive: true }).map((f) => `${d}/${f}`.replaceAll('\\', '/'))
      .filter((f) => /\.tsx?$/.test(f)))
  const con = ficheros.filter((f) => /["'`]gpt-[\w.-]+["'`]/.test(readFileSync(new URL(f, raiz), 'utf8')))
  assert.deepEqual(con, ['lib/ai/openai.ts'])
  assert.doesNotMatch(MODELO_IA, /^gpt-(4|5)/)
})

test('un campo raro queda vacío y no rompe el resto del ticket', () => {
  const t = limpiarTicket({ ...BUENO, date: '14/11/2026', total: '1.234,56 €', iva_rate: 7, category: 'ocio', confidence: 3, vendor: '' })
  assert.deepEqual([t.date, t.total, t.iva_rate, t.category, t.confidence, t.vendor], ['2026-11-14', 1234.56, null, 'otros', 1, null])
  assert.equal(limpiarTicket({ ...BUENO, date: '2026-02-31' }).date, null)
  assert.deepEqual(limpiarTicket({}).total, null)
})

test('una foto que no es un ticket no trae datos', async () => {
  for (const o of [{ ...BUENO, is_document: false }, { ...BUENO, vendor: null, date: null, total: null, subtotal: null }]) {
    assert.equal((await leerTicket('k', 'image/jpeg', 'QQ', async () => chat(JSON.stringify(o)))).ticket, null)
  }
})

for (const [caso, respuesta, motivo] of FALLOS) {
  test(`fallo apuntado con su motivo: ${caso}`, async () => {
    await assert.rejects(pedirJson('k', peticionCategoria('x', 1), async () => respuesta()), (e) => {
      assert.ok(e instanceof ErrorIA)
      assert.equal(e.motivo, motivo)
      assert.doesNotMatch(e.message, /sk-/)
      return true
    })
  })
}

// ── Las dos rutas enteras, con la sesión y la base de datos de mentira ─────────────────────────────────────────────
const FALSO = 'data:text/javascript,export const createClient = async () => globalThis.__supabase'
registerHooks({
  resolve(id, ctx, sig) {
    if (id === '@/lib/supabase/server') return { url: FALSO, shortCircuit: true }
    if (id === 'next/server') return sig('next/server.js', ctx)
    if (id.startsWith('@/')) return sig(new URL(`${id.slice(2)}.ts`, raiz).href, ctx)
    return sig(id, ctx)
  },
})
const escaneo = await import('../../app/api/scan/route.ts')
const categoria = await import('../../app/api/ai/categorize/route.ts')

/** Llama a una ruta con OpenAI simulado. Devuelve la respuesta, lo escrito en scan_jobs y el registro del servidor. */
async function llamar(ruta, peticion, respuesta, { plan = 'autonomo', clave = 'clave-de-prueba' } = {}) {
  const trabajos = []
  const registro = []
  const tabla = (nombre) => ({
    select() { return this }, eq() { return this }, insert() { return this },
    update(v) { trabajos.push(v); return this },
    single: async () => ({ data: nombre === 'profiles' ? { plan, plan_expires_at: '2099-01-01T00:00:00Z' } : { id: 'job-1' }, error: null }),
  })
  globalThis.__supabase = { auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'prueba@example.com' } }, error: null }) }, from: tabla }
  const antes = { fetch: globalThis.fetch, error: console.error, clave: process.env.OPENAI_API_KEY }
  let peticiones = 0
  globalThis.fetch = async () => (peticiones++, respuesta())
  console.error = (...a) => registro.push(a.join(' '))
  if (clave) process.env.OPENAI_API_KEY = clave
  else delete process.env.OPENAI_API_KEY
  try {
    const r = await ruta.POST(peticion)
    return { estado: r.status, cuerpo: await r.json(), trabajos, registro: registro.join('\n'), peticiones }
  } finally {
    globalThis.fetch = antes.fetch
    console.error = antes.error
    if (antes.clave === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = antes.clave
  }
}
const foto = () => {
  const body = new FormData()
  body.append('image', new File(['x'], 'ticket.jpg', { type: 'image/jpeg' }))
  return new Request('http://localhost/api/scan', { method: 'POST', body })
}
const gasto = () => new Request('http://localhost/api/ai/categorize', { method: 'POST', body: JSON.stringify({ description: 'Suscripción Figma', amount: 12 }) })

test('escaneo: JSON bueno y entre comillas de código', async () => {
  for (const t of [JSON.stringify(BUENO), CERCADO(BUENO)]) {
    const r = await llamar(escaneo, foto(), () => chat(t))
    assert.equal(r.estado, 200)
    assert.equal(r.cuerpo.extracted.total, 34.8)
    assert.equal(r.trabajos[0].status, 'done')
  }
})

for (const [caso, respuesta, motivo, estado] of FALLOS) {
  test(`escaneo, ${caso}: aviso en castellano, a mano y motivo en el registro`, async () => {
    const r = await llamar(escaneo, foto(), respuesta)
    assert.equal(r.estado, estado)
    assert.deepEqual(r.cuerpo, { error: estado === 422 ? AVISO_IA_ILEGIBLE : AVISO_IA_CAIDA, a_mano: true })
    assert.match(r.registro, new RegExp(motivo))
    assert.equal(r.trabajos[0].status, 'error')
  })
  test(`categoría, ${caso}: contesta la lista de palabras y queda en el registro`, async () => {
    const r = await llamar(categoria, gasto(), respuesta)
    assert.equal(r.estado, 200)
    assert.equal(r.cuerpo.category, 'software')
    assert.match(r.cuerpo.reason, /palabras/)
    assert.match(r.registro, new RegExp(motivo))
    assert.doesNotMatch(r.registro, /Figma|sk-/)
  })
}

test('escaneo: foto que no es un ticket, sin clave y sin plan de pago', async () => {
  const no = await llamar(escaneo, foto(), () => chat(JSON.stringify({ ...BUENO, is_document: false })))
  assert.deepEqual([no.estado, no.cuerpo.error, no.cuerpo.a_mano], [422, AVISO_NO_ES_TICKET, true])
  const sinClave = await llamar(escaneo, foto(), () => chat('{}'), { clave: null })
  assert.deepEqual([sinClave.estado, sinClave.cuerpo.error, sinClave.peticiones], [503, AVISO_IA_CAIDA, 0])
  assert.match(sinClave.registro, /falta OPENAI_API_KEY/)
  const gratis = await llamar(escaneo, foto(), () => chat('{}'), { plan: 'gratis' })
  assert.deepEqual([gratis.estado, gratis.cuerpo.error, gratis.peticiones], [402, 'plan_required', 0])
})

test('categoría: la de la IA cuando contesta, y una que no es de la lista no se acepta', async () => {
  const r = await llamar(categoria, gasto(), () => chat(JSON.stringify(CATEGORIA)))
  assert.deepEqual(r.cuerpo, CATEGORIA)
  const rara = await llamar(categoria, gasto(), () => chat(JSON.stringify({ ...CATEGORIA, category: 'ocio' })))
  assert.match(rara.cuerpo.reason, /palabras/)
})

test('la pantalla abre el formulario a mano con la foto, y lo escrito a mano no se guarda como categorizado por la IA', () => {
  const p = readFileSync(new URL('app/dashboard/importar/page.tsx', raiz), 'utf8')
  assert.match(p, /res\.status !== 401 && res\.status !== 402\) escribirAMano\(\)/)
  assert.match(p, /ai_categorized: !aMano/)
  const abrir = p.slice(p.indexOf('function escribirAMano'), p.indexOf('async function handleSaveOcr'))
  assert.doesNotMatch(abrir, /setImage/)
})
