// V34 — Dos arreglos del SIF para la 1.3.0 (migración 20261204110000) sobre PGlite (Postgres real embebido) con
// todas las migraciones del SIF, el canje F3 incluido. Verifica en la transacción real:
//   1. sif_emitir_factura: la rectificada tiene que estar en vigor y el registro tiene que citarla. Llamando a la
//      RPC directamente, una rectificativa de una factura anulada (también una simplificada, R5) o de un borrador
//      se rechaza con SIF_RECTIFICADA sin consumir número ni tocar la cadena; la de una emitida o ya rectificada
//      sigue saliendo; la de una simplificada canjeada conserva su mensaje; la carrera rectificativa/anulación es
//      coherente en los dos órdenes. Un registro que cita en FacturasRectificadas otra factura (número, fecha o
//      NIF del emisor), ninguna o más de una se rechaza con SIF_RECTIFICADA, y una R sin rectifica_invoice_id, con
//      SIF_RECTIFICATIVA; el canje exige también el NIF del emisor en FacturasSustituidas. El orden de bloqueos y
//      la firma de la función no cambian.
//   2. sif_registrar_evento: la versión del SIF entra en la huella del evento (p_version) y se guarda en
//      datos.versionSif. Las llamadas de main (cuatro parámetros con nombre, sin p_version) siguen funcionando,
//      con 1.2.0; las del código nuevo pasan VERSION_SIF; una versión vacía o mal formada se rechaza
//      (SIF_VERSION) sin anotar nada. Los eventos anteriores (Version=1.0.0, sin versionSif) y los nuevos forman
//      una cadena que se verifica entera en TypeScript (verificarCadenaEventos y la del export).
//   3. El SQL es idempotente, se para sin cambiar nada si falta el canje y su consulta final da cinco «true».
//
// Ejecutar:  node supabase/tests/v34-rectificada-version-eventos.test.mjs
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { sistemaInformaticoKuentas, VERSION_SIF } from '../../lib/verifactu/registro-alta.ts'
import { PRODUCTOR_SIF } from '../../lib/verifactu/productor-sif.ts'
import { PRODUCTOR_PRUEBAS } from '../../lib/verifactu/tests/helpers/productor-pruebas.mjs'
import { prepararEntradaAlta, validarEmision } from '../../lib/verifactu/emision.ts'
import { facturaAppARegistroAnulacion } from '../../lib/verifactu/factura-app.ts'
import { construirBorradorCanje } from '../../lib/verifactu/canje.ts'
import { huellaEvento } from '../../lib/verifactu/huella.ts'
import { verificarCadenaEventos } from '../../lib/verifactu/registro-evento.ts'
import { verificarEventosExportados } from '../../lib/verifactu/export.ts'
import { registrarEventosDeteccion } from '../../lib/verifactu/integridad.ts'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const CANJE = `${REPO}/migrations/20261204100000_canje_simplificada_f3.sql`
const MIGRACION = `${REPO}/migrations/20261204110000_sif_rectificada_y_version_eventos.sql`
const SQL_MIGRACION = readFileSync(MIGRACION, 'utf8')

let pass = 0, fail = 0
const ok = (name) => { pass++; console.log(`PASS  ${name}`) }
const ko = (name, e) => { fail++; console.log(`FAIL  ${name} :: ${e}`) }
const check = (name, cond, detalle = '') => (cond ? ok(name) : ko(name, detalle))

async function expectOk(db, name, sql) {
  try { const r = await db.exec(sql); ok(name); return r } catch (e) { ko(name, e.message) }
}
async function expectErr(name, fn, needle) {
  try {
    await fn()
    ko(name, 'no lanzó error y debía')
  } catch (e) {
    if (!needle || e.message.toLowerCase().includes(needle.toLowerCase())) ok(name)
    else ko(name, `error distinto: ${e.message}`)
  }
}

// ---------- 0. Mock del entorno Supabase y migraciones ----------
async function nuevaBd() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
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
  return db
}

const BASE = [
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
]

async function migrar(db, lista, etiqueta = '') {
  for (const [name, path] of lista) await expectOk(db, `${etiqueta}aplica ${name}`, readFileSync(path, 'utf8'))
}

const fuente = async (db, proname) => (await db.query(
  `select pg_get_function_identity_arguments(oid) as args, prosrc from pg_proc
    where proname = $1 and pronamespace = 'public'::regnamespace`, [proname])).rows

