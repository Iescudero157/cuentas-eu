// V35 — Subsanación coherente con la factura (migración 20261204120000) sobre PGlite (Postgres real embebido) con
// todas las migraciones del SIF, el canje F3 y los arreglos de la 1.3.0 incluidos. Verifica en la transacción real:
//   1. Sin el canje, el SQL se para sin cambiar nada. Con él, es idempotente, deja una sola sif_subsanar_registro
//      con la misma firma y los mismos permisos, no bloquea facturas (solo sif_cadena, como antes) y su consulta
//      final da cuatro «true».
//   2. Las subsanaciones de la app (prepararEntradaSubsanacion) siguen saliendo: F1 con el destinatario corregido,
//      F1 de antes del 20-nov a la que se añade la causa de exención, rectificativa (aceptada con errores, y una R5
//      rechazada), canje F3 y la simplificada canjeada; y el reenvío de una anulación rechazada. Huella SQL ≡ TS y
//      el XML cita la factura que toca.
//   3. Llamando a la RPC directamente, se rechaza sin tocar la cadena, la cola ni el registro subsanado: otro tipo
//      de factura (SIF_TIPO_FACTURA); una rectificativa que cita otra factura (número, fecha o NIF), ninguna o más
//      de una (SIF_RECTIFICADA); un canje que cita otra simplificada, ninguna o más de una (SIF_CANJE). Y, con
//      registros que solo pudo dejar una llamada directa antes de estos arreglos (se fabrican aquí con las
//      funciones de entonces): una R sin factura rectificada (SIF_RECTIFICATIVA), una F3 sin simplificada
//      (SIF_CANJE) y un registro cuyo tipo ya cambió otra subsanación (SIF_RECTIFICATIVA, SIF_CANJE).
//   4. Se aceptan las variantes que el XML trata igual: NIF citado ausente, en minúsculas o con espacios, y fecha
//      dd-mm-aaaa.
//
// Ejecutar:  node supabase/tests/v35-subsanacion-coherente.test.mjs
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { sistemaInformaticoKuentas } from '../../lib/verifactu/registro-alta.ts'
import { PRODUCTOR_PRUEBAS } from '../../lib/verifactu/tests/helpers/productor-pruebas.mjs'
import {
  prepararEntradaAlta,
  reconstruirRegistroAlta,
  reconstruirRegistroAnulacion,
  validarEmision,
} from '../../lib/verifactu/emision.ts'
import { prepararEntradaSubsanacion } from '../../lib/verifactu/subsanacion.ts'
import { facturaAppARegistroAnulacion } from '../../lib/verifactu/factura-app.ts'
import { construirBorradorCanje } from '../../lib/verifactu/canje.ts'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const CANJE = `${REPO}/migrations/20261204100000_canje_simplificada_f3.sql`
const M19 = `${REPO}/migrations/20261204110000_sif_rectificada_y_version_eventos.sql`
const MIGRACION = `${REPO}/migrations/20261204120000_sif_subsanacion_coherente.sql`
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
  `select oid, pg_get_function_identity_arguments(oid) as args, prosrc from pg_proc
    where proname = $1 and pronamespace = 'public'::regnamespace`, [proname])).rows

// ---------- 1. Sin el canje, el SQL se para y no cambia nada ----------
{
  const db0 = await nuevaBd()
  await migrar(db0, BASE, '[sin canje] ')
  await expectErr('[sin canje] el SQL se para: «Falta el canje»', () => db0.exec(SQL_MIGRACION), 'Falta el canje')
  await db0.exec('rollback')  // lo que hace el editor de Supabase al fallar el script: no queda nada a medias
  const f = await fuente(db0, 'sif_subsanar_registro')
  check('[sin canje] sif_subsanar_registro sigue como estaba',
    f.length === 1 && !f[0].prosrc.includes('no cambia el tipo de factura'), JSON.stringify(f.map((x) => x.args)))
  await db0.close()
}

// ---------- 2. Utilidades (mismo camino que lib/verifactu/emision.ts y subsanacion.ts) ----------
const db = await nuevaBd()
await migrar(db, BASE)
let hayCanje = false  // antes del canje, invoices no tiene sustituye_invoice_id

