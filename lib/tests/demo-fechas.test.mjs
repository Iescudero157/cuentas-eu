// La demo no enseña movimientos ni facturas con fecha futura, sea cual sea el día en que se abre (1-ene-2027).
import test from 'node:test'
import assert from 'node:assert/strict'

const DIAS = ['2027-01-01', '2027-01-02', '2027-01-15', '2027-02-28', '2027-03-31', '2027-06-10', '2027-12-01', '2027-12-31', '2028-02-29']

for (const hoy of DIAS) {
  test(`datos de la demo abierta el ${hoy}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(`${hoy}T12:00:00`) })
    const { demoTransactions, demoInvoices, FACTURAS_DEMO_DEL_ANO } = await import(`../demo-data.ts?hoy=${hoy}`)
    const mes = hoy.slice(0, 7)

    for (const x of [...demoTransactions, ...demoInvoices]) {
      assert.match(x.date, /^\d{4}-\d{2}-\d{2}$/)
      assert.ok(x.date <= hoy, `${x.description ?? x.number}: ${x.date}`)
    }
    assert.equal(demoTransactions.filter((x) => x.date.startsWith(mes)).length, 14)
    assert.equal(demoInvoices.filter((f) => f.date.startsWith(mes)).length, 5)
    assert.equal(new Set(demoTransactions.map((x) => x.date.slice(0, 7))).size, 6)

    // Vencimientos: nunca antes de la factura, y las pendientes, sin vencer.
    for (const f of demoInvoices) {
      assert.ok(f.dueDate > f.date, f.number)
      if (f.status === 'pendiente') assert.ok(f.dueDate >= hoy, `${f.number} vence el ${f.dueDate}`)
    }

    // Numeración: el año de la factura, sin repetir y en el orden de las fechas.
    const serie = [...demoInvoices].sort((a, b) => a.number.localeCompare(b.number))
    assert.equal(new Set(serie.map((f) => f.number)).size, serie.length)
    serie.forEach((f, i) => {
      assert.equal(f.number.slice(5, 9), f.date.slice(0, 4))
      if (i) assert.ok(serie[i - 1].date <= f.date, f.number)
    })

    assert.equal(Number(serie.at(-1).number.slice(10)), FACTURAS_DEMO_DEL_ANO)

    // Cada cobro cita una factura cobrada de la demo, con su importe y su cliente.
    const cobros = demoTransactions.filter((x) => x.description.startsWith('Cobro factura '))
    assert.equal(cobros.length, 3)
    for (const c of cobros) {
      const f = demoInvoices.find((y) => c.description.includes(y.number))
      assert.ok(f && f.status === 'cobrada' && f.total === c.amount && f.clientName === c.client && f.date <= c.date, c.description)
    }
  })
}
