// Tests: versión del SIF en la huella de los eventos (migración 20261204110000). VERSION_SIF es la fuente
// única: la lleva el bloque SistemaInformatico de los registros y la pasan a sif_registrar_evento (p_version)
// todas las llamadas del servidor; la BD rechaza una versión vacía o mal formada (SIF_VERSION).
// La prueba sobre Postgres real (PGlite) está en supabase/tests/v34-rectificada-version-eventos.test.mjs.
// Ejecutar con: npm test.

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { VERSION_SIF, sistemaInformaticoKuentas } from '../registro-alta.ts'
import { PRODUCTOR_SIF } from '../productor-sif.ts'
import { registrarEventosDeteccion } from '../integridad.ts'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const MIGRACION = join(RAIZ, 'supabase/migrations/20261204110000_sif_rectificada_y_version_eventos.sql')
// La misma expresión que aplica sif_registrar_evento a p_version.
const FORMATO_VERSION_SQL = "v_version !~ '^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$'"
const FORMATO_VERSION = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/

test('VERSION_SIF: es la del bloque SistemaInformatico y tiene el formato que admite la BD', () => {
  assert.equal(sistemaInformaticoKuentas('KU-x').version, VERSION_SIF)
  assert.match(VERSION_SIF, FORMATO_VERSION)
  assert.ok(readFileSync(MIGRACION, 'utf8').includes(FORMATO_VERSION_SQL), 'la BD ya no usa la expresión de este test')
})

test('migración: la versión entra en la huella y en datos.versionSif; ya no va fija a 1.0.0', () => {
  const sql = readFileSync(MIGRACION, 'utf8')
  const ini = sql.indexOf('create or replace function public.sif_registrar_evento(')
  const fn = sql.slice(ini, sql.indexOf('\n$$;', ini))
  assert.ok(fn.includes("p_version text default '1.2.0'"), 'por defecto, la versión del código de main')
  assert.ok(fn.includes("|| '&Version=' || v_version"))
  assert.ok(fn.includes("'versionSif', v_version"))
  assert.ok(!fn.includes('Version=1.0.0'))
  assert.ok(sql.includes('drop function if exists public.sif_registrar_evento(uuid, text, text, jsonb);'),
    'sin borrar la firma de cuatro parámetros habría dos funciones y PostgREST no sabría cuál llamar')
})

test('registrarEventosDeteccion pasa la versión y el NIF del productor en cada evento', async () => {
  const llamadas = []
  const supabase = {
    rpc: async (fn, params) => {
      llamadas.push({ fn, params })
      return { data: [], error: null }
    },
  }
  const anomalias = [
    { codigo: 'HUECO_CORRELATIVO', correlativo: 4, registroId: null, detalle: 'Faltan los correlativos 2 a 3' },
    { codigo: 'HUELLA_NO_COINCIDE', correlativo: 7, registroId: 'r-7', detalle: 'Huella recalculada distinta' },
  ]
  const n = await registrarEventosDeteccion(supabase, 'u-1', 10, anomalias)
  assert.equal(n, 3)
  assert.equal(llamadas.length, 3)
  for (const { fn, params } of llamadas) {
    assert.equal(fn, 'sif_registrar_evento')
    assert.equal(params.p_version, VERSION_SIF)
    assert.equal(params.p_productor_nif, PRODUCTOR_SIF.nif)
    assert.equal(params.p_user_id, 'u-1')
  }
})

function ficheros(dir) {
  const out = []
  for (const nombre of readdirSync(dir)) {
    if (nombre === 'node_modules' || nombre === 'tests' || nombre.startsWith('.')) continue
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) out.push(...ficheros(ruta))
    else if (/\.(ts|tsx|mjs|js)$/.test(nombre)) out.push(ruta)
  }
  return out
}

test('todas las llamadas del servidor a sif_registrar_evento pasan p_version: VERSION_SIF', () => {
  const sinVersion = []
  let llamadas = 0
  for (const ruta of ['app', 'lib', 'scripts'].flatMap((d) => ficheros(join(RAIZ, d)))) {
    const codigo = readFileSync(ruta, 'utf8')
    const re = /\.rpc\(\s*["']sif_registrar_evento["']/g
    for (let m = re.exec(codigo); m; m = re.exec(codigo)) {
      llamadas++
      const bloque = codigo.slice(m.index, codigo.indexOf('})', m.index))
      if (!bloque.includes('p_version: VERSION_SIF')) sinVersion.push(relative(RAIZ, ruta))
    }
  }
  // integridad.ts (1), api/verifactu/export (2) y scripts/verifactu-exportar.mjs (2)
  assert.ok(llamadas >= 5, `solo se encontraron ${llamadas} llamadas`)
  assert.deepEqual(sinVersion, [])
})
