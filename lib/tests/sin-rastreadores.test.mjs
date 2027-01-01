// La app no carga nada de publicidad ni de analítica, y lo que dice /privacidad coincide con el código (25-dic-2026).
// Si algún día hace falta medir, tiene que ser con permiso previo y cambiando antes la política (LSSI, art. 22.2).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { borrarRastroAds } from '../rastro-ads.ts'

const raiz = join(import.meta.dirname, '..', '..')
const EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html'])

function ficheros(carpeta) {
  return readdirSync(join(raiz, carpeta), { withFileTypes: true }).flatMap((f) => {
    const ruta = `${carpeta}/${f.name}`
    if (f.isDirectory()) return f.name === 'tests' ? [] : ficheros(ruta)
    return EXT.has(extname(f.name)) ? [ruta] : []
  })
}
const codigo = ['app', 'components', 'lib', 'public'].flatMap(ficheros).map((f) => [f, readFileSync(join(raiz, f), 'utf8')])
const privacidad = readFileSync(join(raiz, 'app/privacidad/page.tsx'), 'utf8').replace(/\s+/g, ' ')

test('ningún fichero de la app carga medidores, publicidad ni servicios de terceros para dibujar la página', () => {
  const prohibido = /googletagmanager|google-analytics|googleadservices|doubleclick|googlesyndication|clarity\.ms|connect\.facebook|hotjar|posthog|plausible|@vercel\/(analytics|speed-insights)|fonts\.(googleapis|gstatic)|api\.qrserver|AW-\d{6,}|\bgtag\(/i
  assert.ok(codigo.length > 50, 'no se han leído los ficheros de la app')
  assert.deepEqual(codigo.filter(([, t]) => prohibido.test(t)).map(([f]) => f), [])
})

test('las cookies que escribe la app son las que dice /privacidad', () => {
  const escritas = codigo.flatMap(([, t]) => [...t.matchAll(/document\.cookie = ["'`]([\w-]+)=/g)].map((m) => m[1]))
  assert.deepEqual([...new Set(escritas)], ['kuentas_demo'])
  for (const c of ['sb-…-auth-token', 'kuentas_demo']) assert.ok(privacidad.includes(c), c)
  assert.ok(!/analítica anonimizada|cookies analíticas/.test(privacidad))
})

test('los proveedores que usa el código están nombrados en /privacidad', () => {
  const usos = { 'api.openai.com': 'OpenAI', '@anthropic-ai/sdk': 'Anthropic Ireland, Limited', 'resend.emails': 'Resend', 'gmail.googleapis.com': 'Google (Gmail', 'sheets.googleapis.com': 'Hojas de cálculo',
    'to: "info@milbrotes.com"': 'Zoho (Zoho Mail)', 'leadmagnet.iavoz.pro': 'Cloudflare, Inc.', 'pythonanywhere.com': 'PythonAnywhere LLP', brevo_list: 'Brevo SAS' }
  for (const [uso, nombre] of Object.entries(usos)) {
    if (codigo.some(([, t]) => t.includes(uso))) assert.ok(privacidad.includes(nombre), `${uso} se usa y ${nombre} no está en la política`)
  }
})

test('el navegador no llama a *.workers.dev, que las operadoras cortan durante los partidos', () => {
  assert.deepEqual(codigo.filter(([, t]) => /https:\/\/[\w.-]+\.workers\.dev/.test(t)).map(([f]) => f), [])
})

test('el QR de Google Play sale de la propia app', () => {
  assert.ok(existsSync(join(raiz, 'public/qr-google-play.svg')))
  assert.ok(readFileSync(join(raiz, 'app/page.tsx'), 'utf8').includes('src="/qr-google-play.svg"'))
})

test('borrarRastroAds quita la cookie de Google Ads y no toca la sesión', () => {
  const escrito = [], quitado = []
  borrarRastroAds({ set cookie(v) { escrito.push(v) } }, { localStorage: { removeItem: (k) => quitado.push(k) } })
  assert.deepEqual(escrito, ['_gcl_au=; path=/; max-age=0', '_gcl_au=; path=/; max-age=0; domain=.kuentas.eu'])
  assert.deepEqual(quitado, ['_gcl_ls', 'kuentas_cookie_consent'])
  assert.doesNotThrow(() => borrarRastroAds({ cookie: '' }, { get localStorage() { throw new Error('bloqueado') } }))
})

test('borrarRastroAds quita también las cookies de quien llegó desde un anuncio, y solo las de Google Ads', () => {
  const escrito = []
  const doc = { get cookie() { return 'sb-abc-auth-token=x; _gcl_aw=GCL.1.a; kuentas_demo=1; _gcl_gs=2.1.b; _gcl_au=1.1.c; _gac_UA-1=d' }, set cookie(v) { escrito.push(v) } }
  borrarRastroAds(doc, { localStorage: { removeItem() {} } })
  assert.deepEqual(escrito.map((v) => v.split('=')[0]).filter((n, i, a) => a.indexOf(n) === i), ['_gcl_au', '_gcl_aw', '_gcl_gs', '_gac_UA-1'])
  assert.ok(escrito.every((v) => v.includes('max-age=0')))
  assert.ok(!escrito.some((v) => /^(sb-|kuentas_)/.test(v)))
})