const A = '11111111-1111-1111-1111-111111111111'
const NIF_A = 'B98407901'
const OTRO_NIF = 'B00000000'
const ITEMS = [{ description: 'Servicio de prueba', quantity: 1, unitPrice: 40, total: 40 }]
const id = (n) => `66666666-6666-6666-6666-${String(n).padStart(12, '0')}`
const HOY = '2026-12-03'
const DATOS_CLIENTE = { nombre: 'Cliente Ejemplo SL', nif: '12345678Z', domicilio: 'Calle Mayor 1, 28001 Madrid', email: 'admin@ejemplo.es' }
const SI = sistemaInformaticoKuentas('KU-TESTA', PRODUCTOR_PRUEBAS)
const CONFIG = { user_id: A, nif_obligado: NIF_A, nombre_razon: 'Empresa A SL', numero_instalacion: 'KU-TESTA', modalidad: 'verifactu', entorno_aeat: 'pruebas', activo: true }

await expectOk(db, 'alta del obligado A (sif_config activo)', `
  insert into auth.users (id, email) values ('${A}', 'a@test.es');
  insert into sif_config (user_id, nif_obligado, nombre_razon, numero_instalacion, activo)
  values ('${A}', '${NIF_A}', 'Empresa A SL', 'KU-TESTA', true);
`)

const COLUMNAS = `id, user_id, number, date::text as date, fecha_operacion::text as fecha_operacion, due_date::text as due_date,
  client_id, client_name, client_nif, client_address, client_email, items, subtotal::float8 as subtotal, iva::float8 as iva,
  iva_rate::float8 as iva_rate, irpf::float8 as irpf, irpf_rate::float8 as irpf_rate, total::float8 as total, status,
  payment_method, payment_date::text as payment_date, verifactu_estado, numero_fiscal, tipo_factura, serie,
  rectifica_invoice_id, tipo_rectificativa, operacion_exenta, exencion_detalle`

const fila = async (invoiceId) => (await db.query(
  `select ${COLUMNAS}${hayCanje ? ', sustituye_invoice_id' : ''} from invoices where id = $1`, [invoiceId])).rows[0]
const registro = async (registroId) => (await db.query('select * from sif_registros where id = $1', [registroId])).rows[0]
/** Último registro de alta de la factura: el único que se puede subsanar. */
const altaVigente = async (invoiceId) => (await db.query(
  `select id, num_serie_factura, fecha_expedicion::text as fecha_expedicion, tipo_factura, estado_remision
     from sif_registros where invoice_id = $1 and tipo_registro = 'alta' order by correlativo desc limit 1`, [invoiceId])).rows[0]
/** Respuesta simulada de la AEAT (el guard solo deja cambiar el bloque de remisión). */
const marcar = (registroId, estado) => db.query('update sif_registros set estado_remision = $2 where id = $1', [registroId, estado])

const COLS_INSERT = ['number', 'client_name', 'client_nif', 'client_address', 'client_email', 'items', 'subtotal', 'iva',
  'iva_rate', 'irpf', 'irpf_rate', 'total', 'date', 'due_date', 'fecha_operacion', 'status', 'payment_method', 'payment_date',
  'tipo_factura', 'rectifica_invoice_id', 'tipo_rectificativa', 'operacion_exenta', 'sustituye_invoice_id']

/** Inserta un borrador con las columnas dadas (las de `invoices`). */
async function insertar(n, f) {
  const c = {
    number: `PROV-${n}`, client_name: 'Otro Cliente SA', client_nif: '00000000T', client_address: null, client_email: null,
    items: ITEMS, subtotal: 40, iva: 8.4, iva_rate: 21, irpf: 0, irpf_rate: 0, total: 48.4, date: '2026-12-02',
    due_date: null, fecha_operacion: null, status: 'pendiente', payment_method: null, payment_date: null,
    tipo_factura: null, rectifica_invoice_id: null, tipo_rectificativa: null, operacion_exenta: null,
    sustituye_invoice_id: null, ...f,
  }
  const cols = COLS_INSERT.filter((k) => hayCanje || k !== 'sustituye_invoice_id')
  await db.query(
    `insert into invoices (id, user_id, ${cols.join(', ')})
     values ($1, $2, ${cols.map((k, i) => `$${i + 3}${k === 'items' ? '::jsonb' : ''}`).join(', ')})`,
    [id(n), A, ...cols.map((k) => (k === 'items' ? JSON.stringify(c[k]) : c[k]))]
  )
  return id(n)
}

