// Previsión orientativa de IVA (303) e IRPF (130) y calendario fiscal. Lógica pura: la usan el inicio, la
// pantalla Impuestos, el cron de plazos y sus pruebas (lib/tests/impuestos.test.mjs).
//
// Criterio (23-dic-2026):
//  · Las facturas cuentan por su fecha de operación (devengo, art. 75 LIVA), estén cobradas o no. El criterio de
//    caja (art. 163 decies LIVA) no está contemplado: las pantallas lo avisan.
//  · El ingreso del 130 es la base imponible, sin IVA ni retención; la retención soportada se descuenta de la cuota.
//  · El 130 es acumulado desde el 1 de enero: 20 % del rendimiento − retenciones − pagos de trimestres anteriores.
//  · Los movimientos «Cobro factura … — …» que crea la app al marcar una factura como cobrada son tesorería: no se
//    suman, porque la operación ya cuenta con su factura. El resto de ingresos (los apuntados a mano o
//    importados) sí: `amount` es su base e `iva` su cuota.
import type { FiscalAlert, Invoice, TaxEstimation, Transaction } from "./types";
import { redondear } from "./invoices/importes.ts";
import { fechaHoyEspana } from "./invoices/numeracion.ts";

const TIPO_PAGO_FRACCIONADO = 0.2;
const COBRO_DE_FACTURA = /^Cobro factura .+ — /;

export type FacturaFiscal = Pick<
  Invoice,
  "subtotal" | "iva" | "irpf" | "date" | "fechaOperacion" | "verifactuEstado" | "sustituyeInvoiceId"
>;

export function esCobroDeFactura(t: Pick<Transaction, "type" | "description">): boolean {
  return t.type === "ingreso" && COBRO_DE_FACTURA.test(t.description);
}

/**
 * Facturas que cuentan: ni las anuladas ni la completa de un canje (F3), cuya operación ya figura con la
 * simplificada a la que sustituye. Las rectificativas van por diferencias: suman con su signo junto a la original.
 */
function facturaCuenta(f: FacturaFiscal): boolean {
  return f.verifactuEstado !== "anulada" && !f.sustituyeInvoiceId;
}

interface SumasTrimestre {
  ingresos: number;
  baseConIva: number;
  ivaRepercutido: number;
  gastos: number;
  ivaSoportado: number;
  retenciones: number;
}

/** Trimestre (1-4) de una fecha aaaa-mm-dd si es del año pedido; 0 si no. Sin zonas horarias. */
function trimestreDe(fecha: string, year: number): number {
  return Number(fecha.slice(0, 4)) === year ? Math.ceil(Number(fecha.slice(5, 7)) / 3) : 0;
}

