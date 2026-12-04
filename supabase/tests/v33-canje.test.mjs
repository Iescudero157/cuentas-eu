// V33 — Canje de simplificadas por facturas completas (F3) sobre PGlite (Postgres real embebido) con
// todas las migraciones, incluida 20261204100000_canje_simplificada_f3. Verifica en la transacción real:
//   1. Canje: la F3 sale en la serie F con FacturasSustituidas y la simplificada pasa a «sustituida».
//   2. Rechazos: F3 sin simplificada, simplificada que no es F2 o ya canjeada, otros importes, referencia
//      distinta en el registro, otra cuenta; un rechazo no consume número ni toca la simplificada.
//   3. Guard: transiciones emitida → sustituida y vuelta solo con su F3; enlace inmutable.
//   4. Una simplificada sustituida no se rectifica ni se anula; al anular la F3 vuelve a «emitida» y se
//      puede canjear otra vez.
// Todos los XML se validan contra los XSD oficiales de la AEAT y la cadena queda íntegra.
//
// Ejecutar:  node supabase/tests/v33-canje.test.mjs
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { sistemaInformaticoKuentas, xmlRegFactuSistemaFacturacion } from '../../lib/verifactu/registro-alta.ts'
import { PRODUCTOR_PRUEBAS } from '../../lib/verifactu/tests/helpers/productor-pruebas.mjs'
import {
  prepararEntradaAlta,
  validarEmision,
  reconstruirRegistroAlta,
  reconstruirRegistroAnulacion,
} from '../../lib/verifactu/emision.ts'
import { facturaAppARegistroAnulacion } from '../../lib/verifactu/factura-app.ts'
import { construirBorradorCanje } from '../../lib/verifactu/canje.ts'
import { validarRegistroXsd, validarEnvioXsd } from '../../lib/verifactu/tests/helpers/xsd-validator.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRACION = `${REPO}/migrations/20261204100000_canje_simplificada_f3.sql`
const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })

let pass = 0, fail = 0
const ok = (name) => { pass++; console.log(`PASS  ${name}`) }
const ko = (name, e) => { fail++; console.log(`FAIL  ${name} :: ${e}`) }
const check = (name, cond, detalle = '') => (cond ? ok(name) : ko(name, detalle))

async function expectOk(name, sql) {
  try { const r = await db.exec(sql); ok(name); return r } catch (e) { ko(name, e.message) }
}
async function expectErr(name, fn, needle) {
  try {
    await (typeof fn === 'string' ? db.exec(fn) : fn())
    ko(name, 'no lanzó error y debía')
  } catch (e) {
    if (!needle || e.message.toLowerCase().includes(needle.toLowerCase())) ok(name)
    else ko(name, `error distinto: ${e.message}`)
  }
}