const simplificada = (n, f = {}) => insertar(n, { client_name: 'Cliente de mostrador', client_nif: null, status: 'cobrada',
  payment_method: 'tarjeta', payment_date: '2026-12-02', due_date: '2026-12-02', ...f })

/** Rectificativa por diferencias (-10 € de base) de `rectificadaId`. */
const rectificativa = (n, rectificadaId, f = {}) => insertar(n, {
  subtotal: -10, iva: -2.1, total: -12.1, date: HOY, rectifica_invoice_id: rectificadaId, tipo_rectificativa: 'I',
  items: [{ description: 'Rectificación', quantity: 1, unitPrice: -10, total: -10 }], ...f,
})

/** Canje de la simplificada `sId`: borrador F3 de la app (construirBorradorCanje). */
async function borradorCanje(n, sId) {
  const borrador = construirBorradorCanje({ ...(await fila(sId)), verifactu_estado: 'emitida' }, DATOS_CLIENTE, HOY)
  const resto = { ...borrador }
  delete resto.client_id
  return insertar(n, resto)
}

/**
 * Dry-run en TS + RPC sif_emitir_factura, como lib/verifactu/emision.ts. `retocar` cambia el registro después del
 * dry-run: así se fabrica la llamada directa a la RPC que la app no hace.
 */
async function emitir(invoiceId, { opciones = {}, rectificada, sustituida = null, retocar } = {}) {
  const inv = await fila(invoiceId)
  const rect = rectificada !== undefined
    ? rectificada
    : inv.rectifica_invoice_id ? await fila(inv.rectifica_invoice_id) : null
  const entrada = prepararEntradaAlta(inv, CONFIG, { hoy: '2026-12-31', ...opciones }, rect, sustituida)
  const dry = validarEmision(entrada, SI)
  const enviada = structuredClone(entrada)
  if (retocar) retocar(enviada)
  const r = await db.query(
    'select * from public.sif_emitir_factura($1, $2, $3, $4, $5, $6)',
    [A, invoiceId, JSON.stringify({ entrada: enviada, sistemaInformatico: SI }), Number(dry.cuotaTotal), Number(dry.importeTotal), null]
  )
  return r.rows[0]
}

/**
 * Subsanación como subsanarFactura (lib/verifactu/subsanacion.ts): entrada de prepararEntradaSubsanacion con la
 * rectificada y la sustituida de la factura, dry-run y RPC. `factura`, `tipoAlPreparar` y `rectificada` cambian lo
 * que se le da a prepararEntradaSubsanacion, y `retocar`, el registro después del dry-run (la llamada directa).
 */
async function subsanar(invoiceId, { opciones = {}, factura = {}, rectificada, sustituida, tipoAlPreparar, retocar } = {}) {
  const inv = { ...(await fila(invoiceId)), ...factura }
  const previo = await altaVigente(invoiceId)
  const rect = rectificada !== undefined
    ? rectificada
    : inv.rectifica_invoice_id ? await fila(inv.rectifica_invoice_id) : null
  const sust = sustituida !== undefined
    ? sustituida
    : inv.sustituye_invoice_id ? await fila(inv.sustituye_invoice_id) : null
  const entrada = prepararEntradaSubsanacion(inv, CONFIG, { ...previo, tipo_factura: tipoAlPreparar ?? previo.tipo_factura },
    opciones, rect, sust)
  const dry = validarEmision(entrada, SI)
  const enviada = structuredClone(entrada)
  if (retocar) retocar(enviada)
  const r = await db.query(
    'select * from public.sif_subsanar_registro($1, $2, $3, $4, $5)',
    [A, previo.id, JSON.stringify({ entrada: enviada, sistemaInformatico: SI }), Number(dry.cuotaTotal), Number(dry.importeTotal)]
  )
  return r.rows[0]
}

