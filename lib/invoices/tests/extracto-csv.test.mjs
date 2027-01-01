// Doce extractos inventados con los formatos que exportan los bancos (23-dic-2026, V1225-22).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as extracto from '../extracto-csv.ts'
import { desgloseTicket, separarIva } from '../desglose-importado.ts'

const { parseCSV } = extracto
const filas = (csv) => parseCSV(csv).map((r) => [r.date, r.description, r.type, r.amount, r.valid])

test('1 · comas, punto decimal y fechas ISO', () => {
  assert.deepEqual(filas('fecha,descripcion,importe\n2026-12-01,Hosting,-12.50\n2026-12-02,Cliente A,1210.00\n'), [
    ['2026-12-01', 'Hosting', 'gasto', 12.5, true],
    ['2026-12-02', 'Cliente A', 'ingreso', 1210, true],
  ])
})

test('2 · punto y coma, BOM, miles con punto y coma decimal, dd/mm/aaaa, varias columnas de más', () => {
  const csv = '\uFEFFFecha;F.Valor;Concepto;Movimiento;Importe;Divisa;Disponible\r\n' +
    '01/12/2026;02/12/2026;RECIBO LUZ;Adeudo;-1.234,56;EUR;8.765,44\r\n' +
    '03/12/2026;03/12/2026;TRANSFERENCIA RECIBIDA;Abono;2.420,00;EUR;11.185,44\r\n'
  assert.deepEqual(filas(csv), [
    ['2026-12-01', 'RECIBO LUZ', 'gasto', 1234.56, true],
    ['2026-12-03', 'TRANSFERENCIA RECIBIDA', 'ingreso', 2420, true],
  ])
})

test('3 · campos entre comillas con el separador dentro, y comillas dobladas', () => {
  const csv = '"Fecha","Concepto","Importe"\n"10/12/2026","Hosting, dominio y ""correo""","-1.210,50"\n'
  assert.deepEqual(filas(csv), [['2026-12-10', 'Hosting, dominio y "correo"', 'gasto', 1210.5, true]])
})

test('4 · cabeceras con tilde, mayúsculas y moneda', () => {
  const csv = 'FECHA OPERACIÓN;FECHA VALOR;DESCRIPCIÓN;IMPORTE (€);SALDO (€)\n05/11/2026;06/11/2026;Compra material;-60,50;939,50\n'
  assert.deepEqual(filas(csv), [['2026-11-05', 'Compra material', 'gasto', 60.5, true]])
})

test('5 · archivo en Windows-1252 (como lo guarda Excel): las tildes no rompen la cabecera', () => {
  const texto = 'Fecha;Descripción;Importe\n05/11/2026;Papelería Muñoz;-12,10\n'
  const bytes = Uint8Array.from([...texto].map((c) => (c === 'ó' ? 0xf3 : c === 'í' ? 0xed : c === 'ñ' ? 0xf1 : c.charCodeAt(0))))
  assert.deepEqual(filas(extracto.leerArchivoCsv(bytes)), [['2026-11-05', 'Papelería Muñoz', 'gasto', 12.1, true]])
  const utf8 = new TextEncoder().encode('\uFEFF' + texto)
  assert.deepEqual(filas(extracto.leerArchivoCsv(utf8)), [['2026-11-05', 'Papelería Muñoz', 'gasto', 12.1, true]])
})

test('6 · líneas de presentación antes de la cabecera', () => {
  const csv = 'Movimientos de la cuenta;ES00 0000 0000 0000\nTitular;Demostración\n\nFecha;Concepto;Importe;Saldo\n15/10/2026;Gasolina;-50,00;950,00\n'
  assert.deepEqual(filas(csv), [['2026-10-15', 'Gasolina', 'gasto', 50, true]])
})

test('7 · cargos y abonos en columnas separadas', () => {
  const csv = 'Fecha;Concepto;Cargo;Abono;Saldo\n01/12/2026;Alquiler local;726,00;;1.274,00\n02/12/2026;Cobro cliente;;1.210,00;2.484,00\n' +
    'Fecha;Concepto;Debe;Haber\n'
  assert.deepEqual(filas(csv).slice(0, 2), [
    ['2026-12-01', 'Alquiler local', 'gasto', 726, true],
    ['2026-12-02', 'Cobro cliente', 'ingreso', 1210, true],
  ])
  assert.deepEqual(filas('Fecha;Concepto;Debe;Haber\n01/12/2026;Comisión;-3,00;0,00\n'), [['2026-12-01', 'Comisión', 'gasto', 3, true]])
})