// ---------- 1. Sin el canje, el SQL se para y no cambia nada ----------
{
  const db0 = await nuevaBd()
  await migrar(db0, BASE, '[sin canje] ')
  await expectErr('[sin canje] el SQL se para: «Falta el canje»', () => db0.exec(SQL_MIGRACION), 'Falta el canje')
  await db0.exec('rollback')  // lo que hace el editor de Supabase al fallar el script: no queda nada a medias
  const ev = await fuente(db0, 'sif_registrar_evento')
  const em = await fuente(db0, 'sif_emitir_factura')
  check('[sin canje] sif_registrar_evento sigue como estaba (cuatro parámetros, sin p_version)',
    ev.length === 1 && !ev[0].args.includes('p_version') && ev[0].prosrc.includes('Version=1.0.0'), JSON.stringify(ev.map((f) => f.args)))
  check('[sin canje] sif_emitir_factura sigue como estaba',
    em.length === 1 && !em[0].prosrc.includes('solo se rectifica una factura emitida'))
  await db0.close()
}

// ---------- 2. Con el canje: eventos ANTERIORES (Version=1.0.0), migración y re-migración ----------
const db = await nuevaBd()
await migrar(db, [...BASE, ['m18 canje_simplificada_f3', CANJE]])

const A = '11111111-1111-1111-1111-111111111111'
const NIF_A = 'B98407901'
const ITEMS = [{ description: 'Servicio de prueba', quantity: 1, unitPrice: 40, total: 40 }]
const id = (n) => `55555555-5555-5555-5555-${String(n).padStart(12, '0')}`
const HOY = '2026-12-04'
const DATOS_CLIENTE = { nombre: 'Cliente Ejemplo SL', nif: '12345678Z', domicilio: 'Calle Mayor 1, 28001 Madrid', email: 'admin@ejemplo.es' }

await expectOk(db, 'alta del obligado A (sif_config activo)', `
  insert into auth.users (id, email) values ('${A}', 'a@test.es');
  insert into sif_config (user_id, nif_obligado, nombre_razon, numero_instalacion, activo)
  values ('${A}', '${NIF_A}', 'Empresa A SL', 'KU-TESTA', true);
`)

// Dos eventos con la función de hoy en producción (20261016100000): huella con Version=1.0.0 fija.
{
  const e1 = (await db.query(`select * from public.sif_registrar_evento($1, 'deteccion_anomalias_registros', $2, $3)`,
    [A, PRODUCTOR_PRUEBAS.nif, JSON.stringify({ anomaliasDetectadas: 0 })])).rows[0]
  const e2 = (await db.query(`select * from public.sif_registrar_evento($1, 'export_registros', $2, $3)`,
    [A, PRODUCTOR_PRUEBAS.nif, JSON.stringify({ registros: 0 })])).rows[0]
  check('antes del arreglo: dos eventos encadenados con la función de cuatro parámetros',
    e1.primer_evento === true && Number(e2.correlativo) === 2 && e2.huella_anterior === e1.huella)
}

await expectOk(db, 'aplica m19 rectificada_y_version_eventos', SQL_MIGRACION)
await expectOk(db, 're-aplica m19 (idempotente)', SQL_MIGRACION)
{
  // La consulta del final del SQL (detrás del COMMIT, la que se ve en el editor de Supabase): cinco «true».
  const r = await db.query(SQL_MIGRACION.slice(SQL_MIGRACION.lastIndexOf('COMMIT;') + 'COMMIT;'.length))
  const fila = r.rows[0] ?? {}
  check('comprobación del final del SQL: una fila con cinco «true»',
    r.rows.length === 1 && ['rectificativas', 'canje_intacto', 'una_funcion_de_eventos', 'version_en_eventos', 'permisos_eventos']
      .every((k) => fila[k] === true), JSON.stringify(r.rows))
}
{
  const ev = await fuente(db, 'sif_registrar_evento')
  check('una sola sif_registrar_evento, con p_version (la de cuatro parámetros ya no existe)',
    ev.length === 1 && ev[0].args === 'p_user_id uuid, p_tipo_evento text, p_productor_nif text, p_datos jsonb, p_version text',
    JSON.stringify(ev.map((f) => f.args)))
  const em = await fuente(db, 'sif_emitir_factura')
  check('sif_emitir_factura: misma firma que en main (la app la llama igual)',
    em.length === 1 && em[0].args === 'p_user_id uuid, p_invoice_id uuid, p_registro jsonb, p_cuota_total numeric, p_importe_total numeric, p_serie text',
    JSON.stringify(em.map((f) => f.args)))
  // Orden de bloqueos de V15 (sin interbloqueo rectificativa/anulación): igual que antes.
  const src = em[0]?.prosrc ?? ''
  const CADENA_LOCK = 'from public.sif_cadena c where c.user_id = p_user_id for update'
  const posRect = src.indexOf('i.id = v_invoice.rectifica_invoice_id and i.user_id = p_user_id')
  const posCadena = src.indexOf(CADENA_LOCK)
  const posCheck = src.indexOf('solo se rectifica una factura emitida')
  const posRegistro = src.indexOf('FacturasRectificadas no coincide')
  const posSinEnlace = src.indexOf('falta rectifica_invoice_id')
  check('orden de bloqueos intacto: rectificada (FOR UPDATE) → comprobaciones nuevas → sif_cadena',
    posRect > 0 && src.slice(posRect, posRect + 200).includes('for update') && posCheck > posRect &&
      posRegistro > posCheck && posSinEnlace > 0 && posCadena > posRegistro && posCadena > posSinEnlace,
    `posRect=${posRect} posCheck=${posCheck} posRegistro=${posRegistro} posSinEnlace=${posSinEnlace} posCadena=${posCadena}`)
}

