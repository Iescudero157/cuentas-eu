// Pruebas de la rectificativa pedida desde el PC (lib/tpv/rectificativa-tpv.ts), 30-dic-2026.
import test from 'node:test'
import assert from 'node:assert/strict'
import { esMismaRectificativa, totalCuadra, validarPeticionRectificativa } from '../rectificativa-tpv.ts'
import { construirBorradorRectificativa, emitirRectificativa } from '../../verifactu/rectificacion.ts'

const MOTIVO = 'Factura duplicada: corresponde a la renta de octubre de 2026, ya facturada. Se deja sin efecto por completo.'
const base = { empresa: 'mercadonet', factura: 'F-2026-000016', modo: 'total', tipo: 'R4', motivo: MOTIVO, total_esperado_cent: -133128 }
const original = {
  id: 'a', user_id: 'u', number: 'F-2026-000016', numero_fiscal: 'F-2026-000016', date: '2026-11-26', verifactu_estado: 'emitida',
  tipo_factura: 'F1', client_id: null, client_name: 'Cliente de prueba', client_nif: '12345678Z', client_address: null, client_email: null,
  subtotal: 1100.23, iva: 231.05, iva_rate: 21, irpf: 0, irpf_rate: 0, total: 1331.28,
}
const motor = (p, previas) => construirBorradorRectificativa(original, {
  modo: p.modo, baseCorrecta: p.base_correcta_cent === undefined ? undefined : p.base_correcta_cent / 100, motivo: p.motivo, tipo: p.tipo, hoy: '2026-12-30',
}, previas)

test('validar: sin «emitir: true» solo comprueba', () => {
  assert.equal(validarPeticionRectificativa(base).peticion.solo_comprobar, true)
  assert.equal(validarPeticionRectificativa({ ...base, emitir: false }).peticion.solo_comprobar, true)
  assert.equal(validarPeticionRectificativa({ ...base, emitir: true }).peticion.solo_comprobar, false)
  assert.equal(validarPeticionRectificativa({ ...base, emitir: 'true' }).ok, false)
})

test('validar: rechaza datos malos o incompletos', () => {
  for (const malo of [
    { empresa: 'otra' }, { factura: '' }, { factura: "F' OR 1=1" }, { factura: 16 }, { modo: 'todo' }, { modo: undefined },
    { modo: 'importe' }, { modo: 'importe', base_correcta_cent: -1 }, { modo: 'importe', base_correcta_cent: 1100.23 },
    { base_correcta_cent: 100 }, { tipo: 'R9' }, { tipo: 4 }, { motivo: 'mal' }, { motivo: 'x'.repeat(301) },
    { total_esperado_cent: undefined }, { total_esperado_cent: 0 }, { total_esperado_cent: '-133128' }, { total_esperado_cent: -1331.28 },
  ]) assert.equal(validarPeticionRectificativa({ ...base, ...malo }).ok, false, JSON.stringify(malo))
  assert.equal(validarPeticionRectificativa(null).ok, false)
})

test('modo total: deja sin efecto la factura entera y el total cuadra al céntimo', () => {
  const { peticion } = validarPeticionRectificativa(base)
  const r = motor(peticion)
  assert.deepEqual([r.subtotal, r.iva, r.total, r.tipo_factura], [-1100.23, -231.05, -1331.28, 'R4'])
  assert.equal(totalCuadra(r.total, peticion.total_esperado_cent), true)
  assert.equal(totalCuadra(r.total, -133127), false)
  assert.equal(totalCuadra(r.total, 133128), false)
  assert.equal(totalCuadra(null, -133128), false)
})

test('modo importe: base correcta en céntimos', () => {
  const { peticion } = validarPeticionRectificativa({ ...base, modo: 'importe', base_correcta_cent: 106612, total_esperado_cent: -4127 })
  assert.equal(totalCuadra(motor(peticion).total, -4127), true)
})

test('repetida: solo si coinciden el total y el motivo; el motor no deja emitir otra', () => {
  const { peticion } = validarPeticionRectificativa(base)
  const r = motor(peticion)
  assert.throws(() => motor(peticion, { subtotal: r.subtotal, iva: r.iva, irpf: 0 }), (e) => e.codigo === 'sin_diferencias')
  assert.equal(esMismaRectificativa({ total: '-1331.28', items: r.items }, peticion), true)
  assert.equal(esMismaRectificativa({ total: -41.28, items: r.items }, peticion), false)
  assert.equal(esMismaRectificativa({ total: r.total, items: r.items }, { ...peticion, motivo: 'Otro motivo distinto' }), false)
  assert.equal(esMismaRectificativa({ total: r.total, items: null }, peticion), false)
})

// Base de datos simulada, lo justo para emitirRectificativa: `hermanas` son las filas que ve tras insertar la suya.
function baseSimulada({ hermanas }) {
  const hecho = { insertadas: 0, borradas: 0, rpc: 0 }
  const consulta = (tabla) => {
    const q = { op: 'select', columnas: '' }
    const resolver = () => {
      if (q.op === 'insert') { hecho.insertadas++; return { data: { id: 'nueva' }, error: null } }
      if (q.op === 'delete') { hecho.borradas++; return { data: null, error: null } }
      if (tabla === 'sif_config') return { data: { user_id: 'u', activo: true, nif_obligado: 'B98407901', nombre_obligado: 'X' }, error: null }
      if (q.columnas === 'id, subtotal, iva, irpf') return { data: [], error: null }
      if (q.columnas === 'id') return hermanas
      return { data: original, error: null }
    }
    const p = new Proxy({}, { get: (_, k) => {
      if (k === 'then') return (ok, mal) => Promise.resolve(resolver()).then(ok, mal)
      return (...a) => {
        if (k === 'insert' || k === 'delete') q.op = k
        if (k === 'select' && q.op === 'select') q.columnas = a[0]
        return p
      }
    } })
    return p
  }
  return { hecho, from: consulta, rpc: async () => { hecho.rpc++; return { data: null, error: { message: 'rpc de prueba' } } } }
}
const pedir = (bd, totalEsperadoCent) =>
  emitirRectificativa(bd, 'u', 'a', { modo: 'total', motivo: MOTIVO, tipo: 'R4', hoy: '2026-12-30', totalEsperadoCent })

test('emitir: con otro total no llega ni a crear el borrador', async () => {
  const bd = baseSimulada({ hermanas: { data: [{ id: 'nueva' }], error: null } })
  await assert.rejects(pedir(bd, -133100), (e) => e.codigo === 'total_distinto')
  assert.deepEqual(bd.hecho, { insertadas: 0, borradas: 0, rpc: 0 })
})

test('emitir: si hay otra rectificativa a la vez, o no se puede comprobar, retira la suya y no emite', async () => {
  for (const hermanas of [{ data: [{ id: 'nueva' }, { id: 'otra' }], error: null }, { data: null, error: { message: 'x' } }]) {
    const bd = baseSimulada({ hermanas })
    await assert.rejects(pedir(bd, -133128), (e) => e.codigo === 'rectificativa_en_curso')
    assert.deepEqual(bd.hecho, { insertadas: 1, borradas: 1, rpc: 0 })
  }
})

test('emitir: sin otra a la vez, pasa del control y sigue hacia la emisión', async () => {
  const bd = baseSimulada({ hermanas: { data: [{ id: 'nueva' }], error: null } })
  await assert.rejects(pedir(bd, -133128), (e) => e.codigo !== 'rectificativa_en_curso' && e.codigo !== 'total_distinto')
})
