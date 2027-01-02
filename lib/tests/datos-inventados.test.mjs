// Los datos de la demostración no llegan nunca a la cuenta de un usuario, y sus NIF valen pero no son de nadie (1-ene-2027).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { esNifValido } from '../verifactu/factura-fiscal.ts'
import { demoInvoices, demoUser } from '../demo-data.ts'
import { destinoTrasEntrar, esDemoAbierta } from '../auth/sesion-navegador.ts'

const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

for (const [fichero, demo] of [['useClients', 'DEMO_CLIENTS'], ['useInvoices', 'demoInvoices'], ['useTransactions', 'demoTransactions']]) {
  test(`${fichero}: si la carga falla, avisa y no enseña los datos de la demostración`, () => {
    const codigo = leer(`../hooks/${fichero}.ts`)
    const carga = codigo.slice(codigo.indexOf('const fetch'), codigo.indexOf('useEffect(() => {'))
    const [enDemo, conCuenta] = [carga.slice(0, carga.indexOf('try {')), carga.slice(carga.indexOf('try {'))]
    assert.match(enDemo, /if \(isDemo \|\| !user\) \{/)
    assert.ok(enDemo.includes(demo))
    assert.match(conCuenta, /catch \{[^}]*setErrorCarga\(true\);\s*\} finally/)
    assert.ok(!conCuenta.includes(demo), 'los datos inventados solo van en la demo')
    // Quien veía la demo y entra en otra pestaña: si su carga falla, la lista de ejemplo no se queda a la vista (S351-REV)
    assert.match(enDemo, /listaDe\.current = null;/)
    assert.match(conCuenta, /listaDe\.current = user\.id;\s*setErrorCarga\(false\);/)
    assert.match(conCuenta, /catch \{[^}]*if \(listaDe\.current !== user\.id\) set\w+\(\[\]\);/)
  })
}

test('todas las pantallas que cargan datos de la cuenta dicen cuándo no han podido', () => {
  for (const p of ['', 'ingresos/', 'gastos/', 'clientes/', 'facturas/', 'facturas/nueva/', 'impuestos/']) {
    assert.match(leer(`../../app/dashboard/${p}page.tsx`), /<AvisoCarga falla=\{errorCarga\} que="tus [a-z]+" reintentar=\{refresh\} \/>/, p)
  }
  // La previsión de caja la calcula el servidor: si falla, el aviso sale solo, sin cifras a cero debajo.
  assert.match(leer('../../app/dashboard/cashflow/page.tsx'), /<AvisoCarga falla que="tu previsión de caja" reintentar=\{cargar\} \/>/)
  assert.match(leer('../../app/dashboard/impuestos/page.tsx'), /useTaxYear\(transactions, errorCarga\)/)
})