// ---------- 3. Utilidades de emisión (mismo camino que lib/verifactu/emision.ts) ----------
const SI = sistemaInformaticoKuentas('KU-TESTA', PRODUCTOR_PRUEBAS)
const CONFIG = { user_id: A, nif_obligado: NIF_A, nombre_razon: 'Empresa A SL', numero_instalacion: 'KU-TESTA', modalidad: 'verifactu', entorno_aeat: 'pruebas', activo: true }

const COLUMNAS = `id, user_id, number, date::text as date, fecha_operacion::text as fecha_operacion, due_date::text as due_date,
  client_id, client_name, client_nif, client_address, client_email, items, subtotal::float8 as subtotal, iva::float8 as iva,
  iva_rate::float8 as iva_rate, irpf::float8 as irpf, irpf_rate::float8 as irpf_rate, total::float8 as total, status,
  payment_method, payment_date::text as payment_date, verifactu_estado, numero_fiscal, tipo_factura, serie,
  rectifica_invoice_id, tipo_rectificativa, sustituye_invoice_id, operacion_exenta, exencion_detalle`

const fila = async (invoiceId) => (await db.query(`select ${COLUMNAS} from invoices where id = $1`, [invoiceId])).rows[0]

/** Inserta un borrador con las columnas dadas (las de `invoices`). */
async function insertar(n, f) {
  const c = {
    number: `PROV-${n}`, client_name: 'Otro Cliente SA', client_nif: '00000000T', client_address: null, client_email: null,
    items: ITEMS, subtotal: 40, iva: 8.4, iva_rate: 21, irpf: 0, irpf_rate: 0, total: 48.4, date: '2026-12-02',
    due_date: null, fecha_operacion: null, status: 'pendiente', payment_method: null, payment_date: null,
    tipo_factura: null, sustituye_invoice_id: null, rectifica_invoice_id: null, tipo_rectificativa: null, ...f,
  }
  await db.query(
    `insert into invoices (id, user_id, number, client_name, client_nif, client_address, client_email, items, subtotal,
       iva, iva_rate, irpf, irpf_rate, total, date, due_date, fecha_operacion, status, payment_method, payment_date,
       tipo_factura, sustituye_invoice_id, rectifica_invoice_id, tipo_rectificativa)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)`,
    [id(n), A, c.number, c.client_name, c.client_nif, c.client_address, c.client_email, JSON.stringify(c.items),
     c.subtotal, c.iva, c.iva_rate, c.irpf, c.irpf_rate, c.total, c.date, c.due_date, c.fecha_operacion, c.status,
     c.payment_method, c.payment_date, c.tipo_factura, c.sustituye_invoice_id, c.rectifica_invoice_id, c.tipo_rectificativa]
  )
  return id(n)
}

const simplificada = (n) => insertar(n, { client_name: 'Cliente de mostrador', client_nif: null, status: 'cobrada',
  payment_method: 'tarjeta', payment_date: '2026-12-02', due_date: '2026-12-02' })

/** Rectificativa por diferencias (-10 € de base) de `rectificadaId`. */
const rectificativa = (n, rectificadaId, f = {}) => insertar(n, {
  subtotal: -10, iva: -2.1, total: -12.1, date: HOY, rectifica_invoice_id: rectificadaId, tipo_rectificativa: 'I',
  items: [{ description: 'Rectificación', quantity: 1, unitPrice: -10, total: -10 }], ...f,
})

/**
 * Dry-run en TS + RPC sif_emitir_factura, como lib/verifactu/emision.ts. `rectificadaForzada` sustituye a la
 * fila de la rectificada al preparar el registro, y `retocar` cambia el registro después del dry-run: así se
 * fabrica la llamada directa a la RPC que la app no hace.
 */