/** Cadena, cola, registros y estado del registro subsanado: un rechazo no debe mover nada de esto. */
async function estado(invoiceId) {
  const c = await db.query('select correlativo_ultimo::int as n, ultima_huella from sif_cadena where user_id = $1', [A])
  const o = await db.query('select count(*)::int as n from sif_outbox where user_id = $1', [A])
  const r = await db.query('select count(*)::int as n from sif_registros where user_id = $1', [A])
  const p = await altaVigente(invoiceId)
  return JSON.stringify({ cadena: c.rows[0] ?? null, outbox: o.rows[0].n, registros: r.rows[0].n, previo: [p.id, p.estado_remision] })
}

async function rechazada(name, invoiceId, needle, opciones = {}) {
  const antes = await estado(invoiceId)
  await expectErr(name, () => subsanar(invoiceId, opciones), needle)
  const despues = await estado(invoiceId)
  check('  sin registro nuevo: cadena, cola y registro subsanado intactos', antes === despues, `${antes} → ${despues}`)
}

const bloque = (xml, etiqueta) => (xml.match(new RegExp(`<sf:${etiqueta}>([\\s\\S]*?)</sf:${etiqueta}>`)) ?? [])[1] ?? ''
const dmy = (iso) => iso.split('-').reverse().join('-')
/** El bloque del XML cita esa factura y solo esa: NIF del obligado, número y fecha. */
const cita = (xml, etiqueta, factura) => {
  const b = bloque(xml, etiqueta)
  return b.includes(NIF_A) && b.includes(factura.numero_fiscal) && b.includes(dmy(factura.date)) &&
    b.split('NumSerieFactura>').length === 3
}

/** Subsanación que tiene que salir: enlaza el previo, conserva el tipo, huella SQL ≡ TS y el previo pasa a terminal. */
async function aceptada(name, invoiceId, opciones = {}, comprobar = () => true) {
  const previo = await altaVigente(invoiceId)
  try {
    const sub = await subsanar(invoiceId, opciones)
    const nuevo = await registro(sub.registro_id)
    const ts = reconstruirRegistroAlta(nuevo.registro)
    const prev = await registro(previo.id)
    const terminal = previo.estado_remision === 'rejected' ? 'resent' : 'subsanado'
    check(name,
      nuevo.subsana_registro_id === previo.id && nuevo.subsanacion === true && nuevo.tipo_factura === previo.tipo_factura &&
        ts.huella === nuevo.huella && prev.estado_remision === terminal && (await comprobar(nuevo, ts)),
      JSON.stringify({ tipo: nuevo.tipo_factura, previo: prev.estado_remision, huellas: [ts.huella === nuevo.huella] }))
    return nuevo
  } catch (e) { ko(name, e.message) }
}

// ---------- 3. Registros ANTERIORES, con las funciones de entonces (sin el canje ni los arreglos) ----------
// Solo una llamada directa a la RPC pudo dejarlos así; la app nunca. Sirven para probar las reglas que la emisión
// de hoy ya no deja reproducir.
const LEG_F = await insertar(1, { subtotal: 100, iva: 21, total: 121, date: '2026-11-10' })
const LEG_R = await rectificativa(2, null, { date: '2026-11-10' })                       // R1 sin factura rectificada
const LEG_F3 = await insertar(3, { subtotal: 100, iva: 21, total: 121, date: '2026-11-10' }) // F3 sin simplificada
const LEG_EX = await insertar(4, { iva: 0, iva_rate: 0, total: 40, date: '2026-11-10' })    // IVA 0 sin causa (antes del 20-nov)
const LEG_RF = await rectificativa(5, LEG_F, { date: '2026-11-10' })                     // R1 bien enlazada
try {
  await emitir(LEG_F)
  await emitir(LEG_R, { opciones: { tipoFactura: 'R1' }, rectificada: await fila(LEG_F) })
  await emitir(LEG_F3, { retocar: (e) => { e.tipoFactura = 'F3' } })
  // Antes del 20-nov se registraba como sujeta (S1) al 0 %, sin causa de exención.
  await emitir(LEG_EX, { opciones: { operacionExenta: 'E1' }, retocar: (e) => {
    e.desglose = [{ impuesto: '01', claveRegimen: '01', calificacionOperacion: 'S1', tipoImpositivo: 0,
      baseImponible: e.desglose[0].baseImponible, cuotaRepercutida: 0 }]
  } })
  await emitir(LEG_RF)
  // Subsanación de entonces (sin comprobar el tipo): la R1 bien enlazada pasa a decir F1, sin FacturasRectificadas.
  await marcar((await altaVigente(LEG_RF)).id, 'accepted_with_errors')
  await subsanar(LEG_RF, { retocar: (e) => {
    e.tipoFactura = 'F1'; delete e.facturasRectificadas; delete e.tipoRectificativa; delete e.importeRectificacion
  } })
  const tipos = await Promise.all([LEG_F, LEG_R, LEG_F3, LEG_EX, LEG_RF].map(async (f) => (await altaVigente(f)).tipo_factura))
  check('de partida (antes del canje): F1; R1 sin rectificada; F3 sin simplificada; IVA 0 sin causa; R1 que una subsanación volvió F1',
    tipos.join() === 'F1,R1,F3,F1,F1' && (await fila(LEG_R)).rectifica_invoice_id === null &&
      (await fila(LEG_RF)).rectifica_invoice_id === LEG_F, tipos.join())
} catch (e) { ko('registros anteriores al canje', e.message) }

