// La retención de IRPF de una factura nueva sale del perfil, no de un 15 % fijo (23-dic-2026, V1225-22).
import test from 'node:test'
import assert from 'node:assert/strict'
import { retencionPorDefecto } from '../invoices/retencion-perfil.ts'
import { validarBorrador } from '../api-v1/borrador.ts'

test('la retención por defecto es la del perfil', () => {
  assert.equal(retencionPorDefecto({ nif: '47234567B', retencion_irpf: 7 }), 7)
  assert.equal(retencionPorDefecto({ nif: '47234567B', retencion_irpf: 15 }), 15)
  assert.equal(retencionPorDefecto({ nif: '47234567B', retencion_irpf: 0 }), 0)
  assert.equal(retencionPorDefecto({ nif: '47234567B', retencion_irpf: '7' }), 7)
})

test('una sociedad no lleva retención de IRPF en sus facturas, diga lo que diga el perfil', () => {
  assert.equal(retencionPorDefecto({ nif: 'B12345674', retencion_irpf: 15 }), 0)
})

test('sin perfil o con un valor que la factura no admite, el 15 %', () => {
  assert.equal(retencionPorDefecto(null), 15)
  assert.equal(retencionPorDefecto({ nif: null, retencion_irpf: null }), 15)
  assert.equal(retencionPorDefecto({ nif: '47234567B', retencion_irpf: 19 }), 15)
})

test('borrador de la IA sin irpf_tipo: el del perfil; si lo trae, el que trae', () => {
  const base = { cliente: { nombre: 'Cliente SL', nif: 'B12345674' }, lineas: [{ concepto: 'Trabajo', cantidad: 1, precio_unitario: 1000 }] }
  const r = validarBorrador(base, null, '2026-12-23', 7)
  assert.deepEqual([r.borrador.irpf_tipo, r.borrador.importes.irpf, r.borrador.importes.total], [7, 70, 1140])
  assert.equal(validarBorrador({ ...base, irpf_tipo: 15 }, null, '2026-12-23', 7).borrador.irpf_tipo, 15)
  assert.equal(validarBorrador(base, null, '2026-12-23').borrador.irpf_tipo, 15)
})
