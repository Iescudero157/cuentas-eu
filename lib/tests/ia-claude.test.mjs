// La IA de la app (leer tickets y proponer la categoría) con la respuesta de Claude simulada: no sale nada a internet.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { ErrorIA, MODELOS, cuerpoPeticion, leerJson, pedirJson } from '../ai/claude.ts'
import { AVISO_FORMATO, AVISO_IA_CAIDA, AVISO_IA_ILEGIBLE, AVISO_NO_ES_TICKET, AVISO_PDF_CLAVE, AVISO_PDF_LARGO, AVISO_PESA, AVISO_TOPE, MAX_BYTES_DOCUMENTO } from '../ai/avisos.ts'
import { formatoDe, leerTicket, limpiarTicket, peticionTicket } from '../ai/ticket.ts'
import { peticionCategoria } from '../ai/categoria.ts'
import { reiniciarLimitadorParaTests } from '../verifactu/seguridad-http.ts'

const raiz = new URL('../../', import.meta.url)
const BUENO = { is_document: true, date: '2026-11-14', vendor: 'Casa Inventada', description: 'Menú', subtotal: 31.64, iva_rate: 10,
  iva_amount: 3.16, total: 34.8, currency: 'EUR', type: 'gasto', category: 'comida', deductible: true, confidence: 0.95, notes: null }
const CATEGORIA = { category: 'software', confidence: 0.9, deductible: true, reason: 'Programa de diseño.' }

const json = (cuerpo, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } })
const mensaje = (texto, extra = {}) => json({ type: 'message', role: 'assistant', model: 'claude', stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: texto }], usage: {}, ...extra })
const error = (estado, type, message = type, error_code) =>
  json({ type: 'error', error: { type, message, ...(error_code && { details: { error_code } }) } }, estado)
const CERCADO = (o) => '```json\n' + JSON.stringify(o) + '\n```'

/** Caso, respuesta de Claude, motivo que se apunta y aviso que recibe la pantalla del escaneo. */
const FALLOS = [
  ['respuesta vacía', () => mensaje(''), 'respuesta_ilegible', AVISO_IA_ILEGIBLE],
  ['texto que no es JSON', () => mensaje('Lo siento, no lo veo.'), 'respuesta_ilegible', AVISO_IA_ILEGIBLE],
  ['no cumple el esquema', () => mensaje(JSON.stringify(BUENO), { stop_reason: 'schema_enforcement_failed' }), 'respuesta_ilegible', AVISO_IA_ILEGIBLE],
  ['JSON cortado', () => mensaje('{"date": "2026-', { stop_reason: 'max_tokens' }), 'respuesta_cortada', AVISO_IA_ILEGIBLE],
  ['el modelo se niega', () => mensaje('', { stop_reason: 'refusal', content: [] }), 'rechazo_del_modelo', AVISO_IA_ILEGIBLE],
  ['fichero dañado', () => error(400, 'invalid_request_error', 'Could not process image', 'media_processing_failed'), 'fichero_ilegible', AVISO_IA_ILEGIBLE],
  ['otra petición rechazada', () => error(400, 'invalid_request_error', 'You have reached your specified API usage limits'), 'peticion_rechazada', AVISO_IA_CAIDA],
  ['modelo retirado', () => error(404, 'not_found_error'), 'modelo_no_disponible', AVISO_IA_CAIDA],
  ['demasiadas peticiones', () => error(429, 'rate_limit_error'), 'demasiadas_peticiones', AVISO_IA_CAIDA],
  ['tope de gasto de la cuenta', () => error(429, 'rate_limit_error', 'limit', 'enforced_spend_limit_reached'), 'sin_saldo', AVISO_IA_CAIDA],
  ['cuenta sin pagar', () => error(402, 'billing_error'), 'sin_saldo', AVISO_IA_CAIDA],
  ['clave mala', () => error(401, 'authentication_error', 'invalid x-api-key sk-ant-abc'), 'clave', AVISO_IA_CAIDA],
  ['saturada', () => error(529, 'overloaded_error'), 'servicio', AVISO_IA_CAIDA],
  ['avería, sin JSON', () => new Response('<html>502</html>', { status: 502 }), 'servicio', AVISO_IA_CAIDA],
  ['contesta 200 con otra cosa', () => new Response('<html>hola</html>', { status: 200 }), 'servicio', AVISO_IA_CAIDA],
  ['sin conexión', () => { throw new TypeError('fetch failed') }, 'sin_respuesta', AVISO_IA_CAIDA],
]