await migrar(db, [['m18 canje_simplificada_f3', CANJE]])
hayCanje = true

// Con el canje pero sin los arreglos: un canje bien hecho cuyo registro otra subsanación de entonces volvió F1.
const S_LEG = await simplificada(6, { date: '2026-11-20', payment_date: '2026-11-20', due_date: '2026-11-20' })
let F3_LEG
try {
  await emitir(S_LEG)
  F3_LEG = await borradorCanje(7, S_LEG)
  await emitir(F3_LEG, { sustituida: await fila(S_LEG) })
  await marcar((await altaVigente(F3_LEG)).id, 'accepted_with_errors')
  await subsanar(F3_LEG, { retocar: (e) => { e.tipoFactura = 'F1'; delete e.facturasSustituidas } })
  check('de partida (con el canje): canje F3 cuyo registro otra subsanación volvió F1',
    (await altaVigente(F3_LEG)).tipo_factura === 'F1' && (await fila(F3_LEG)).sustituye_invoice_id === S_LEG &&
      (await fila(S_LEG)).verifactu_estado === 'sustituida')
} catch (e) { ko('canje anterior a los arreglos', e.message) }

for (const f of [LEG_R, LEG_F3, LEG_EX, LEG_RF, F3_LEG]) await marcar((await altaVigente(f)).id, 'accepted_with_errors')

// ---------- 4. Los arreglos de la 1.3.0 y este SQL ----------
await migrar(db, [['m19 rectificada_y_version_eventos', M19]])
await expectOk(db, 'aplica m20 subsanacion_coherente', SQL_MIGRACION)
await expectOk(db, 're-aplica m20 (idempotente)', SQL_MIGRACION)
{
  // La consulta del final del SQL (detrás del COMMIT, la que se ve en el editor de Supabase): cuatro «true».
  const r = await db.query(SQL_MIGRACION.slice(SQL_MIGRACION.lastIndexOf('COMMIT;') + 'COMMIT;'.length))
  const f = r.rows[0] ?? {}
  check('comprobación del final del SQL: una fila con cuatro «true»',
    r.rows.length === 1 && ['una_funcion', 'misma_firma', 'subsanacion_coherente', 'permisos'].every((k) => f[k] === true),
    JSON.stringify(r.rows))
}
{
  const f = await fuente(db, 'sif_subsanar_registro')
  check('una sola sif_subsanar_registro, con la firma de siempre (la app la llama igual)',
    f.length === 1 && f[0].args === 'p_user_id uuid, p_registro_prev_id uuid, p_registro jsonb, p_cuota_total numeric, p_importe_total numeric',
    JSON.stringify(f.map((x) => x.args)))
  const permisos = (await db.query(`select has_function_privilege('authenticated', $1::oid, 'execute') as auth,
    has_function_privilege('service_role', $1::oid, 'execute') as srv, has_function_privilege('anon', $1::oid, 'execute') as anon`,
  [f[0]?.oid])).rows[0]
  check('permisos de siempre: authenticated y service_role, no anon', permisos.auth && permisos.srv && !permisos.anon,
    JSON.stringify(permisos))
  // Solo se bloquea sif_cadena, al principio (orden de siempre): las facturas se leen sin FOR UPDATE.
  const src = (f[0]?.prosrc ?? '').toLowerCase()
  const bloqueos = src.split('for update').length - 1
  const posCadena = src.indexOf('from public.sif_cadena c where c.user_id = p_user_id for update')
  const posFactura = src.indexOf('from public.invoices i')
  check('orden de bloqueos: un solo FOR UPDATE (sif_cadena) y las facturas se leen después, sin bloquear',
    bloqueos === 1 && posCadena > 0 && posFactura > posCadena, `bloqueos=${bloqueos} posCadena=${posCadena} posFactura=${posFactura}`)
}