test('mientras carga no se dice «aún no tienes», y «Nueva factura» avisa si no llega el perfil (de él sale la retención)', () => {
  for (const p of ['ingresos', 'gastos']) assert.match(leer(`../../app/dashboard/${p}/page.tsx`), /\{loading \? "Cargando…" : errorCarga \? "No se han podido cargar" : /, p)
  const nueva = leer('../../app/dashboard/facturas/nueva/page.tsx')
  assert.match(nueva, /\.then\(\(r\) => \(r\.ok \? r\.json\(\) : Promise\.reject\(new Error\("perfil"\)\)\)\)/)
  assert.match(nueva, /\.catch\(\(\) => setFalloPerfil\(true\)\);/)
  assert.match(nueva, /<AvisoCarga falla=\{falloPerfil\} que="tu perfil \(tus datos y tu retención de IRPF\)" reintentar=\{cargarPerfil\} \/>/)
})

test('la previsión de impuestos también avisa, con «Reintentar», si fallan las facturas, y no se imprime con datos que faltan', () => {
  const impuestos = leer('../../app/dashboard/impuestos/page.tsx')
  assert.match(impuestos, /<AvisoCarga falla=\{falloFacturas\} que="tus facturas" reintentar=\{reintentarFacturas\} \/>/)
  assert.match(leer('../../app/dashboard/page.tsx'), /<AvisoCarga falla=\{impuestos\.falloFacturas\} que="tus facturas" reintentar=\{impuestos\.reintentarFacturas\} \/>/)
  assert.match(impuestos, /const faltanDatos = errorCarga \|\| falloFacturas;/)
  const imprimir = impuestos.split('onClick={handleDownload').length - 1
  assert.equal(imprimir, 6)
  assert.equal([...impuestos.matchAll(/onClick=\{handleDownload\d+\}\s+disabled=\{faltanDatos\}/g)].length, imprimir)
})

test('sin sesión solo se enseñan datos de ejemplo a quien ha abierto la demo', () => {
  for (const [cookies, busqueda, demo] of [
    ['', '', false], ['', '?demo=1', true], ['kuentas_demo=1', '', true], ['a=b; kuentas_demo=1; c=d', '', true],
    ['a=b', '?demo=0', false], ['otra_kuentas_demo=1', '', false], ['kuentas_demo=10', '', false], ['kuentas_demo=', '?x=demo=1', false],
  ]) assert.equal(esDemoAbierta(cookies, busqueda), demo, `${cookies} ${busqueda}`)
  // Una sesión que se cierra en la pestaña no pasa a ser la demo ni aunque la dirección lleve ?demo=1 (S351-REV)
  assert.match(leer('../../app/dashboard/layout.tsx'), /if \(isDemo && \(sesionCerrada \|\| !esDemoAbierta\(document\.cookie, window\.location\.search\)\)\)/)
  const sesion = leer('../hooks/useAuth.tsx')
  assert.match(sesion, /sesionCerrada: huboSesion && !user,/)
  assert.equal(sesion.split('setHuboSesion(true)').length - 1, 2)
})

test('al cerrar la sesión no se enseña de paso ni el aviso de sesión cerrada ni la demo', () => {
  const sesion = leer('../hooks/useAuth.tsx')
  assert.match(sesion, /const signOut = useCallback\(async \(\) => \{[^}]*?setSaliendo\(true\);[^}]*?await cerrarSesion\(supabase\);/)
  assert.match(sesion, /const cargando = loading \|\| saliendo;\s*const isDemo = !user && !cargando;/)
  assert.match(sesion, /loading: cargando,/)
})

test('tras entrar no se sale de la aplicación, venga lo que venga en el enlace', () => {
  for (const [pedido, destino] of [
    [null, '/dashboard'], ['', '/dashboard'], ['/dashboard/clientes', '/dashboard/clientes'], ['/dashboard/facturas/nueva?x=1', '/dashboard/facturas/nueva?x=1'],
    ['https://example.com', '/dashboard'], ['//example.com', '/dashboard'], ['/\\example.com', '/dashboard'], ['javascript:alert(1)', '/dashboard'],
    // El navegador quita tabuladores y saltos de línea: «/<tab>/otra.web» es «//otra.web» (S351-REV: con esto se salía)
    ['/\t/example.com', '/dashboard'], ['/\n/example.com/x', '/dashboard'], ['/\r/example.com', '/dashboard'], ['/\t\\example.com', '/dashboard'],
    ['/\t//example.com', '/dashboard'], ['/\\\t/example.com', '/dashboard'], ['\t//example.com', '/dashboard'], [' //example.com', '/dashboard'],
    ['/.//example.com', '/dashboard'], ['/..//example.com', '/dashboard'], ['/%2e%2e//example.com', '/dashboard'], ['/dashboard/..//..//example.com', '/dashboard'],
    ['/dashboard\t/clientes', '/dashboard/clientes'], ['/dashboard/./clientes/../facturas', '/dashboard/facturas'], ['/%09/example.com', '/%09/example.com'],
    ['/dashboard/facturas/nueva?borrador=12#pie', '/dashboard/facturas/nueva?borrador=12#pie'],
    ['/conectar-ia?estado=abc&cliente=Asistente+de+IA&vuelta=https%3A%2F%2Fmcp.kuentas.eu%2Fcallback', '/conectar-ia?estado=abc&cliente=Asistente+de+IA&vuelta=https%3A%2F%2Fmcp.kuentas.eu%2Fcallback'],
  ]) {
    assert.equal(destinoTrasEntrar(pedido), destino, JSON.stringify(pedido))
    // Sea cual sea el resultado, el navegador lo lee como una página de la misma web
    const leido = new URL(destinoTrasEntrar(pedido), 'https://app.kuentas.eu/login')
    assert.equal(leido.origin, 'https://app.kuentas.eu', JSON.stringify(pedido))
    assert.ok(!leido.pathname.startsWith('//'), JSON.stringify(pedido))
  }
  assert.match(leer('../../app/(auth)/login/page.tsx'), /destinoTrasEntrar\(searchParams\.get\("redirect"\)\)/)
})

test('los enlaces «demo» de la portada abren la demo, sin precargarla', () => {
  const portada = leer('../../app/page.tsx')
  assert.equal(portada.split('href="/dashboard"').length, 1)
  assert.equal([...portada.matchAll(/href="\/dashboard\?demo=1"\s+prefetch=\{false\}/g)].length, 3)
  // «Probar demo gratis» de /herramientas llevaba a la pantalla de entrar (S351-REV)
  const herramientas = leer('../../app/herramientas/page.tsx')
  assert.equal(herramientas.split('href="/dashboard"').length, 1)
  assert.equal([...herramientas.matchAll(/href="\/dashboard\?demo=1"\s+prefetch=\{false\}/g)].length, 1)
  assert.match(leer('../../proxy.ts'), /!user && request\.nextUrl\.searchParams\.get\("demo"\) === "1"\) \{\s*supabaseResponse\.cookies\.set\("kuentas_demo", "1"/)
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