test('8 · el signo detrás, entre paréntesis o con el guion tipográfico', () => {
  const csv = 'fecha;concepto;importe\n01/12/2026;A;121,00-\n02/12/2026;B;(121,00)\n03/12/2026;C;−12,50\n04/12/2026;D;+5,00 EUR\n'
  assert.deepEqual(filas(csv).map((f) => [f[2], f[3]]), [['gasto', 121], ['gasto', 121], ['gasto', 12.5], ['ingreso', 5]])
})

test('9 · tabuladores y formato inglés con miles', () => {
  const csv = 'Date\tDescription\tAmount\n2026-12-01\tSoftware licence\t-1,234.56\n2026/12/02\tInvoice 12\t12,100.00\n'
  assert.deepEqual(filas(csv), [
    ['2026-12-01', 'Software licence', 'gasto', 1234.56, true],
    ['2026-12-02', 'Invoice 12', 'ingreso', 12100, true],
  ])
})

test('10 · fechas sin ceros, con año de dos cifras, con puntos y con hora', () => {
  const csv = 'fecha;concepto;importe\n1/12/2026;A;-1,00\n01/12/26;B;-1,00\n01.12.2026;C;-1,00\n01/12/2026 10:31;D;-1,00\n2026-12-01T10:31:00;E;-1,00\n'
  assert.deepEqual(filas(csv).map((f) => [f[0], f[4]]), Array(5).fill(['2026-12-01', true]))
})

test('11 · columna «tipo» con importes sin signo', () => {
  const csv = 'fecha,concepto,tipo,importe\n01/12/2026,Material,Cargo,"121,00"\n02/12/2026,Factura 7,Abono,"242,00"\n'
  assert.deepEqual(filas(csv).map((f) => [f[2], f[3]]), [['gasto', 121], ['ingreso', 242]])
})

test('12 · filas que no son movimientos: fecha imposible, total del pie e importe cero', () => {
  const csv = 'fecha;concepto;importe\n31/02/2026;Fecha imposible;-10,00\n;Saldo final;1.234\n05/12/2026;Sin importe;0,00\n06/12/2026;Miles sin decimales;-1.234\n\n'
  assert.deepEqual(filas(csv).map((f) => [f[3], f[4]]), [[10, false], [1234, false], [0, false], [1234, true]])
})

test('sin las columnas mínimas se dice, no se inventa', () => {
  const r = parseCSV('a;b;c\n1;2;3\n')
  assert.equal(r.length, 1)
  assert.equal(r[0].valid, false)
})

test('tickets con varios tipos de IVA: base y cuota del documento, y el total siempre cuadra', () => {
  // Supermercado: 10,00 al 4 % (0,40) + 20,00 al 10 % (2,00) + 30,00 al 21 % (6,30) = 68,70
  const t = { subtotal: 60, iva_rate: null, iva_amount: 8.7, total: 68.7 }
  assert.equal(desgloseTicket(t, t), null)
  assert.deepEqual(desgloseTicket({ ...t, iva_rate: 10 }, t), { base: 60, iva: 8.7 })
  // Lo mismo con el tipo «21» que pone el lector cuando hay varios: no se recalcula al 21 %
  const t21 = { ...t, iva_rate: 21 }
  assert.deepEqual(desgloseTicket(t21, t21), { base: 60, iva: 8.7 })
  // Restaurante al 10 % leído solo con el total y su tipo
  const bar = { subtotal: null, iva_rate: 10, iva_amount: null, total: 33 }
  assert.deepEqual(desgloseTicket(bar, bar), { base: 30, iva: 3 })
  // Abono de una devolución: importes en negativo
  const abono = { subtotal: -100, iva_rate: 21, iva_amount: -21, total: -121 }
  assert.deepEqual(desgloseTicket(abono, abono), { base: -100, iva: -21 })
  const soloTotal = { subtotal: null, iva_rate: 21, iva_amount: null, total: -121 }
  assert.deepEqual(desgloseTicket(soloTotal, soloTotal), { base: -100, iva: -21 })
  assert.deepEqual(separarIva(-121, 21), { base: -100, iva: -21 })
})