async function emitir(invoiceId, { rectificadaForzada, sustituida = null, retocar } = {}) {
  const inv = await fila(invoiceId)
  const rectificada = rectificadaForzada !== undefined
    ? rectificadaForzada
    : inv.rectifica_invoice_id ? await fila(inv.rectifica_invoice_id) : null
  const entrada = prepararEntradaAlta(inv, CONFIG, { hoy: '2026-12-31' }, rectificada, sustituida)
  const dry = validarEmision(entrada, SI)
  const enviada = structuredClone(entrada)
  if (retocar) retocar(enviada)
  const r = await db.query(
    'select * from public.sif_emitir_factura($1, $2, $3, $4, $5, $6)',
    [A, invoiceId, JSON.stringify({ entrada: enviada, sistemaInformatico: SI }), Number(dry.cuotaTotal), Number(dry.importeTotal), null]
  )
  return r.rows[0]
}

async function anular(invoiceId) {
  const inv = await fila(invoiceId)
  const entrada = facturaAppARegistroAnulacion({ invoice_number: inv.numero_fiscal, date: inv.date }, { nif: NIF_A, nombreRazon: 'Empresa A SL' })
  const r = await db.query('select * from public.sif_anular_factura($1, $2, $3)', [A, invoiceId, JSON.stringify({ entrada, sistemaInformatico: SI })])
  return r.rows[0]
}

/** Cadena, cola de remisión y numeración del obligado: un rechazo no debe mover nada de esto. */
async function huellaDelEstado() {
  const c = await db.query('select correlativo_ultimo::int as n, ultima_huella from sif_cadena where user_id = $1', [A])
  const o = await db.query('select count(*)::int as n from sif_outbox where user_id = $1', [A])
  const s = await db.query('select serie, ultimo_numero from sif_series where user_id = $1 order by serie', [A])
  return JSON.stringify({ cadena: c.rows[0] ?? null, outbox: o.rows[0].n, series: s.rows })
}

async function rechazada(name, rectId, needle, opciones = {}) {
  const antes = await huellaDelEstado()
  const filaAntes = await fila(rectId)
  await expectErr(name, () => emitir(rectId, opciones), needle)
  const despues = await huellaDelEstado()
  const filaDespues = await fila(rectId)
  check(`  sin número ni registro: cadena, cola y series intactas; la factura sigue en borrador`,
    antes === despues && filaDespues.verifactu_estado === 'borrador' && filaDespues.numero_fiscal === null &&
      filaAntes.verifactu_estado === 'borrador',
    `${antes} → ${despues}`)
}

// ---------- 4. Facturas de partida ----------
const F1 = await insertar(1, { subtotal: 100, iva: 21, total: 121 })
const F2 = await insertar(2, { subtotal: 100, iva: 21, total: 121 })
const S1 = await simplificada(3)
const BORRADOR = await insertar(4, { subtotal: 100, iva: 21, total: 121 })
try {
  const r1 = await emitir(F1)
  const r2 = await emitir(F2)
  const r3 = await emitir(S1)
  await anular(F2)
  await anular(S1)
  check('de partida: F1 emitida; F2 y S1 (simplificada) emitidas y anuladas; un borrador sin emitir',
    r1.num_serie_factura === 'F-2026-000001' && r2.num_serie_factura === 'F-2026-000002' && r3.tipo_factura === 'F2' &&
      (await fila(F2)).verifactu_estado === 'anulada' && (await fila(S1)).verifactu_estado === 'anulada' &&
      (await fila(BORRADOR)).verifactu_estado === 'borrador',
    `${r1.num_serie_factura} ${r2.num_serie_factura} ${r3.num_serie_factura}`)
} catch (e) { ko('emisión de partida', e.message) }

// ---------- 5. Rectificativas rechazadas por la base de datos (llamada directa a la RPC) ----------
{
  const R_ANULADA = await rectificativa(10, F2)
  // El dry-run de TypeScript (prepararEntradaAlta) deja pasar una anulada: tiene número fiscal. La app la frena
  // antes, en construirBorradorRectificativa; quien llama a la RPC directamente se la salta.
  await rechazada('rectificativa de una factura ANULADA → SIF_RECTIFICADA', R_ANULADA, 'SIF_RECTIFICADA: solo se rectifica una factura emitida')
  check('  la anulada sigue anulada', (await fila(F2)).verifactu_estado === 'anulada')

  const R5_ANULADA = await rectificativa(11, S1, { client_name: 'Cliente de mostrador', client_nif: null })
  await rechazada('R5 de una simplificada ANULADA → SIF_RECTIFICADA', R5_ANULADA, 'está "anulada"')

  const R_BORRADOR = await rectificativa(12, BORRADOR)
  // Un borrador no tiene número: para fabricar el registro se le pone uno inventado (la BD no se lo cree).
  await rechazada('rectificativa de un BORRADOR → SIF_RECTIFICADA', R_BORRADOR, 'está "borrador"',
    { rectificadaForzada: { ...(await fila(BORRADOR)), numero_fiscal: 'F-2026-000099' } })
  check('  el borrador sigue en borrador y sin número', (await fila(BORRADOR)).verifactu_estado === 'borrador' &&
    (await fila(BORRADOR)).numero_fiscal === null)

  for (const r of [R_ANULADA, R5_ANULADA, R_BORRADOR]) await db.query('delete from invoices where id = $1', [r])
}