// ---------- 0. Mock del entorno Supabase ----------
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  create schema auth;
  create table auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb default '{}'::jsonb
  );
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public to anon, authenticated, service_role;
  grant usage on schema auth to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`)

// ---------- 1. Esquema + migraciones ----------
const files = [
  ['schema.sql', `${REPO}/schema.sql`],
  ['schema-update.sql', `${REPO}/schema-update.sql`],
  ['m1 sif_config', `${REPO}/migrations/20260911100000_sif_config.sql`],
  ['m2 sif_series', `${REPO}/migrations/20260911100100_sif_series_numeracion.sql`],
  ['m3 sif_cadena_registros', `${REPO}/migrations/20260911100200_sif_cadena_registros.sql`],
  ['m4 sif_outbox_eventos', `${REPO}/migrations/20260911100300_sif_outbox_eventos.sql`],
  ['m5 invoices_estados', `${REPO}/migrations/20260911100400_invoices_estados_fiscales.sql`],
  ['m6 sif_emision (V07)', `${REPO}/migrations/20260913100000_sif_emision.sql`],
  ['m7 sif_remision (V10)', `${REPO}/migrations/20260918100000_sif_remision.sql`],
  ['m8 sif_certificados (V11)', `${REPO}/migrations/20260918110000_sif_certificados.sql`],
  ['m9 sif_incidencias (V12)', `${REPO}/migrations/20260919100000_sif_incidencias.sql`],
  ['m10 sif_multitenant (V15)', `${REPO}/migrations/20260919110000_sif_multitenant.sql`],
  ['m11 sif_hardening (V24)', `${REPO}/migrations/20260924100000_sif_hardening.sql`],
  ['m12 sif_productor_milbrotes', `${REPO}/migrations/20261016100000_sif_productor_milbrotes.sql`],
  ['m14 sif_cumplimiento_exentas_series', `${REPO}/migrations/20261120100000_sif_cumplimiento_exentas_series.sql`],
  ['m15 fecha_operacion_y_marca_factura', `${REPO}/migrations/20261126100000_fecha_operacion_y_marca_factura.sql`],
  ['m18 canje_simplificada_f3', MIGRACION],
]
for (const [name, path] of files) {
  await expectOk(`aplica ${name}`, readFileSync(path, 'utf8'))
}
await expectOk('re-aplica m18 (idempotente)', readFileSync(MIGRACION, 'utf8'))
{
  // La consulta del final del SQL (detrás del COMMIT, la que se ve en el editor de Supabase): cinco «true».
  const sql = readFileSync(MIGRACION, 'utf8')
  const r = await db.query(sql.slice(sql.lastIndexOf('COMMIT;') + 'COMMIT;'.length))
  const fila = r.rows[0] ?? {}
  check('comprobación del final del SQL: una fila con cinco «true»',
    r.rows.length === 1 && ['columna', 'estado_sustituida', 'guard', 'emision', 'anulacion'].every((k) => fila[k] === true),
    JSON.stringify(r.rows))
}
{
  const c = await db.query(`
    select pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid = 'public.invoices'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%verifactu_estado%'`)
  check('un solo CHECK de verifactu_estado y admite «sustituida»',
    c.rows.length === 1 && c.rows[0].def.includes('sustituida'), JSON.stringify(c.rows))
}

// ---------- 2. Datos semilla ----------
const A = '11111111-1111-1111-1111-111111111111'
const B = '22222222-2222-2222-2222-222222222222'
const NIF_A = 'B98407901'
const NIF_B = 'A58818501'
const ITEMS = [{ description: 'Servicio de prueba', quantity: 1, unitPrice: 40, total: 40 }]
const id = (n) => `44444444-4444-4444-4444-${String(n).padStart(12, '0')}`
const HOY = '2026-12-04'
const DATOS = { nombre: 'Cliente Ejemplo SL', nif: '12345678Z', domicilio: 'Calle Mayor 1, 28001 Madrid', email: 'admin@ejemplo.es' }

await expectOk('alta de los obligados A y B (sif_config activo)', `
  insert into auth.users (id, email) values ('${A}', 'a@test.es'), ('${B}', 'b@test.es');
  insert into sif_config (user_id, nif_obligado, nombre_razon, numero_instalacion, activo)
  values ('${A}', '${NIF_A}', 'Empresa A SL', 'KU-TESTA', true),
         ('${B}', '${NIF_B}', 'Empresa B SA', 'KU-TESTB', true);
`)

const SI = sistemaInformaticoKuentas('KU-TESTA', PRODUCTOR_PRUEBAS)
const CONFIG = {
  [A]: { user_id: A, nif_obligado: NIF_A, nombre_razon: 'Empresa A SL', numero_instalacion: 'KU-TESTA', modalidad: 'verifactu', entorno_aeat: 'pruebas', activo: true },
  [B]: { user_id: B, nif_obligado: NIF_B, nombre_razon: 'Empresa B SA', numero_instalacion: 'KU-TESTB', modalidad: 'verifactu', entorno_aeat: 'pruebas', activo: true },
}

const COLUMNAS = `id, user_id, number, date::text as date, fecha_operacion::text as fecha_operacion, due_date::text as due_date,
  client_id, client_name, client_nif, client_address, client_email, items, subtotal::float8 as subtotal, iva::float8 as iva,
  iva_rate::float8 as iva_rate, irpf::float8 as irpf, irpf_rate::float8 as irpf_rate, total::float8 as total, status,
  payment_method, payment_date::text as payment_date, verifactu_estado, numero_fiscal, tipo_factura, serie,
  rectifica_invoice_id, tipo_rectificativa, sustituye_invoice_id, operacion_exenta, exencion_detalle`