test('el JSON se lee tal cual, entre comillas de código y con texto alrededor', () => {
  for (const t of [JSON.stringify(BUENO), CERCADO(BUENO), `Aquí tienes:\n${JSON.stringify(BUENO)}\nListo.`]) assert.deepEqual(leerJson(t), BUENO)
  for (const t of ['', '   ', 'hola', '[1,2]', '{"a":', 'null']) assert.equal(leerJson(t), null)
})

test('la petición lleva solo lo que admiten los modelos nuevos y un esquema completo', () => {
  for (const p of [peticionTicket('image/png', 'QUJD'), peticionCategoria('Figma', 12)]) {
    const c = cuerpoPeticion(p)
    for (const viejo of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) assert.equal(viejo in c, false, viejo)
    assert.ok(c.max_tokens >= 1000, 'lo que razona también gasta de max_tokens')
    assert.equal(c.messages.length, 1)
    const { type, schema } = c.output_config.format
    assert.equal(type, 'json_schema')
    assert.equal(schema.additionalProperties, false)
    assert.deepEqual(schema.required, Object.keys(schema.properties))
  }
})

test('la repetición con otro modelo va en los tickets y no en las categorías, que Haiku no la admite', () => {
  const ticket = cuerpoPeticion(peticionTicket('image/png', 'QUJD'))
  assert.deepEqual([ticket.model, ticket.fallbacks], [MODELOS.ticket, 'default'])
  const categoria = cuerpoPeticion(peticionCategoria('Figma', 12))
  assert.equal(categoria.model, MODELOS.categoria)
  assert.equal('fallbacks' in categoria || 'betas' in categoria, false)
})

test('una foto va como imagen y un PDF como documento, con tope de páginas', () => {
  const foto = peticionTicket('image/png', 'QUJD')
  assert.deepEqual(foto.usuario[0], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } })
  assert.equal('maxEntrada' in foto, false)
  const pdf = peticionTicket('application/pdf', 'QUJD')
  assert.deepEqual(pdf.usuario[0], { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'QUJD' } })
  assert.ok(pdf.maxEntrada > 0)
})