// ---------- 6. Rectificativas que siguen saliendo: de una emitida y de una ya rectificada ----------
{
  const R1 = await rectificativa(20, F1)
  try {
    const r = await emitir(R1)
    check('rectificativa de una EMITIDA: sale en la serie R y la original pasa a «rectificada»',
      r.num_serie_factura === 'R-2026-000001' && /^R[1-4]$/.test(r.tipo_factura) && (await fila(F1)).verifactu_estado === 'rectificada',
      `${r.num_serie_factura} ${r.tipo_factura} ${(await fila(F1)).verifactu_estado}`)
  } catch (e) { ko('rectificativa de una emitida', e.message) }

  const R2 = await rectificativa(21, F1, { subtotal: -5, iva: -1.05, total: -6.05,
    items: [{ description: 'Segunda rectificación', quantity: 1, unitPrice: -5, total: -5 }] })
  try {
    const r = await emitir(R2)
    check('rectificativa de una YA RECTIFICADA (diferencias sucesivas): sale y la original sigue «rectificada»',
      r.num_serie_factura === 'R-2026-000002' && (await fila(F1)).verifactu_estado === 'rectificada', r.num_serie_factura)
  } catch (e) { ko('rectificativa de una ya rectificada', e.message) }
}

// ---------- 7. La simplificada canjeada conserva su mensaje propio ----------
{
  const S2 = await simplificada(30)
  await emitir(S2)
  const borrador = construirBorradorCanje({ ...(await fila(S2)), verifactu_estado: 'emitida' }, DATOS_CLIENTE, HOY)
  const resto = { ...borrador }
  delete resto.client_id
  const F3 = await insertar(31, resto)
  try {
    const r = await emitir(F3, { sustituida: await fila(S2) })
    check('canje: la F3 sale y la simplificada queda «sustituida»',
      r.tipo_factura === 'F3' && (await fila(S2)).verifactu_estado === 'sustituida', r.tipo_factura)
  } catch (e) { ko('canje de partida', e.message) }
  const R_SUST = await rectificativa(32, S2, { client_name: 'Cliente de mostrador', client_nif: null })
  await rechazada('rectificativa de una simplificada SUSTITUIDA → su mensaje del canje (no el genérico)', R_SUST,
    'se canjeó por una factura completa')
  await db.query('delete from invoices where id = $1', [R_SUST])
}

// ---------- 8. Carrera rectificativa / anulación, en los dos órdenes ----------
{
  const G1 = await insertar(40, { subtotal: 100, iva: 21, total: 121 })
  const G2 = await insertar(41, { subtotal: 100, iva: 21, total: 121 })
  await emitir(G1)
  await emitir(G2)

  // Primero la rectificativa: sale; después la anulación de la original ya no procede (está «rectificada»).
  const RG1 = await rectificativa(42, G1)
  try { await emitir(RG1); ok('orden 1: la rectificativa se emite') } catch (e) { ko('orden 1: la rectificativa se emite', e.message) }
  await expectErr('orden 1: anular después la original → SIF_NO_EMITIDA', () => anular(G1), 'SIF_NO_EMITIDA')

  // Primero la anulación: sale; después la rectificativa de una anulada ya no procede.
  try { await anular(G2); ok('orden 2: la anulación se emite') } catch (e) { ko('orden 2: la anulación se emite', e.message) }
  const RG2 = await rectificativa(43, G2)
  await rechazada('orden 2: rectificar después la anulada → SIF_RECTIFICADA', RG2, 'SIF_RECTIFICADA')
  await db.query('delete from invoices where id = $1', [RG2])
}