async function fila(invoiceId) {
  const r = await db.query(`select ${COLUMNAS} from invoices where id = $1`, [invoiceId])
  return r.rows[0]
}

/** Inserta un borrador con las columnas dadas (las de `invoices`). */
async function insertar(n, f, user = A) {
  const c = {
    number: `PROV-${n}`, client_name: 'Cliente de mostrador', client_nif: null, client_address: null, client_email: null,
    items: ITEMS, subtotal: 40, iva: 8.4, iva_rate: 21, irpf: 0, irpf_rate: 0, total: 48.4, date: '2026-12-02',
    due_date: null, fecha_operacion: null, status: 'pendiente', payment_method: null, payment_date: null,
    tipo_factura: null, sustituye_invoice_id: null, rectifica_invoice_id: null, tipo_rectificativa: null, ...f,
  }
  await db.query(
    `insert into invoices (id, user_id, number, client_name, client_nif, client_address, client_email, items, subtotal,
       iva, iva_rate, irpf, irpf_rate, total, date, due_date, fecha_operacion, status, payment_method, payment_date,
       tipo_factura, sustituye_invoice_id, rectifica_invoice_id, tipo_rectificativa)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)`,
    [id(n), user, c.number, c.client_name, c.client_nif, c.client_address, c.client_email, JSON.stringify(c.items),
     c.subtotal, c.iva, c.iva_rate, c.irpf, c.irpf_rate, c.total, c.date, c.due_date, c.fecha_operacion, c.status,
     c.payment_method, c.payment_date, c.tipo_factura, c.sustituye_invoice_id, c.rectifica_invoice_id, c.tipo_rectificativa]
  )
  return id(n)
}

/**
 * Borrador de la factura completa de un canje, construido como lo hace lib/verifactu/canje.ts. Se salta
 * la comprobación de estado de TypeScript (la prueban las unitarias) para ver qué dice la base de datos.
 */
async function borradorCanje(n, simplificadaId, cambios = {}, user = A) {
  const b = construirBorradorCanje({ ...(await fila(simplificadaId)), verifactu_estado: 'emitida' }, DATOS, HOY)
  const { client_id: _c, ...resto } = b
  return insertar(n, { ...resto, ...cambios }, user)
}

/** Mismo camino que lib/verifactu/emision.ts: dry-run en TS + RPC sif_emitir_factura. */
async function emitir(invoiceId, { user = A, entradaForzada = null, sustituidaForzada = undefined } = {}) {
  const inv = await fila(invoiceId)
  const rectificada = inv.rectifica_invoice_id ? await fila(inv.rectifica_invoice_id) : null
  const sustituida = sustituidaForzada !== undefined
    ? sustituidaForzada
    : inv.sustituye_invoice_id ? await fila(inv.sustituye_invoice_id) : null
  const entrada = entradaForzada ?? prepararEntradaAlta(inv, CONFIG[user], { hoy: '2026-12-31' }, rectificada, sustituida)
  const dry = validarEmision(entrada, SI)
  const r = await db.query(
    'select * from public.sif_emitir_factura($1, $2, $3, $4, $5, $6)',
    [user, invoiceId, JSON.stringify({ entrada, sistemaInformatico: SI }), Number(dry.cuotaTotal), Number(dry.importeTotal), null]
  )
  return r.rows[0]
}

async function anular(invoiceId) {
  const inv = await fila(invoiceId)
  const entrada = facturaAppARegistroAnulacion(
    { invoice_number: inv.numero_fiscal, date: inv.date },
    { nif: NIF_A, nombreRazon: 'Empresa A SL' }
  )
  const r = await db.query(
    'select * from public.sif_anular_factura($1, $2, $3)',
    [A, invoiceId, JSON.stringify({ entrada, sistemaInformatico: SI })]
  )
  return r.rows[0]
}

