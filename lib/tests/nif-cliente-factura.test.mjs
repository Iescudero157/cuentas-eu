// NIF del cliente al guardar una factura, con o sin VERI*FACTU (23-dic-2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import { validarNifFactura } from '../verifactu/factura-fiscal.ts'

test('un NIF no válido no se guarda; uno válido sí, sea cual sea el importe', () => {
  assert.equal(validarNifFactura('12345678A', 100, false).ok, false)
  assert.equal(validarNifFactura('12345678A', 100, true).ok, false)
  assert.equal(validarNifFactura('12.345.678-Z', 5000, false).ok, true)
})

test('sin NIF: hasta 400 € siempre; hasta 3.000 € solo si se confirma el art. 4.2; más, nunca', () => {
  assert.equal(validarNifFactura('', 400, false).ok, true)
  assert.equal(validarNifFactura(null, 400.01, false).ok, false)
  assert.equal(validarNifFactura('', 1210, false).ok, false)
  assert.equal(validarNifFactura('', 1210, true).ok, true)
  assert.equal(validarNifFactura('', 3000, true).ok, true)
  assert.equal(validarNifFactura('', 3000.01, true).ok, false)
})