// ---------- 8 bis. El registro cita la factura que se rectifica (FacturasRectificadas) ----------
{
  const H1 = await insertar(50, { subtotal: 100, iva: 21, total: 121 })
  const H2 = await insertar(51, { subtotal: 100, iva: 21, total: 121 })
  await emitir(H1)
  await emitir(H2)
  const h1 = await fila(H1)
  const h2 = await fila(H2)
  const OTRO_NIF = 'B00000000'  // un emisor que no es el obligado A
  const citaDeH2 = () => ({ idEmisorFactura: NIF_A, numSerieFactura: h2.numero_fiscal, fechaExpedicion: h2.date })

  const RH = await rectificativa(52, H1)
  await rechazada('el registro cita OTRA factura (rectifica H1, cita H2) → SIF_RECTIFICADA', RH,
    'FacturasRectificadas no coincide', { rectificadaForzada: h2 })
  await rechazada('el registro cita H1 con otra fecha de expedición → SIF_RECTIFICADA', RH,
    'FacturasRectificadas no coincide', { rectificadaForzada: { ...h1, date: '2026-12-03' } })
  await rechazada('el registro cita H1 con el NIF de otro emisor → SIF_RECTIFICADA', RH,
    'FacturasRectificadas no coincide', { retocar: (e) => { e.facturasRectificadas[0].idEmisorFactura = OTRO_NIF } })
  await rechazada('registro sin FacturasRectificadas → SIF_RECTIFICADA', RH,
    'una única factura rectificada', { retocar: (e) => { delete e.facturasRectificadas } })
  await rechazada('registro con FacturasRectificadas vacío → SIF_RECTIFICADA', RH,
    'una única factura rectificada', { retocar: (e) => { e.facturasRectificadas = [] } })
  await rechazada('el registro cita H1 y además H2 → SIF_RECTIFICADA', RH,
    'una única factura rectificada', { retocar: (e) => { e.facturasRectificadas.push(citaDeH2()) } })
  await rechazada('FacturasRectificadas que no es una lista → SIF_RECTIFICADA', RH,
    'una única factura rectificada', { retocar: (e) => { e.facturasRectificadas = e.facturasRectificadas[0] } })
  check('  H1 y H2 siguen «emitida»',
    (await fila(H1)).verifactu_estado === 'emitida' && (await fila(H2)).verifactu_estado === 'emitida')

  // La misma factura escrita de otra forma que el XML acepta: sin NIF del citado (el XML pone el del emisor del
  // registro) y fecha dd-mm-aaaa; o el NIF en minúsculas y con espacios (el XML lo normaliza).
  try {
    const r = await emitir(RH, { retocar: (e) => {
      delete e.facturasRectificadas[0].idEmisorFactura
      e.facturasRectificadas[0].fechaExpedicion = '02-12-2026'
    } })
    check('cita H1 sin NIF y con la fecha en dd-mm-aaaa: sale y H1 pasa a «rectificada»',
      /^R-2026-\d{6}$/.test(r.num_serie_factura) && (await fila(H1)).verifactu_estado === 'rectificada', r.num_serie_factura)
  } catch (e) { ko('cita H1 sin NIF y con la fecha en dd-mm-aaaa', e.message) }
  const RH2 = await rectificativa(53, H1, { subtotal: -5, iva: -1.05, total: -6.05,
    items: [{ description: 'Segunda rectificación', quantity: 1, unitPrice: -5, total: -5 }] })
  try {
    const r = await emitir(RH2, { retocar: (e) => { e.facturasRectificadas[0].idEmisorFactura = ` ${NIF_A.toLowerCase()} ` } })
    check('cita H1 con el NIF en minúsculas y con espacios: sale', /^R-2026-\d{6}$/.test(r.num_serie_factura), r.num_serie_factura)
  } catch (e) { ko('cita H1 con el NIF en minúsculas y con espacios', e.message) }

  // Una rectificativa (R1-R5) dice qué factura rectifica: sin rectifica_invoice_id, nada comprobaría la que cita.
  const SUELTA = await insertar(54, {})
  await rechazada('una R1 sin rectifica_invoice_id que cita H2 en su registro → SIF_RECTIFICATIVA', SUELTA,
    'falta rectifica_invoice_id', { retocar: (e) => {
      e.tipoFactura = 'R1'
      e.tipoRectificativa = 'I'
      e.facturasRectificadas = [citaDeH2()]
    } })
  check('  H2 sigue «emitida»', (await fila(H2)).verifactu_estado === 'emitida')
  await db.query('delete from invoices where id = $1', [SUELTA])

  // Canje: FacturasSustituidas tiene que llevar también el NIF del emisor (antes, solo número y fecha).
  const S3 = await simplificada(55)
  await emitir(S3)
  const borrador = construirBorradorCanje({ ...(await fila(S3)), verifactu_estado: 'emitida' }, DATOS_CLIENTE, HOY)
  const resto = { ...borrador }
  delete resto.client_id
  const F3B = await insertar(56, resto)
  await rechazada('canje cuyo registro cita la simplificada con el NIF de otro emisor → SIF_CANJE', F3B,
    'FacturasSustituidas no coincide',
    { sustituida: await fila(S3), retocar: (e) => { e.facturasSustituidas[0].idEmisorFactura = OTRO_NIF } })
  check('  la simplificada sigue «emitida»', (await fila(S3)).verifactu_estado === 'emitida')
  try {
    const r = await emitir(F3B, { sustituida: await fila(S3) })
    check('el mismo canje con el registro bien: sale la F3 y la simplificada queda «sustituida»',
      r.tipo_factura === 'F3' && (await fila(S3)).verifactu_estado === 'sustituida', r.tipo_factura)
  } catch (e) { ko('el mismo canje con el registro bien', e.message) }
}

