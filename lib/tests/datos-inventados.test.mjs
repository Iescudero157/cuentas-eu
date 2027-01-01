// Los datos de la demostración no llegan nunca a la cuenta de un usuario, y sus NIF valen pero no son de nadie (1-ene-2027).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { esNifValido } from '../verifactu/factura-fiscal.ts'
import { demoInvoices, demoUser } from '../demo-data.ts'

const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8')

for (const [fichero, demo] of [['useClients', 'DEMO_CLIENTS'], ['useInvoices', 'demoInvoices'], ['useTransactions', 'demoTransactions']]) {
  test(`${fichero}: si la carga falla, avisa y no enseña los datos de la demostración`, () => {
    const codigo = leer(`../hooks/${fichero}.ts`)
    const carga = codigo.slice(codigo.indexOf('const fetch'), codigo.indexOf('useEffect(() => {'))
    const [enDemo, conCuenta] = [carga.slice(0, carga.indexOf('try {')), carga.slice(carga.indexOf('try {'))]
    assert.match(enDemo, /if \(isDemo \|\| !user\) \{/)
    assert.ok(enDemo.includes(demo))
    assert.match(conCuenta, /catch \{\s*setErrorCarga\(true\);\s*\} finally/)
    assert.ok(!conCuenta.includes(demo), 'los datos inventados solo van en la demo')
  })
}

test('todas las pantallas que cargan datos de la cuenta dicen cuándo no han podido', () => {
  for (const p of ['', 'ingresos/', 'gastos/', 'cashflow/', 'clientes/', 'facturas/', 'facturas/nueva/']) {
    assert.match(leer(`../../app/dashboard/${p}page.tsx`), /<AvisoCarga falla=\{errorCarga\} que="tus [a-z]+" reintentar=\{refresh\} \/>/, p)
  }
  assert.match(leer('../../app/dashboard/impuestos/page.tsx'), /useTaxYear\(transactions, errorCarga\)/)
})

test('a un usuario no se le enseña un número de factura que luego no va a ser', () => {
  const nueva = leer('../../app/dashboard/facturas/nueva/page.tsx')
  const pantalla = nueva.slice(nueva.indexOf('return (\n    <div'))
  assert.equal(pantalla.split('nextNumber').length - 1, 2)
  assert.equal([...pantalla.matchAll(/\{isDemo \?[^]{0,80}?nextNumber/g)].length, 2)
})

test('los NIF de la demostración valen, no son de nadie y coinciden en clientes y facturas', () => {
  const clientes = [...leer('../hooks/useClients.ts').matchAll(/name: "([^"]+)", nif: "([^"]+)"/g)].map((m) => [m[1], m[2]])
  assert.equal(clientes.length, 5)
  const facturas = new Map(demoInvoices.map((f) => [f.clientName, f.clientNif]))
  for (const [nombre, nif] of [...clientes, ...facturas]) {
    assert.ok(esNifValido(nif), `${nombre}: ${nif}`)
    assert.match(nif, /^[AB]00/, 'la provincia 00 no existe: no puede ser el de una empresa de verdad')
  }
  for (const [nombre, nif] of clientes) assert.equal(facturas.get(nombre), nif, nombre)
  assert.ok(esNifValido(demoUser.nif))
  for (const f of ['../../app/dashboard/facturas/nueva/page.tsx', '../../components/InvoicePDF.tsx']) assert.ok(leer(f).includes(`"${demoUser.nif}"`), f)
})