async function ultimoNumero(serie) {
  const s = await db.query('select ultimo_numero from sif_series where user_id = $1 and serie = $2 and ejercicio = 2026', [A, serie])
  return s.rows[0]?.ultimo_numero ?? 0
}

const xmls = []
async function guardarXml(registroId, tipo = 'alta') {
  const reg = await db.query('select registro from sif_registros where id = $1', [registroId])
  const gen = tipo === 'alta' ? reconstruirRegistroAlta(reg.rows[0].registro) : reconstruirRegistroAnulacion(reg.rows[0].registro)
  xmls.push(gen.xml)
  return gen
}

// ---------- 3. Simplificada y completa de partida ----------
const S1 = await insertar(1, { status: 'cobrada', payment_method: 'tarjeta', payment_date: '2026-12-02', due_date: '2026-12-02' })
const F1 = await insertar(2, { client_name: 'Otro Cliente SA', client_nif: '00000000T', subtotal: 100, iva: 21, total: 121 })
try {
  const r1 = await emitir(S1)
  const r2 = await emitir(F1)
  check('emitidas: simplificada S-2026-000001 (F2) y completa F-2026-000001 (F1)',
    r1.num_serie_factura === 'S-2026-000001' && r1.tipo_factura === 'F2' && r2.num_serie_factura === 'F-2026-000001',
    `${r1.num_serie_factura} ${r2.num_serie_factura}`)
  await guardarXml(r1.registro_id)
  await guardarXml(r2.registro_id)
} catch (e) { ko('emisión de partida', e.message) }

// ---------- 4. Rechazos (ninguno consume número ni toca la simplificada) ----------
const numeroF = await ultimoNumero('F')

const SIN_ENLACE = await insertar(10, { client_name: 'Cliente Ejemplo SL', client_nif: '12345678Z', date: HOY })
{
  const entradaF3 = prepararEntradaAlta(await fila(SIN_ENLACE), CONFIG[A], { hoy: '2026-12-31' }, null, await fila(S1))
  await expectErr('F3 sin sustituye_invoice_id → SIF_CANJE', () => emitir(SIN_ENLACE, { entradaForzada: entradaF3 }), 'SIF_CANJE')
}

const CON_ENLACE_F1 = await borradorCanje(11, S1)
{
  const entradaF1 = prepararEntradaAlta({ ...(await fila(CON_ENLACE_F1)), tipo_factura: null }, CONFIG[A], { hoy: '2026-12-31' })
  await expectErr('borrador enlazado a una simplificada registrado como F1 → SIF_CANJE',
    () => emitir(CON_ENLACE_F1, { entradaForzada: entradaF1 }), 'SIF_CANJE')
}
await db.query('delete from invoices where id = $1', [CON_ENLACE_F1])

const CANJE_F1 = await insertar(12, { ...construirBorradorCanje(await fila(S1), DATOS, HOY), client_id: undefined, sustituye_invoice_id: F1, subtotal: 100, iva: 21, total: 121 })
await expectErr('canjear una factura que no es simplificada (F1) → SIF_CANJE',
  async () => emitir(CANJE_F1, { sustituidaForzada: { ...(await fila(F1)), tipo_factura: 'F2' } }), 'solo se canjean facturas simplificadas')
await db.query('delete from invoices where id = $1', [CANJE_F1])

const OTRO_IMPORTE = await borradorCanje(13, S1, { subtotal: 50, iva: 10.5, total: 60.5,
  items: [{ description: 'Servicio de prueba', quantity: 1, unitPrice: 50, total: 50 }] })
await expectErr('importes distintos de los de la simplificada → SIF_CANJE_IMPORTES', () => emitir(OTRO_IMPORTE), 'SIF_CANJE_IMPORTES')
await db.query('delete from invoices where id = $1', [OTRO_IMPORTE])

