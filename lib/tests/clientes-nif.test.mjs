// NIF de los clientes de la agenda al crear y al editar, y qué campos guarda el PUT (1-ene-2027).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NIF_CLIENTE_NO_VALIDO, actualizarCliente, crearCliente, nifAntiguoSinCorregir } from '../clientes.ts'

const YO = 'usuario-1'
const OTRO = 'usuario-2'

/** Tabla `clients` en memoria con lo que usan las rutas: filtros eq, select, insert y update. */
function supabaseFalso(filas = []) {
  const escrituras = []
  return {
    filas,
    escrituras,
    from(tabla) {
      assert.equal(tabla, 'clients')
      const filtros = []
      let op = 'leer'
      let valores
      const ejecutar = () => {
        if (op === 'insert') {
          const fila = { id: `c${filas.length + 1}`, ...valores }
          filas.push(fila)
          return { data: { ...fila }, error: null }
        }
        const fila = filas.find((f) => filtros.every(([k, v]) => f[k] === v))
        if (fila && op === 'update') Object.assign(fila, valores)
        return { data: fila ? { ...fila } : null, error: null }
      }
      const q = {
        select: () => q,
        eq: (k, v) => (filtros.push([k, v]), q),
        insert: (v) => ((op = 'insert'), (valores = v), escrituras.push(v), q),
        update: (v) => ((op = 'update'), (valores = v), escrituras.push(v), q),
        single: async () => ejecutar(),
        maybeSingle: async () => ejecutar(),
      }
      return q
    },
  }
}

const ficha = (nif) => ({ id: 'c1', user_id: YO, name: 'Cliente', nif, email: '', address: '', phone: '600', notes: '' })

for (const [caso, nif, estado, guardado] of [
  ['bueno', 'A58818501', 201, 'A58818501'],
  ['con guiones, puntos y minúsculas', ' a-588.185 01', 201, 'A58818501'],
  ['malo', 'B1234567', 422],
  ['vacío', '', 201, ''],
  ['solo espacios', '   ', 201, ''],
  ['extranjero', 'FR12345678901', 422],
]) {
  test(`NIF ${caso}: al crear y al editar`, async () => {
    const alta = supabaseFalso()
    const a = await crearCliente(alta, YO, { name: 'Cliente', nif })
    assert.equal(a.estado, estado)

    const edicion = supabaseFalso([ficha('12345678Z')])
    const e = await actualizarCliente(edicion, YO, 'c1', { name: 'Cliente', nif })
    assert.equal(e.estado, estado === 201 ? 200 : 422)

    if (estado === 201) {
      assert.equal(alta.filas[0].nif, guardado)
      assert.equal(alta.filas[0].user_id, YO)
      assert.equal(edicion.filas[0].nif, guardado)
    } else {
      for (const r of [a, e]) assert.deepEqual(r.cuerpo, { error: NIF_CLIENTE_NO_VALIDO, campo: 'nif' })
      assert.equal(alta.escrituras.length + edicion.escrituras.length, 0)
    }
  })
}

test('ficha antigua con un NIF que no vale: el teléfono se cambia; el NIF, si se toca, tiene que quedar bien', async () => {
  const db = supabaseFalso([ficha('b-1234567')])
  const todo = { name: 'Cliente', nif: 'b-1234567', email: '', address: '', phone: '611', notes: '' }
  assert.equal((await actualizarCliente(db, YO, 'c1', todo)).estado, 200)
  assert.equal(db.filas[0].phone, '611')
  assert.equal(db.filas[0].nif, 'b-1234567')
  assert.equal((await actualizarCliente(db, YO, 'c1', { phone: '622' })).estado, 200)

  assert.equal((await actualizarCliente(db, YO, 'c1', { ...todo, nif: 'B1234567' })).estado, 422)
  assert.equal((await actualizarCliente(db, YO, 'c1', { ...todo, nif: 'a58818501' })).estado, 200)
  assert.equal(db.filas[0].nif, 'A58818501')
  // Ya corregido, el antiguo no vuelve a entrar.
  assert.equal((await actualizarCliente(db, YO, 'c1', todo)).estado, 422)

  assert.equal(nifAntiguoSinCorregir('b-1234567', 'b-1234567'), true)
  assert.equal(nifAntiguoSinCorregir('B1234567', 'b-1234567'), false)
  assert.equal(nifAntiguoSinCorregir('', ''), false)
})

test('el PUT guarda solo los seis campos: ni user_id, ni id, ni created_at', async () => {
  const db = supabaseFalso([ficha('')])
  const r = await actualizarCliente(db, YO, 'c1', {
    phone: '633', user_id: OTRO, id: 'otro', created_at: '2020-01-01', plan: 'business', notes: null,
  })
  assert.equal(r.estado, 200)
  assert.deepEqual(db.escrituras, [{ phone: '633', notes: '' }])
  assert.equal(db.filas[0].user_id, YO)

  const alta = supabaseFalso()
  await crearCliente(alta, YO, { name: 'Cliente', user_id: OTRO, id: 'x' })
  assert.deepEqual(Object.keys(alta.escrituras[0]).sort(), ['address', 'email', 'name', 'nif', 'notes', 'phone', 'user_id'])
  assert.equal(alta.escrituras[0].user_id, YO)
})

test('cliente de otra cuenta, sin datos o sin nombre: no se escribe nada', async () => {
  const db = supabaseFalso([{ ...ficha(''), user_id: OTRO }, { ...ficha(''), id: 'c2' }])
  assert.equal((await actualizarCliente(db, YO, 'c1', { phone: '1' })).estado, 404)
  assert.equal((await actualizarCliente(db, YO, 'c2', { user_id: OTRO })).estado, 400)
  assert.equal((await actualizarCliente(db, YO, 'c2', null)).estado, 400)
  assert.equal((await actualizarCliente(db, YO, 'c2', { name: '  ' })).estado, 400)
  assert.equal((await crearCliente(db, YO, { nif: 'A58818501' })).estado, 400)
  assert.equal(db.escrituras.length, 0)
})

test('las rutas pasan por lib/clientes y ninguna escribe el cuerpo tal cual', () => {
  const leer = (f) => readFileSync(new URL(`../../app/api/clients/${f}`, import.meta.url), 'utf8')
  assert.match(leer('route.ts'), /crearCliente\(supabase, user\.id,/)
  assert.match(leer('[id]/route.ts'), /actualizarCliente\(supabase, user\.id, id,/)
  for (const f of ['route.ts', '[id]/route.ts']) assert.doesNotMatch(leer(f), /\.(update|insert)\(/)
})