// ---------- 5. Facturas de hoy ----------
const F1 = await insertar(10)
const FR = await insertar(11, { subtotal: 100, iva: 21, total: 121 })
const R = await rectificativa(12, FR)
const S5 = await simplificada(13)
const R5 = await rectificativa(14, S5, { client_name: 'Cliente de mostrador', client_nif: null })
const S = await simplificada(15)
let F3
const FA = await insertar(17)
try {
  for (const f of [F1, FR, R, S5, R5, S]) await emitir(f)
  F3 = await borradorCanje(16, S)
  await emitir(F3, { sustituida: await fila(S) })
  await emitir(FA)
  const tipos = await Promise.all([F1, R, R5, F3, S].map(async (f) => (await altaVigente(f)).tipo_factura))
  check('de partida: F1, rectificativa R1, R5 de una simplificada, canje F3 y su simplificada F2',
    tipos.join() === 'F1,R1,R5,F3,F2' && (await fila(S)).verifactu_estado === 'sustituida', tipos.join())
} catch (e) { ko('emisión de partida', e.message) }
for (const f of [F1, R, F3, S]) await marcar((await altaVigente(f)).id, 'accepted_with_errors')
await marcar((await altaVigente(R5)).id, 'rejected')

// ---------- 6. El tipo de factura no cambia ----------
await rechazada('F1 subsanada como F2 → SIF_TIPO_FACTURA', F1, 'no cambia el tipo de factura',
  { retocar: (e) => { e.tipoFactura = 'F2'; delete e.destinatarios } })
await rechazada('R1 subsanada como R2 → SIF_TIPO_FACTURA', R, 'no cambia el tipo de factura',
  { retocar: (e) => { e.tipoFactura = 'R2' } })

// ---------- 7. Rectificativa: FacturasRectificadas cita la rectificada, y solo esa ----------
{
  const fr = await fila(FR)
  const otra = await fila(F1)
  await rechazada('cita OTRA factura (número) → SIF_RECTIFICADA', R, 'FacturasRectificadas no coincide',
    { retocar: (e) => { e.facturasRectificadas[0].numSerieFactura = otra.numero_fiscal } })
  await rechazada('cita la rectificada con OTRA fecha → SIF_RECTIFICADA', R, 'FacturasRectificadas no coincide',
    { retocar: (e) => { e.facturasRectificadas[0].fechaExpedicion = '2026-12-01' } })
  await rechazada('cita la rectificada con OTRO NIF de emisor → SIF_RECTIFICADA', R, 'FacturasRectificadas no coincide',
    { retocar: (e) => { e.facturasRectificadas[0].idEmisorFactura = OTRO_NIF } })
  await rechazada('sin FacturasRectificadas → SIF_RECTIFICADA', R, 'una única factura rectificada',
    { retocar: (e) => { delete e.facturasRectificadas } })
  await rechazada('FacturasRectificadas vacío → SIF_RECTIFICADA', R, 'una única factura rectificada',
    { retocar: (e) => { e.facturasRectificadas = [] } })
  await rechazada('DOS facturas en FacturasRectificadas → SIF_RECTIFICADA', R, 'una única factura rectificada',
    { retocar: (e) => { e.facturasRectificadas.push({ ...e.facturasRectificadas[0], numSerieFactura: otra.numero_fiscal }) } })
  await rechazada('FacturasRectificadas que no es una lista → SIF_RECTIFICADA', R, 'una única factura rectificada',
    { retocar: (e) => { e.facturasRectificadas = e.facturasRectificadas[0] } })

  await aceptada('subsanación de la app de una rectificativa: sale y el XML cita la rectificada', R, {},
    (nuevo, ts) => cita(ts.xml, 'FacturasRectificadas', fr) && nuevo.registro.entrada.subsanacion === 'S')
  await marcar((await altaVigente(R)).id, 'accepted_with_errors')
  await aceptada('variante que el XML trata igual: sin NIF del emisor y fecha dd-mm-aaaa → sale', R, {
    retocar: (e) => { delete e.facturasRectificadas[0].idEmisorFactura; e.facturasRectificadas[0].fechaExpedicion = dmy(fr.date) },
  }, (nuevo, ts) => cita(ts.xml, 'FacturasRectificadas', fr))
  await marcar((await altaVigente(R)).id, 'accepted_with_errors')
  await aceptada('variante que el XML trata igual: NIF en minúsculas y con espacios → sale', R, {
    retocar: (e) => { e.facturasRectificadas[0].idEmisorFactura = ` ${NIF_A.toLowerCase()} ` },
  }, (nuevo, ts) => cita(ts.xml, 'FacturasRectificadas', fr))
}