const REF_DISTINTA = await borradorCanje(14, S1)
{
  const entrada = prepararEntradaAlta(await fila(REF_DISTINTA), CONFIG[A], { hoy: '2026-12-31' }, null,
    { ...(await fila(S1)), numero_fiscal: 'S-2026-000099' })
  await expectErr('FacturasSustituidas con otro número → SIF_CANJE',
    () => emitir(REF_DISTINTA, { entradaForzada: entrada }), 'FacturasSustituidas no coincide')
}
await db.query('delete from invoices where id = $1', [REF_DISTINTA])

const DE_OTRA_CUENTA = await borradorCanje(15, S1, {}, B)
await expectErr('una cuenta no canjea la simplificada de otra → SIF_SUSTITUIDA',
  () => emitir(DE_OTRA_CUENTA, { user: B, sustituidaForzada: { numero_fiscal: 'S-2026-000001', date: '2026-12-02', tipo_factura: 'F2' } }),
  'SIF_SUSTITUIDA')
await db.query('delete from invoices where id = $1', [DE_OTRA_CUENTA])

await expectErr('guard: una simplificada no pasa a «sustituida» sin su factura completa',
  `update invoices set verifactu_estado = 'sustituida' where id = '${S1}'`, 'Canje no permitido')
check('los rechazos no consumen número de la serie F', (await ultimoNumero('F')) === numeroF, String(await ultimoNumero('F')))
check('…y la simplificada sigue «emitida»', (await fila(S1)).verifactu_estado === 'emitida')

// ---------- 5. Canje correcto ----------
const F3 = await borradorCanje(20, S1)
let rF3
try {
  rF3 = await emitir(F3)
  ok('canje emitido')
} catch (e) { ko('canje emitido', e.message) }
if (rF3) {
  const inv = await fila(F3), sim = await fila(S1)
  check('  F3 en la serie ordinaria: F-2026-000002, tipo F3', rF3.num_serie_factura === 'F-2026-000002' && rF3.tipo_factura === 'F3', rF3.num_serie_factura)
  check('  la factura completa: emitida, a nombre del cliente y con la fecha de operación de la simplificada',
    inv.verifactu_estado === 'emitida' && inv.client_nif === '12345678Z' && inv.client_address === DATOS.domicilio &&
    inv.date === HOY && inv.fecha_operacion === '2026-12-02' && inv.sustituye_invoice_id === S1, JSON.stringify(inv))
  check('  el cobro de la simplificada pasa tal cual (sin cobro nuevo)', inv.status === 'cobrada' && inv.payment_date === '2026-12-02')
  check('  la simplificada queda «sustituida» sin cambiar su contenido',
    sim.verifactu_estado === 'sustituida' && sim.numero_fiscal === 'S-2026-000001' && sim.total === 48.4, JSON.stringify(sim))
  const reg = await db.query('select registro from sif_registros where id = $1', [rF3.registro_id])
  const fs = reg.rows[0].registro.entrada.facturasSustituidas
  check('  el registro guarda FacturasSustituidas = S-2026-000001 de 02-12-2026',
    fs?.length === 1 && fs[0].numSerieFactura === 'S-2026-000001' && fs[0].fechaExpedicion === '2026-12-02', JSON.stringify(fs))
  const gen = await guardarXml(rF3.registro_id)
  const val = await validarRegistroXsd(gen.xml)
  check('  XML F3 VALIDA contra el XSD oficial y la huella coincide', val.valida && gen.huella === rF3.huella, val.errores.join(' | '))
  check('  XML F3: TipoFactura F3, FacturasSustituidas, Destinatarios y FechaOperacion',
    gen.xml.includes('<sf:TipoFactura>F3</sf:TipoFactura>') && gen.xml.includes('<sf:IDFacturaSustituida>') &&
    gen.xml.includes('<sf:NIF>12345678Z</sf:NIF>') && gen.xml.includes('<sf:FechaOperacion>02-12-2026</sf:FechaOperacion>'))
}

// ---------- 6. Después del canje ----------
const OTRO_CANJE = await borradorCanje(21, S1)
await expectErr('la misma simplificada no se canjea dos veces', async () => emitir(OTRO_CANJE, { sustituidaForzada: { ...(await fila(S1)) } }), 'SIF_CANJE')
await db.query('delete from invoices where id = $1', [OTRO_CANJE])