// ---------- 9. Cadena de registros: íntegra (sif_detectar_anomalias no cambia) ----------
{
  const c = await db.query('select correlativo, huella, huella_anterior from sif_registros where user_id = $1 order by correlativo', [A])
  let integra = c.rows.length > 0
  for (let i = 0; i < c.rows.length; i++) {
    if (Number(c.rows[i].correlativo) !== i + 1) integra = false
    if (i > 0 && c.rows[i].huella_anterior !== c.rows[i - 1].huella) integra = false
  }
  check(`cadena de registros íntegra: ${c.rows.length} registros consecutivos y encadenados`, integra)
  const anomalias = await db.query('select codigo from public.sif_detectar_anomalias($1)', [A])
  check('sif_detectar_anomalias: sin anomalías', anomalias.rows.length === 0, JSON.stringify(anomalias.rows))
}

// ---------- 10. sif_registrar_evento con la versión del SIF ----------
/** Cliente con la forma de supabase-js: rpc(nombre, parámetros) → llamada con parámetros con nombre, como PostgREST. */
const cliente = {
  async rpc(fn, params = {}) {
    const claves = Object.keys(params).filter((k) => params[k] !== undefined)
    const sql = `select * from public.${fn}(${claves.map((k, i) => `${k} => $${i + 1}`).join(', ')})`
    const valores = claves.map((k) => (params[k] !== null && typeof params[k] === 'object' ? JSON.stringify(params[k]) : params[k]))
    try {
      return { data: (await db.query(sql, valores)).rows, error: null }
    } catch (e) {
      return { data: null, error: { message: e.message } }
    }
  },
}
const eventos = async () => (await db.query(
  `select correlativo::int as correlativo, tipo_evento, datos, primer_evento, huella_anterior, tipo_huella, huella,
          fecha_hora_huso_gen, generado_at::text as generado_at
     from sif_eventos where user_id = $1 order by correlativo`, [A])).rows
const ultimoEvento = async () => (await eventos()).at(-1)

/** Datos de la huella de un evento guardado: sin datos.versionSif es de antes del arreglo (Version=1.0.0). */
const datosHuella = (ev, { version } = {}) => ({
  NIFSistemaInformatico: ev.datos.nifProductor,
  ID: '',
  IdSistemaInformatico: '01',
  Version: version ?? ev.datos.versionSif ?? '1.0.0',
  NumeroInstalacion: 'KU-TESTA',
  NIFObligadoEmision: NIF_A,
  TipoEvento: ev.datos.tipoEventoOficial,
  FechaHoraHusoGenEvento: ev.fecha_hora_huso_gen,
})