// ---------- 8. R5 rechazada: reenvío con RechazoPrevio=S ----------
await aceptada('reenvío de la app de una R5 rechazada: RechazoPrevio=S y el XML cita la simplificada', R5, {},
  async (nuevo, ts) => nuevo.rechazo_previo === 'S' && ts.xml.includes('<sf:RechazoPrevio>S</sf:RechazoPrevio>') &&
    cita(ts.xml, 'FacturasRectificadas', await fila(S5)))

// ---------- 9. Canje: FacturasSustituidas cita la simplificada, y solo esa ----------
{
  const s = await fila(S)
  await rechazada('canje que cita OTRA simplificada (número) → SIF_CANJE', F3, 'FacturasSustituidas no coincide',
    { retocar: (e) => { e.facturasSustituidas[0].numSerieFactura = (s.numero_fiscal).replace(/\d$/, (d) => String((Number(d) + 1) % 10)) } })
  await rechazada('canje que cita la simplificada con OTRA fecha → SIF_CANJE', F3, 'FacturasSustituidas no coincide',
    { retocar: (e) => { e.facturasSustituidas[0].fechaExpedicion = '2026-12-01' } })
  await rechazada('canje que cita la simplificada con OTRO NIF de emisor → SIF_CANJE', F3, 'FacturasSustituidas no coincide',
    { retocar: (e) => { e.facturasSustituidas[0].idEmisorFactura = OTRO_NIF } })
  await rechazada('canje sin FacturasSustituidas → SIF_CANJE', F3, 'una única factura sustituida',
    { retocar: (e) => { delete e.facturasSustituidas } })
  await rechazada('canje con DOS facturas en FacturasSustituidas → SIF_CANJE', F3, 'una única factura sustituida',
    { retocar: (e) => { e.facturasSustituidas.push({ ...e.facturasSustituidas[0] }) } })

  await aceptada('subsanación de la app de un canje F3: sale y el XML cita la simplificada', F3, {},
    (nuevo, ts) => cita(ts.xml, 'FacturasSustituidas', s))
  await marcar((await altaVigente(F3)).id, 'accepted_with_errors')
  await aceptada('canje, variante que el XML trata igual: NIF en minúsculas y fecha dd-mm-aaaa → sale', F3, {
    retocar: (e) => {
      e.facturasSustituidas[0].idEmisorFactura = NIF_A.toLowerCase()
      e.facturasSustituidas[0].fechaExpedicion = dmy(s.date)
    },
  }, (nuevo, ts) => cita(ts.xml, 'FacturasSustituidas', s))
  await aceptada('la simplificada canjeada (F2, «sustituida») se sigue subsanando', S, {},
    async (nuevo, ts) => !bloque(ts.xml, 'FacturasSustituidas') && (await fila(S)).verifactu_estado === 'sustituida')
}