const RECT = await insertar(22, { subtotal: -40, iva: -8.4, total: -48.4, date: HOY, rectifica_invoice_id: S1, tipo_rectificativa: 'I',
  items: [{ description: 'Rectificación', quantity: 1, unitPrice: -40, total: -40 }] })
await expectErr('una simplificada sustituida no se rectifica (se rectifica la completa)', () => emitir(RECT), 'se canjeó por una factura completa')
await db.query('delete from invoices where id = $1', [RECT])

await expectErr('una simplificada sustituida no se anula', () => anular(S1), 'SIF_NO_EMITIDA')
await expectErr('guard: la simplificada no vuelve a «emitida» mientras su F3 esté en vigor',
  `update invoices set verifactu_estado = 'emitida' where id = '${S1}'`, 'sigue sustituida')
await expectErr('guard: el enlace de la F3 es inmutable',
  `update invoices set sustituye_invoice_id = null where id = '${F3}'`, 'inmutable')
await expectErr('CHECK: solo una F3 enlaza con una simplificada (sin el guard de por medio)',
  `alter table invoices disable trigger user;
   update invoices set sustituye_invoice_id = '${S1}' where id = '${F1}';`, 'invoices_sustituye_coherente')
await expectErr('índice: no puede haber dos facturas completas en vigor para la misma simplificada',
  `alter table invoices disable trigger user;
   update invoices set sustituye_invoice_id = '${S1}', tipo_factura = 'F3' where id = '${F1}';`, 'invoices_sustituta_en_vigor_unica')
await db.exec('alter table invoices enable trigger user;')
await expectOk('el cobro sigue editable en la F3 (status no es contenido fiscal)',
  `update invoices set status = 'cobrada' where id = '${F3}'`)

// ---------- 7. Anular la F3 deja sin efecto el canje ----------
try {
  const rA = await anular(F3)
  await guardarXml(rA.registro_id, 'anulacion')
  check('anulada la F3, la simplificada vuelve a «emitida»',
    (await fila(F3)).verifactu_estado === 'anulada' && (await fila(S1)).verifactu_estado === 'emitida')
} catch (e) { ko('anular la F3', e.message) }

const F3b = await borradorCanje(23, S1)
try {
  const r = await emitir(F3b)
  await guardarXml(r.registro_id)
  check('se puede volver a canjear: F-2026-000003 y la simplificada otra vez «sustituida»',
    r.num_serie_factura === 'F-2026-000003' && (await fila(S1)).verifactu_estado === 'sustituida', r.num_serie_factura)
} catch (e) { ko('segundo canje tras anular el primero', e.message) }

// ---------- 8. Cadena y mensaje de remisión ----------
{
  const c = await db.query('select correlativo, huella, huella_anterior from sif_registros where user_id = $1 order by correlativo', [A])
  let integra = c.rows.length > 0
  for (let i = 0; i < c.rows.length; i++) {
    if (Number(c.rows[i].correlativo) !== i + 1) integra = false
    if (i > 0 && c.rows[i].huella_anterior !== c.rows[i - 1].huella) integra = false
  }
  check(`cadena íntegra: ${c.rows.length} registros consecutivos y encadenados`, integra && c.rows.length === xmls.length,
    `${c.rows.length} filas vs ${xmls.length} XML`)
  const anomalias = await db.query('select codigo from public.sif_detectar_anomalias($1)', [A])
  check('sif_detectar_anomalias: sin anomalías', anomalias.rows.length === 0, JSON.stringify(anomalias.rows))
  const envio = xmlRegFactuSistemaFacturacion({ obligadoEmision: { nombreRazon: 'Empresa A SL', nif: NIF_A } }, xmls)
  const val = await validarEnvioXsd(envio)
  check(`mensaje RegFactuSistemaFacturacion con los ${xmls.length} registros VALIDA contra SuministroLR.xsd`, val.valida,
    val.errores.join(' | '))
}

// ---------- Resumen ----------
console.log(`\nTOTAL: ${pass} PASS · ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