test('el formato sale del contenido, no del nombre', () => {
  const de = (t) => formatoDe(Buffer.from(t, 'latin1'))
  assert.deepEqual(['\xff\xd8\xff\xe0', '\x89PNG\r\n', 'GIF89a', 'RIFF1234WEBPVP8 ', '%PDF-1.7', '\n%PDF-1.4'].map(de),
    ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf', 'application/pdf'])
  for (const t of ['', 'hola', '\x00\x00\x00\x18ftypheic', 'RIFF1234WAVE']) assert.equal(de(t), null)
})

test('los nombres de los modelos están en un solo sitio y no queda ninguno de OpenAI', () => {
  const ficheros = ['app', 'components', 'lib'].flatMap((d) =>
    readdirSync(new URL(d, raiz), { recursive: true }).map((f) => `${d}/${f}`.replaceAll('\\', '/'))
      .filter((f) => /\.tsx?$/.test(f)))
  const con = (er) => ficheros.filter((f) => er.test(readFileSync(new URL(f, raiz), 'utf8')))
  assert.deepEqual(con(/["'`]claude-[\w.-]+["'`]/), ['lib/ai/claude.ts'])
  assert.deepEqual(con(/["'`]gpt-[\w.-]+["'`]|OPENAI_API_KEY/), [])
})

test('el SDK de la IA no viaja al navegador: lo que usa la pantalla no lo importa', () => {
  const pantalla = readFileSync(new URL('app/dashboard/importar/page.tsx', raiz), 'utf8')
  assert.doesNotMatch(pantalla, /@\/lib\/ai\/(ticket|claude|categoria)"/)
  for (const f of ['lib/ai/avisos.ts', 'lib/foto.ts']) assert.doesNotMatch(readFileSync(new URL(f, raiz), 'utf8'), /^import/m)
})

test('un campo raro queda vacío y no rompe el resto del ticket', () => {
  const t = limpiarTicket({ ...BUENO, date: '14/11/2026', total: '1.234,56 €', iva_rate: 7, category: 'ocio', confidence: 3, vendor: '' })
  assert.deepEqual([t.date, t.total, t.iva_rate, t.category, t.confidence, t.vendor], ['2026-11-14', 1234.56, null, 'otros', 1, null])
  assert.equal(limpiarTicket({ ...BUENO, date: '2026-02-31' }).date, null)
  assert.deepEqual(limpiarTicket({}).total, null)
})

test('un importe en otra moneda no se apunta como euros', async () => {
  const dolares = { ...BUENO, currency: 'usd', subtotal: 1200.5, iva_rate: 0, iva_amount: 0, total: 1200.5, notes: 'La fecha está borrosa.' }
  const t = limpiarTicket(dolares)
  assert.deepEqual([t.total, t.subtotal, t.iva_amount, t.iva_rate, t.vendor], [null, null, null, 0, 'Casa Inventada'])
  assert.match(t.notes, /^El documento está en USD, con un total de 1\.?200,50: escribe tú el total en euros\. La fecha está borrosa\.$/)
  for (const currency of ['EUR', 'eur', '€', null, undefined]) assert.deepEqual([limpiarTicket({ ...BUENO, currency }).total, limpiarTicket({ ...BUENO, currency }).notes], [34.8, null])
  const sinMas = { ...dolares, vendor: null, date: null }
  assert.match((await leerTicket('k', 'image/jpeg', 'QQ', async () => mensaje(JSON.stringify(sinMas)))).ticket.notes, /USD/)
})

test('una foto que no es un ticket no trae datos', async () => {
  for (const o of [{ ...BUENO, is_document: false }, { ...BUENO, vendor: null, date: null, total: null, subtotal: null }]) {
    assert.equal((await leerTicket('k', 'image/jpeg', 'QQ', async () => mensaje(JSON.stringify(o)))).ticket, null)
  }
})

test('un PDF demasiado largo se cuenta gratis y no se lee', async () => {
  const pedidas = []
  const leer = (tokens) => leerTicket('k', 'application/pdf', 'QQ', async (url) => {
    pedidas.push(new URL(url).pathname)
    return String(url).includes('count_tokens') ? json({ input_tokens: tokens }) : mensaje(JSON.stringify(BUENO))
  })
  await assert.rejects(leer(900_000), (e) => e.motivo === 'documento_largo')
  assert.deepEqual(pedidas, ['/v1/messages/count_tokens'])
  assert.equal((await leer(2_400)).ticket.total, 34.8)
  assert.deepEqual(pedidas.slice(1), ['/v1/messages/count_tokens', '/v1/messages'])
})

test('pasado el plazo se deja de esperar, con el reintento incluido', async () => {
  const t = Date.now()
  const nunca = (_, { signal }) => new Promise((_ok, mal) => signal.addEventListener('abort', () => mal(new DOMException('fin', 'AbortError'))))
  await assert.rejects(pedirJson('k', { ...peticionCategoria('x', 1), esperaMs: 300 }, nunca), (e) => e.motivo === 'sin_respuesta')
  assert.ok(Date.now() - t < 3000)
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

/** Llama a una ruta con Claude simulado. Devuelve la respuesta, lo escrito en scan_jobs y el registro del servidor. */
async function llamar(ruta, peticion, respuesta, { plan = 'autonomo', clave = 'clave-de-prueba', seguida = false, hoy = 0 } = {}) {
  if (!seguida) reiniciarLimitadorParaTests()
  const trabajos = []
  const registro = []
  const tabla = (nombre) => ({
    select() { return this }, eq() { return this }, insert() { return this },
    gte: async (columna, desde) => (assert.deepEqual([nombre, columna], ['scan_jobs', 'created_at']), assert.ok(Date.now() - Date.parse(desde) < 86_401_000), { count: hoy }),
    update(v) { trabajos.push(v); return this },
    single: async () => ({ data: nombre === 'profiles' ? { plan, plan_expires_at: '2099-01-01T00:00:00Z' } : { id: 'job-1' }, error: null }),
  })
  globalThis.__supabase = { auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'prueba@example.com' } }, error: null }) }, from: tabla }
  const antes = { fetch: globalThis.fetch, error: console.error, clave: process.env.ANTHROPIC_API_KEY }
  let peticiones = 0
  globalThis.fetch = async (url) => {
    if (String(url).includes('count_tokens')) return json({ input_tokens: 2_400 })
    peticiones++
    return respuesta()
  }
  console.error = (...a) => registro.push(a.join(' '))
  if (clave) process.env.ANTHROPIC_API_KEY = clave
  else delete process.env.ANTHROPIC_API_KEY
  try {
    const r = await ruta.POST(peticion)
    return { estado: r.status, cuerpo: await r.json(), trabajos, registro: registro.join('\n'), peticiones }
  } finally {
    globalThis.fetch = antes.fetch
    console.error = antes.error
    if (antes.clave === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = antes.clave
  }
}
const subir = (contenido, nombre = 'ticket.jpg', type = 'image/jpeg') => {
  const body = new FormData()
  body.append('image', new File([Buffer.from(contenido, 'latin1')], nombre, { type }))
  return new Request('http://localhost/api/scan', { method: 'POST', body })
}
const foto = () => subir('\xff\xd8\xff\xe0 foto')
const gasto = () => new Request('http://localhost/api/ai/categorize', { method: 'POST', body: JSON.stringify({ description: 'Suscripción Figma', amount: 12 }) })

test('escaneo: foto, PDF y JSON entre comillas de código', async () => {
  for (const [peticion, t] of [[foto(), JSON.stringify(BUENO)], [foto(), CERCADO(BUENO)], [subir('%PDF-1.7 x', 'f.pdf', 'application/pdf'), JSON.stringify(BUENO)]]) {
    const r = await llamar(escaneo, peticion, () => mensaje(t))
    assert.equal(r.estado, 200)
    assert.equal(r.cuerpo.extracted.total, 34.8)
    assert.equal(r.trabajos[0].status, 'done')
  }
})

for (const [caso, respuesta, motivo, aviso] of FALLOS) {
  test(`escaneo, ${caso}: aviso en castellano, a mano y motivo en el registro`, async () => {
    const r = await llamar(escaneo, foto(), respuesta)
    assert.equal(r.estado, aviso === AVISO_IA_CAIDA ? 503 : 422)
    assert.deepEqual(r.cuerpo, { error: aviso, a_mano: true })
    assert.match(r.registro, new RegExp(motivo))
    assert.doesNotMatch(r.registro, /sk-/)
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

test('escaneo: lo que no se puede leer se dice sin gastar en la IA', async () => {
  const nada = () => assert.fail('no hay que llamar a la IA')
  const heic = await llamar(escaneo, subir('\x00\x00\x00\x18ftypheic', 'f.heic', 'image/heic'), nada)
  assert.deepEqual([heic.estado, heic.cuerpo.error], [400, AVISO_FORMATO])
  const grande = await llamar(escaneo, subir('%PDF-' + 'x'.repeat(MAX_BYTES_DOCUMENTO), 'f.pdf', 'application/pdf'), nada)
  assert.deepEqual([grande.estado, grande.cuerpo.error], [400, AVISO_PESA])
})

test('escaneo: un PDF con contraseña se dice, y uno solo con permisos restringidos se lee', async () => {
  const cifrado = () => subir('%PDF-1.7 trailer << /Encrypt 5 0 R >>', 'f.pdf', 'application/pdf')
  const no = await llamar(escaneo, cifrado(), () => error(400, 'invalid_request_error', 'The PDF specified is password protected.'))
  assert.deepEqual([no.estado, no.cuerpo.error], [422, AVISO_PDF_CLAVE])
  const si = await llamar(escaneo, cifrado(), () => mensaje(JSON.stringify(BUENO)))
  assert.equal(si.cuerpo.extracted.total, 34.8)
})

test('escaneo: pasado el tope por hora o por día no se llama a la IA y se escribe a mano', async () => {
  let ultima
  for (let i = 0; i < 61; i++) ultima = await llamar(escaneo, foto(), () => mensaje(JSON.stringify(BUENO)), { seguida: i > 0 })
  assert.deepEqual([ultima.estado, ultima.cuerpo, ultima.peticiones], [429, { error: AVISO_TOPE, a_mano: true }, 0])
  for (const [hoy, estado] of [[199, 200], [200, 429], [null, 200]]) assert.equal((await llamar(escaneo, foto(), () => mensaje(JSON.stringify(BUENO)), { hoy })).estado, estado, String(hoy))
})

test('escaneo: foto que no es un ticket, sin clave y sin plan de pago', async () => {
  const no = await llamar(escaneo, foto(), () => mensaje(JSON.stringify({ ...BUENO, is_document: false })))
  assert.deepEqual([no.estado, no.cuerpo.error, no.cuerpo.a_mano], [422, AVISO_NO_ES_TICKET, true])
  const sinClave = await llamar(escaneo, foto(), () => mensaje('{}'), { clave: null })
  assert.deepEqual([sinClave.estado, sinClave.cuerpo.error, sinClave.peticiones], [503, AVISO_IA_CAIDA, 0])
  assert.match(sinClave.registro, /falta ANTHROPIC_API_KEY/)
  const gratis = await llamar(escaneo, foto(), () => mensaje('{}'), { plan: 'gratis' })
  assert.deepEqual([gratis.estado, gratis.cuerpo.error, gratis.peticiones], [402, 'plan_required', 0])
})

test('categoría: la de la IA cuando contesta, y una que no es de la lista no se acepta', async () => {
  const r = await llamar(categoria, gasto(), () => mensaje(JSON.stringify(CATEGORIA)))
  assert.deepEqual(r.cuerpo, CATEGORIA)
  const rara = await llamar(categoria, gasto(), () => mensaje(JSON.stringify({ ...CATEGORIA, category: 'ocio' })))
  assert.match(rara.cuerpo.reason, /palabras/)
})

test('la pantalla abre el formulario a mano con el documento, y lo escrito a mano no se guarda como categorizado por la IA', () => {
  const p = readFileSync(new URL('app/dashboard/importar/page.tsx', raiz), 'utf8')
  assert.match(p, /res\.status !== 401 && res\.status !== 402\) escribirAMano\(\)/)
  assert.match(p, /ai_categorized: !aMano/)
  const abrir = p.slice(p.indexOf('function escribirAMano'), p.indexOf('async function handleSaveOcr'))
  assert.doesNotMatch(abrir, /setImage/)
})

test('un aviso sin lectura siempre dice que se puede escribir a mano', () => {
  for (const a of [AVISO_FORMATO, AVISO_IA_CAIDA, AVISO_IA_ILEGIBLE, AVISO_NO_ES_TICKET, AVISO_PDF_CLAVE, AVISO_PDF_LARGO, AVISO_PESA, AVISO_TOPE]) assert.match(a, /escribe tú los datos/)
})

test('la pantalla no supone el 21 % si el documento no dice el tipo, y no deja guardar hasta elegirlo', () => {
  const p = readFileSync(new URL('app/dashboard/importar/page.tsx', raiz), 'utf8')
  assert.match(p, /value=\{editableOcr\.iva_rate \?\? ""\}/)
  assert.match(p, /disabled=\{savingOcr \|\| faltaOcr !== null\}/)
  assert.equal(p.split('TIPO_IVA_POR_DEFECTO').length, 3, 'solo en el extracto del banco: el import y su valor inicial')
})