// ---------- 10. Lo que la app sí puede cambiar en una subsanación ----------
await aceptada('F1 con el destinatario corregido (OpcionesSubsanacion.destinatario) → sale', F1,
  { opciones: { destinatario: { nombreRazon: 'Cliente Corregido SL', nif: '12345678Z' } } },
  (nuevo) => nuevo.registro.entrada.destinatarios?.[0]?.nif === '12345678Z')
await aceptada('F1 de antes del 20-nov a la que se añade la causa de exención → sale (la exención no se compara)', LEG_EX,
  { opciones: { operacionExenta: 'E1' } },
  async (nuevo) => nuevo.registro.entrada.desglose?.[0]?.operacionExenta === 'E1' && (await fila(LEG_EX)).operacion_exenta === null)

// ---------- 11. Registros que solo pudo dejar una llamada directa antes de los arreglos ----------
await rechazada('R1 sin factura rectificada en Kuentas → SIF_RECTIFICATIVA', LEG_R, 'falta rectifica_invoice_id',
  { rectificada: await fila(LEG_F) })
// (la app ni siquiera la prepara: prepararEntradaAlta corta una F3 sin simplificada con f3_solo_canje)
await rechazada('F3 sin simplificada → SIF_CANJE', LEG_F3, 'falta sustituye_invoice_id',
  { factura: { tipo_factura: 'F1' }, tipoAlPreparar: 'F1', retocar: (e) => { e.tipoFactura = 'F3' } })
await rechazada('registro F1 de una rectificativa (otra subsanación le cambió el tipo) → SIF_RECTIFICATIVA', LEG_RF,
  'referencia rectifica_invoice_id pero TipoFactura=F1', { tipoAlPreparar: 'R1', retocar: (e) => {
    e.tipoFactura = 'F1'; delete e.facturasRectificadas; delete e.tipoRectificativa; delete e.importeRectificacion
  } })
await rechazada('registro F1 de un canje (otra subsanación le cambió el tipo) → SIF_CANJE', F3_LEG,
  'sustituye a una simplificada pero TipoFactura=F1', { tipoAlPreparar: 'F3', retocar: (e) => {
    e.tipoFactura = 'F1'; delete e.facturasSustituidas
  } })

// ---------- 12. El reenvío de una anulación rechazada no cambia ----------
{
  const inv = await fila(FA)
  const entrada = facturaAppARegistroAnulacion({ invoice_number: inv.numero_fiscal, date: inv.date }, { nif: NIF_A, nombreRazon: 'Empresa A SL' })
  try {
    const anul = (await db.query('select * from public.sif_anular_factura($1, $2, $3)',
      [A, FA, JSON.stringify({ entrada, sistemaInformatico: SI })])).rows[0]
    await marcar(anul.registro_id, 'rejected')
    const reenvio = (await db.query('select * from public.sif_subsanar_registro($1, $2, $3, null, null)',
      [A, anul.registro_id, JSON.stringify({ entrada: { ...entrada, rechazoPrevio: 'S' }, sistemaInformatico: SI })])).rows[0]
    const nuevo = await registro(reenvio.registro_id)
    const ts = reconstruirRegistroAnulacion(nuevo.registro)
    check('reenvío de una anulación rechazada: sale como antes (RechazoPrevio=S, huella SQL ≡ TS)',
      nuevo.tipo_registro === 'anulacion' && nuevo.rechazo_previo === 'S' && nuevo.subsana_registro_id === anul.registro_id &&
        (await registro(anul.registro_id)).estado_remision === 'resent' && ts.huella === nuevo.huella, JSON.stringify(reenvio))
  } catch (e) { ko('reenvío de una anulación rechazada', e.message) }
}

// ---------- 13. La cadena sigue entera ----------
{
  const anomalias = await db.query('select codigo from public.sif_detectar_anomalias($1)', [A])
  const n = (await db.query('select count(*)::int as n from sif_registros where user_id = $1', [A])).rows[0].n
  check(`sif_detectar_anomalias tras ${n} registros (altas, subsanaciones y anulación): sin anomalías`,
    anomalias.rows.length === 0, JSON.stringify(anomalias.rows))
}

await db.close()

// ---------- Resumen ----------
console.log(`\nTOTAL: ${pass} PASS · ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