/** Los cuatro trimestres del año. */
export function calculateYearTaxes(
  transactions: readonly Transaction[],
  invoices: readonly FacturaFiscal[],
  year: number
): TaxEstimation[] {
  const sumas: SumasTrimestre[] = [1, 2, 3, 4].map(() => ({
    ingresos: 0, baseConIva: 0, ivaRepercutido: 0, gastos: 0, ivaSoportado: 0, retenciones: 0,
  }));
  const sumarIngreso = (s: SumasTrimestre, base: number, iva: number, retencion: number) => {
    s.ingresos += base;
    if (iva !== 0) s.baseConIva += base;
    s.ivaRepercutido += iva;
    s.retenciones += retencion;
  };

  for (const f of invoices) {
    const q = facturaCuenta(f) ? trimestreDe(f.fechaOperacion || f.date, year) : 0;
    if (q) sumarIngreso(sumas[q - 1], f.subtotal, f.iva, f.irpf);
  }
  for (const t of transactions) {
    const q = trimestreDe(t.date, year);
    if (!q || esCobroDeFactura(t)) continue;
    if (t.type === "ingreso") {
      sumarIngreso(sumas[q - 1], t.amount, t.iva, 0);
    } else {
      sumas[q - 1].gastos += t.amount;
      sumas[q - 1].ivaSoportado += t.iva;
    }
  }

  const nombres = ["Q1 (Ene-Mar)", "Q2 (Abr-Jun)", "Q3 (Jul-Sep)", "Q4 (Oct-Dic)"];
  let ingresosAcumulados = 0;
  let gastosAcumulados = 0;
  let retencionesAcumuladas = 0;
  let pagosAnteriores = 0;

  return sumas.map((s, i) => {
    ingresosAcumulados = redondear(ingresosAcumulados + s.ingresos);
    gastosAcumulados = redondear(gastosAcumulados + s.gastos);
    retencionesAcumuladas = redondear(retencionesAcumuladas + s.retenciones);
    const rendimientoAcumulado = redondear(ingresosAcumulados - gastosAcumulados);
    const cuotaAcumulada = redondear(Math.max(0, rendimientoAcumulado * TIPO_PAGO_FRACCIONADO));
    const irpfAPagar = redondear(Math.max(0, cuotaAcumulada - retencionesAcumuladas - pagosAnteriores));
    const ivaAPagar = redondear(Math.max(0, s.ivaRepercutido - s.ivaSoportado));
    const estimacion: TaxEstimation = {
      quarter: nombres[i],
      ivaRepercutido: redondear(s.ivaRepercutido),
      ivaSoportado: redondear(s.ivaSoportado),
      ivaAPagar,
      baseConIva: redondear(s.baseConIva),
      ingresosBrutos: redondear(s.ingresos),
      gastosDeducibles: redondear(s.gastos),
      beneficioNeto: redondear(s.ingresos - s.gastos),
      retenciones: redondear(s.retenciones),
      ingresosAcumulados,
      gastosAcumulados,
      rendimientoAcumulado,
      cuotaAcumulada,
      retencionesAcumuladas,
      pagosAnteriores,
      irpfAPagar,
      totalImpuestos: redondear(ivaAPagar + irpfAPagar),
    };
    pagosAnteriores = redondear(pagosAnteriores + irpfAPagar);
    return estimacion;
  });
}

export function getCurrentQuarter(hoy: string = fechaHoyEspana()): number {
  return Math.ceil(Number(hoy.slice(5, 7)) / 3);
}

/** Si el plazo acaba en sábado o domingo pasa al lunes. Los festivos no se tienen en cuenta. */
function siguienteLaborable(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dia === 6 ? 2 : dia === 0 ? 1 : 0));
  return d.toISOString().slice(0, 10);
}

/** Plazos de los próximos 90 días. Los del 4T y el 390 vencen en enero del año siguiente al ejercicio. */
export function getFiscalAlerts(hoy: string = fechaHoyEspana()): FiscalAlert[] {
  const year = Number(hoy.slice(0, 4));

  const plazos = [year - 1, year].flatMap((ej) => [
    ...([[1, "04-20"], [2, "07-20"], [3, "10-20"], [4, "01-30"]] as const).flatMap(([q, dia]) => {
      const fecha = `${q === 4 ? ej + 1 : ej}-${dia}`;
      return [
        { modelo: "303", description: `IVA trimestral (${q}T ${ej})`, fecha },
        { modelo: "130", description: `IRPF trimestral (${q}T ${ej})`, fecha },
      ];
    }),
    { modelo: "390", description: `Resumen anual de IVA ${ej}`, fecha: `${ej + 1}-01-30` },
    { modelo: "100", description: `Declaración de la Renta ${ej}`, fecha: `${ej + 1}-06-30` },
  ]);

  return plazos
    .map((p) => {
      const dueDate = siguienteLaborable(p.fecha);
      const daysLeft = Math.round((Date.parse(dueDate) - Date.parse(hoy)) / 86_400_000);
      return {
        id: `${p.modelo}-${p.fecha}`,
        modelo: `Modelo ${p.modelo}`,
        description: p.description,
        dueDate,
        daysLeft,
        urgent: daysLeft <= 15,
      };
    })
    .filter((a) => a.daysLeft >= 0 && a.daysLeft <= 90)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}
