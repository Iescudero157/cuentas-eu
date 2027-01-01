// La IA de categorías y la previsión de impuestos son del plan Gratis (Iván, 1-ene-2027): las rutas no miran el plan
// y los textos lo dicen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MAX_IA_POR_HORA, respuestaPorPalabras } from '../ai/reglas-categoria.ts'
import { limitarTasa, reiniciarLimitadorParaTests } from '../verifactu/seguridad-http.ts'

const leer = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')

test('la lista de palabras contesta sin nombrar la configuración interna', () => {
  const r = respuestaPorPalabras('Suscripción Figma Pro')
  assert.equal(r.category, 'software')
  assert.equal(respuestaPorPalabras('xyz').category, 'otros')
  assert.doesNotMatch(r.reason, /OPENAI/i)
  assert.doesNotMatch(leer('app/api/ai/categorize/route.ts'), /Configura OPENAI/)
})

test('el tope de la IA es por cuenta y no corta un uso normal', () => {
  reiniciarLimitadorParaTests()
  const t0 = 1_000_000
  const pedir = (u) => limitarTasa(`ia-categoria:${u}`, MAX_IA_POR_HORA, 3_600_000, t0).permitido
  for (let i = 0; i < MAX_IA_POR_HORA; i++) assert.equal(pedir('a'), true)
  assert.equal(pedir('a'), false)
  assert.equal(pedir('b'), true)
  reiniciarLimitadorParaTests()
})

test('ningún texto servido pone la IA de categorías ni la previsión en los planes de pago', () => {
  const paginas = ['app/page.tsx', 'app/precios/page.tsx', 'app/precios/layout.tsx', 'app/alternativa-gestoria/page.tsx',
    'app/gastos-deducibles/page.tsx', 'app/iva-autonomos/page.tsx', 'app/declaraciones-hacienda/page.tsx', 'components/PlanLimitBanner.tsx']
  for (const f of paginas) {
    assert.doesNotMatch(leer(f), /[Cc]ategorización manual|IA se activa|activar la IA|desbloquea|Disponible desde el plan|Con los planes de pago, la IA/, f)
  }
  const precios = leer('app/precios/page.tsx')
  const gratis = precios.slice(precios.indexOf('id: "gratis"'), precios.indexOf('id: "autonomo"'))
  const [incluye, noIncluye] = gratis.split('unavailable:')
  assert.match(incluye, /La IA propone la categoría/)
  assert.match(incluye, /Estimación IRPF e IVA/)
  assert.doesNotMatch(noIncluye, /categor|Estimación/)
  assert.match(precios.slice(precios.indexOf('id: "business"')), /ClassicConta/)
  // La caja «Lo que cuesta Kuentas» no puede dar solo el precio del plan de pago junto a lo que es gratis (S318-REV).
  for (const f of ['app/gastos-deducibles/page.tsx', 'app/iva-autonomos/page.tsx']) {
    const caja = leer(f).split('Lo que cuesta Kuentas')[1].slice(0, 900)
    assert.match(caja, /Plan Gratis[\s\S]*€0[\s\S]*Plan Autónomo/, f)
  }
})