{
  // a) Como llama hoy main (lib/verifactu/integridad.ts, api/verifactu/export, verifactu-exportar): sin p_version.
  const r = await cliente.rpc('sif_registrar_evento', {
    p_user_id: A, p_tipo_evento: 'export_registros', p_productor_nif: PRODUCTOR_SIF.nif, p_datos: { origen: 'main' },
  })
  const ev = await ultimoEvento()
  check('llamada de main (cuatro parámetros con nombre, sin p_version): se anota', r.error === null && ev.correlativo === 3,
    r.error?.message)
  check('  con la versión por defecto 1.2.0 en datos.versionSif y en la huella',
    ev.datos.versionSif === '1.2.0' && ev.huella === huellaEvento(datosHuella(ev, { version: '1.2.0' }), ev.huella_anterior),
    JSON.stringify(ev.datos))

  // b) Como llama el código nuevo: registrarEventosDeteccion pasa p_version = VERSION_SIF.
  const n = await registrarEventosDeteccion(cliente, A, 3, [])
  const ev2 = await ultimoEvento()
  check('código nuevo (registrarEventosDeteccion): anota el evento 03 con VERSION_SIF y el NIF del productor',
    n === 1 && ev2.tipo_evento === 'deteccion_anomalias_registros' && ev2.datos.versionSif === VERSION_SIF &&
      ev2.datos.nifProductor === PRODUCTOR_SIF.nif,
    JSON.stringify(ev2.datos))
  check('  huella SQL ≡ huella TS con Version = VERSION_SIF',
    ev2.huella === huellaEvento(datosHuella(ev2, { version: VERSION_SIF }), ev2.huella_anterior))

  // c) Otra versión: entra de verdad en la huella (no es un dato decorativo).
  await db.query(`select * from public.sif_registrar_evento($1, 'export_eventos', $2, $3, '1.3.0')`,
    [A, PRODUCTOR_PRUEBAS.nif, JSON.stringify({ versionSif: '9.9.9', nifProductor: 'X' })])
  const ev3 = await ultimoEvento()
  check('versión 1.3.0: en datos.versionSif (manda la de la función, no la de p_datos) y en la huella',
    ev3.datos.versionSif === '1.3.0' && ev3.datos.nifProductor === PRODUCTOR_PRUEBAS.nif &&
      ev3.huella === huellaEvento(datosHuella(ev3, { version: '1.3.0' }), ev3.huella_anterior),
    JSON.stringify(ev3.datos))
  check('  con Version=1.0.0 la huella sería otra',
    ev3.huella !== huellaEvento(datosHuella(ev3, { version: '1.0.0' }), ev3.huella_anterior))

  // d) Versión vacía o mal formada: se rechaza y no se anota nada.
  const total = (await eventos()).length
  for (const [nombre, valor] of [['vacía', "''"], ['nula', 'null'], ['incompleta', "'1.3'"], ['con marcador', "'{{VERSION}}'"],
    ['con texto añadido', "'1.3.0&ID=x'"]]) {
    await expectErr(`versión ${nombre} → SIF_VERSION`, () => db.query(
      `select * from public.sif_registrar_evento($1, 'export_registros', $2, '{}', ${valor})`, [A, PRODUCTOR_PRUEBAS.nif]), 'SIF_VERSION')
  }
  const rMal = await cliente.rpc('sif_registrar_evento', {
    p_user_id: A, p_tipo_evento: 'export_registros', p_productor_nif: PRODUCTOR_SIF.nif, p_datos: {}, p_version: '',
  })
  check('versión vacía por PostgREST → error SIF_VERSION', rMal.error !== null && rMal.error.message.includes('SIF_VERSION'), rMal.error?.message)
  check('  ningún evento anotado por los intentos rechazados', (await eventos()).length === total)

  // e) Las guardas de antes siguen: solo el servidor, productor con NIF, tipo conocido.
  await db.exec(`select set_config('request.jwt.claim.sub', '${A}', false)`)
  await expectErr('un usuario autenticado no registra eventos (SIF_SOLO_SERVICIO)', () => db.query(
    `select * from public.sif_registrar_evento($1, 'anomalia_registro', $2, '{}', $3)`, [A, PRODUCTOR_PRUEBAS.nif, VERSION_SIF]), 'SIF_SOLO_SERVICIO')
  await db.exec(`select set_config('request.jwt.claim.sub', '', false)`)
  await expectErr('productor sin NIF → SIF_PRODUCTOR_SIN_NIF', () => db.query(
    `select * from public.sif_registrar_evento($1, 'anomalia_registro', '', '{}', $2)`, [A, VERSION_SIF]), 'SIF_PRODUCTOR_SIN_NIF')
  await expectErr('tipo de evento desconocido → SIF_TIPO_EVENTO', () => db.query(
    `select * from public.sif_registrar_evento($1, 'tipo_inventado', $2, '{}', $3)`, [A, PRODUCTOR_PRUEBAS.nif, VERSION_SIF]), 'SIF_TIPO_EVENTO')
  await expectErr('sif_eventos sigue siendo append-only', () => db.exec(
    `update sif_eventos set datos = '{}'::jsonb where user_id = '${A}'`), 'append-only')
}

// ---------- 11. La cadena de eventos, ANTERIORES y nuevos, se verifica entera en TypeScript ----------
{
  const filas = await eventos()
  const eslabones = (fn) => filas.map((ev) => ({
    primerEvento: ev.primer_evento, huellaAnterior: ev.huella_anterior, huella: ev.huella, datos: fn(ev),
  }))
  const v = verificarCadenaEventos(eslabones((ev) => datosHuella(ev)))
  check(`verificarCadenaEventos: ${filas.length} eventos (2 con 1.0.0 de antes, el resto con su versión) → cadena válida`,
    v.valida && filas.length === 5 && filas.filter((ev) => !ev.datos.versionSif).length === 2, JSON.stringify(v.errores))
  const conVersionFija = verificarCadenaEventos(eslabones((ev) => datosHuella(ev, { version: '1.0.0' })))
  check('  contraprueba: rehaciendo todas con 1.0.0 fallan justo las 3 nuevas (la versión cuenta en la huella)',
    !conVersionFija.valida && conVersionFija.errores.filter((e) => e.codigo === 'HUELLA_NO_COINCIDE').map((e) => e.indice).join() === '2,3,4',
    JSON.stringify(conVersionFija.errores.map((e) => [e.indice, e.codigo])))
  const delExport = verificarEventosExportados(filas)
  check('verificación del export (formato y encadenado): sin anomalías', delExport.length === 0, JSON.stringify(delExport))
  const anomalias = await db.query('select codigo from public.sif_detectar_anomalias($1)', [A])
  check('sif_detectar_anomalias tras los eventos: sin anomalías', anomalias.rows.length === 0, JSON.stringify(anomalias.rows))
}

await db.close()

// ---------- Resumen ----------
console.log(`\nTOTAL: ${pass} PASS · ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
