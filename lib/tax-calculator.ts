// Previsión orientativa de IVA (303) e IRPF (130) y calendario fiscal. Lógica pura: la usan el inicio, la
// pantalla Impuestos, el cron de plazos y sus pruebas (lib/tests/impuestos.test.mjs).
//
// Criterio (23-dic-2026):
//  · Las facturas cuentan por su fecha de operación (devengo, art. 75 LIVA), estén cobradas o no. El criterio de
//    caja (art. 163 decies LIVA) no está contemplado: las pantallas lo avisan.
//  · El ingreso del 130 es la base imponible, sin IVA ni retención; la retención soportada se descuenta de la cuota.
//  · El 130 es acumulado desde el 1 de enero: 20 % del rendimiento (desde 2027, 19 % en
//    los tramos de TRAMOS_CIFRA_NEGOCIOS) − retenciones − pagos de trimestres anteriores.
//  · Los movimientos «Cobro factura … — …» que crea la app al marcar una factura como cobrada son tesorería: no se
//    suman, porque la operación ya cuenta con su factura. El resto de ingresos (los apuntados a mano o
//    importados) sí: `amount` es su base e `iva` su cuota.
//
// Segunda lectura (23-dic-2026):
//  · 303: un trimestre con más IVA soportado que repercutido no se paga y queda a compensar en los siguientes
//    del mismo año (art. 99.Cinco LIVA). Lo que venga del año anterior no se conoce: la pantalla lo avisa.
//  · 130: `irpfAPagarSimplificada` es el mismo pago restando los gastos de difícil justificación de la estimación
//    directa simplificada (art. 30 RIRPF). No se sabe en qué modalidad está cada usuario: se enseñan los dos.
//  · Las sociedades y demás entidades no presentan el 130 ni la Renta (`sin130`).
//  · Fuera de la previsión: la minoración del art. 110.3.c RIRPF, el recargo de equivalencia y el IVA no deducible.
import type { FiscalAlert, Invoice, TaxEstimation, Transaction } from "./types";
import { redondear } from "./invoices/importes.ts";
import { fechaHoyEspana } from "./invoices/numeracion.ts";

const TIPO_GENERAL = 0.2;
const TIPO_REDUCIDO = 0.19;
/** Primer año con el 19 % y con la exención de los 85.000 € (RDL 43/2026, art. 2.Uno y 2.Cuatro, BOE-A-2026-24701). */
const PRIMER_ANO_TIPO_REDUCIDO = 2027;

/**
 * Tramos de la cifra de negocios que deciden el 130 desde 2027. Cuenta la de todas las actividades en estimación
 * directa menos las agrícolas, ganaderas, forestales y pesqueras, elevada al año si empezaron ese año.
 *  · Menos de 250.000 €, o ninguna actividad ese año: 19 %. Desde 250.000 €: 20 % (art. 101.11.a LIRPF).
 *  · Menos de 85.000 €: puede no haber que presentarlo (art. 109.2 RIRPF).
 * `desde` está incluido y `hasta` no: la ley dice «inferior a».
 */
export const TRAMOS_CIFRA_NEGOCIOS = [
  { id: "menos85", desde: 0, hasta: 85_000, tipo: TIPO_REDUCIDO, texto: "Menos de 85.000 €" },
  { id: "menos250", desde: 85_000, hasta: 250_000, tipo: TIPO_REDUCIDO, texto: "85.000 € o más, sin llegar a 250.000 €" },
  { id: "desde250", desde: 250_000, hasta: Infinity, tipo: TIPO_GENERAL, texto: "250.000 € o más" },
  { id: "sinActividad", desde: null, hasta: null, tipo: TIPO_REDUCIDO, texto: "No tuve ninguna de esas actividades" },
] as const;

export type TramoCifraNegocios = (typeof TRAMOS_CIFRA_NEGOCIOS)[number]["id"];

export function esTramoCifraNegocios(valor: unknown): valor is TramoCifraNegocios {
  return TRAMOS_CIFRA_NEGOCIOS.some((t) => t.id === valor);
}

/** Si en ese año el 130 depende de la cifra de negocios. */
export function dependeDeCifraNegocios(year: number): boolean {
  return year >= PRIMER_ANO_TIPO_REDUCIDO;
}

/**
 * El año cuya cifra de negocios se mira: el último con el plazo de la Renta acabado antes del 1 de abril, cuando
 * empieza el del primer pago fraccionado. La Renta del año anterior acaba en junio, así que es el de dos años antes.
 */
export function anoCifraNegocios(year: number): number {
  return year - 2;
}

/** Tanto por uno del pago fraccionado. Sin el dato del tramo se queda en el general: no se supone el reducido. */
export function tipoPagoFraccionado(year: number, tramo?: TramoCifraNegocios | null): number {
  if (!dependeDeCifraNegocios(year)) return TIPO_GENERAL;
  return TRAMOS_CIFRA_NEGOCIOS.find((t) => t.id === tramo)?.tipo ?? TIPO_GENERAL;
}

/** «19 %». */
export function textoTipo(tipo: number): string {
  return `${Math.round(tipo * 100)} %`;
}

/** Quién puede no tener que presentar el 130 por facturar menos de 85.000 €. `null` si no le afecta. */
export function textoSinObligacion130(year: number, tramo?: TramoCifraNegocios | null): string | null {
  if (!dependeDeCifraNegocios(year) || tramo === "menos250" || tramo === "desde250") return null;
  const ref = anoCifraNegocios(year);
  const regla =
    `Puede que en ${year} no tengas que presentar el 130. Desde 2027 quedan fuera las actividades en estimación ` +
    `directa, salvo las agrícolas, ganaderas, forestales y pesqueras, si se cumplen las dos condiciones: que en ${ref} ` +
    `facturaran menos de 85.000 € (elevados al año si empezaste entonces) y que la cuota diferencial de tu Renta de ` +
    `${ref} saliera negativa, a devolver, por un importe igual o mayor que los pagos fraccionados de ese año ` +
    `(artículo 109.2 del Reglamento del IRPF).`;
  return tramo === "sinActividad"
    ? `${regla} La norma no aclara qué pasa si en ${ref} no tuviste actividad: confírmalo con la AEAT antes de dejar de presentarlo.`
    : `${regla} Kuentas no conoce tu Renta: compruébalo tú antes de dejar de presentarlo.`;
}

/** De dónde sale el porcentaje, para la pantalla y el impreso. `null` antes de 2027, cuando es el 20 % para todos. */
export function textoTipo130(year: number, tramo?: TramoCifraNegocios | null): string | null {
  if (!dependeDeCifraNegocios(year)) return null;
  const ref = anoCifraNegocios(year);
  const opcion =
    "Si eliges ante Hacienda pagar según el tipo medio de tu Renta (artículo 110.5 del Reglamento del IRPF), esta previsión no te sirve.";
  const regla = `En ${year} el pago es el 19 % si en ${ref} facturaste menos de 250.000 € o no tenías actividad, y el 20 % en los demás casos (artículo 101.11 de la Ley del IRPF).`;
  return tramo
    ? `${regla} Aplicamos el ${textoTipo(tipoPagoFraccionado(year, tramo))} por lo que has indicado. ${opcion}`
    : `${regla} Como no has indicado tu cifra de ${ref}, está calculado con el 20 %. ${opcion}`;
}

export interface OpcionesPrevision {
  /** Sociedades y demás entidades: sin pago fraccionado del IRPF. */
  sin130?: boolean;
  /** Tramo de la cifra de negocios de dos años antes; solo cuenta desde 2027. */
  tramo?: TramoCifraNegocios | null;
}

/** El NIF en mayúsculas, sin espacios ni guiones ni el prefijo ES del NIF-IVA. */
function nifLimpio(nif: string | null | undefined): string {
  return (nif ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^ES(?=[A-Z0-9]{9}$)/, "");
}

/**
 * NIF de una entidad (sociedad, comunidad de bienes, asociación…): una letra que no es K, L, M, X, Y ni Z, siete
 * cifras y el control. Un texto que no tiene esa forma no convierte a un autónomo en sociedad.
 */
export function esPersonaJuridica(nif: string | null | undefined): boolean {
  return /^[A-HJNP-SUVW]\d{7}[0-9A-J]$/.test(nifLimpio(nif));
}

/** Comunidad de bienes (E) o sociedad civil (J): sus facturas pueden llevar retención de IRPF (art. 89.2 LIRPF). */
export function esComunidadOSociedadCivil(nif: string | null | undefined): boolean {
  return esPersonaJuridica(nif) && /^[EJ]/.test(nifLimpio(nif));
}

/**
 * Provisiones y gastos de difícil justificación de la estimación directa simplificada sobre el rendimiento
 * acumulado: 5 % con un máximo de 2.000 € al año (art. 30.2.ª RIRPF). En 2026 son el 10 % y 3.000 €, y cuentan
 * desde el pago fraccionado del cuarto trimestre (DA 67.ª LIRPF, Real Decreto-ley 43/2026, BOE-A-2026-24701).
 */
export function dificilJustificacion(rendimientoAcumulado: number, year: number, trimestre: number): number {
  if (rendimientoAcumulado <= 0) return 0;
  const [porcentaje, tope] = year === 2026 && trimestre === 4 ? [0.1, 3000] : [0.05, 2000];
  return redondear(Math.min(rendimientoAcumulado * porcentaje, tope));
}

/** Qué son esos gastos, para la pantalla, con la regla del año que se está viendo. */
export function textoDificilJustificacion(year: number): string {
  const general = "Los gastos de difícil justificación son el 5 % del rendimiento, con un máximo de 2.000 € al año";
  return year === 2026
    ? `${general}; en el cuarto trimestre de 2026, el 10 % y 3.000 € (Real Decreto-ley 43/2026).`
    : `${general}.`;
}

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
  year: number,
  opciones: OpcionesPrevision = {}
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

  const tipo = tipoPagoFraccionado(year, opciones.tramo);
  const nombres = ["Q1 (Ene-Mar)", "Q2 (Abr-Jun)", "Q3 (Jul-Sep)", "Q4 (Oct-Dic)"];
  let ingresosAcumulados = 0;
  let gastosAcumulados = 0;
  let retencionesAcumuladas = 0;
  let pagosAnteriores = 0;
  let pagosAnterioresSimplificada = 0;
  let ivaPendiente = 0;

  return sumas.map((s, i) => {
    ingresosAcumulados = redondear(ingresosAcumulados + s.ingresos);
    gastosAcumulados = redondear(gastosAcumulados + s.gastos);
    retencionesAcumuladas = redondear(retencionesAcumuladas + s.retenciones);
    const rendimientoAcumulado = redondear(ingresosAcumulados - gastosAcumulados);
    const cuotaAcumulada = redondear(Math.max(0, rendimientoAcumulado * tipo));
    const pago = (cuota: number, anteriores: number) =>
      opciones.sin130 ? 0 : redondear(Math.max(0, cuota - retencionesAcumuladas - anteriores));
    const irpfAPagar = pago(cuotaAcumulada, pagosAnteriores);
    const dificil = dificilJustificacion(rendimientoAcumulado, year, i + 1);
    const irpfAPagarSimplificada = pago(
      redondear(Math.max(0, (rendimientoAcumulado - dificil) * tipo)),
      pagosAnterioresSimplificada
    );
    const ivaResultado = redondear(s.ivaRepercutido - s.ivaSoportado);
    const ivaCompensado = redondear(Math.min(ivaPendiente, Math.max(0, ivaResultado)));
    const ivaAPagar = redondear(Math.max(0, ivaResultado) - ivaCompensado);
    ivaPendiente = redondear(ivaPendiente - ivaCompensado + Math.max(0, -ivaResultado));
    const estimacion: TaxEstimation = {
      quarter: nombres[i],
      ivaRepercutido: redondear(s.ivaRepercutido),
      ivaSoportado: redondear(s.ivaSoportado),
      ivaAPagar,
      ivaResultado,
      ivaCompensado,
      ivaACompensar: ivaPendiente,
      baseConIva: redondear(s.baseConIva),
      ingresosBrutos: redondear(s.ingresos),
      gastosDeducibles: redondear(s.gastos),
      beneficioNeto: redondear(s.ingresos - s.gastos),
      retenciones: redondear(s.retenciones),
      ingresosAcumulados,
      gastosAcumulados,
      rendimientoAcumulado,
      tipoPagoFraccionado: tipo,
      cuotaAcumulada,
      retencionesAcumuladas,
      pagosAnteriores,
      irpfAPagar,
      dificilJustificacion: dificil,
      irpfAPagarSimplificada,
      totalImpuestos: redondear(ivaAPagar + irpfAPagar),
    };
    pagosAnteriores = redondear(pagosAnteriores + irpfAPagar);
    pagosAnterioresSimplificada = redondear(pagosAnterioresSimplificada + irpfAPagarSimplificada);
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

/** Último día para presentar el 303 y el 130 de cada trimestre; el del 4T cae en el año siguiente. */
const FIN_DE_PLAZO = [[1, "04-20"], [2, "07-20"], [3, "10-20"], [4, "01-30"]] as const;

export interface PeriodoFiscal {
  year: number;
  trimestre: number;
}

/** Qué trimestre se está viendo: el de hoy o el anterior, que es el que se presenta. */
export type VistaFiscal = "enCurso" | "anterior";

export interface PeriodosFiscales extends Record<VistaFiscal, PeriodoFiscal> {
  /** Último día para presentar el trimestre anterior (aaaa-mm-dd). */
  limite: string;
  /** Hoy todavía se puede presentar el trimestre anterior. Su plazo empieza el día 1, con el trimestre nuevo. */
  enPlazo: boolean;
}

export function periodosFiscales(hoy: string = fechaHoyEspana()): PeriodosFiscales {
  const year = Number(hoy.slice(0, 4));
  const trimestre = getCurrentQuarter(hoy);
  const anterior = trimestre === 1 ? { year: year - 1, trimestre: 4 } : { year, trimestre: trimestre - 1 };
  const limite = siguienteLaborable(`${year}-${FIN_DE_PLAZO[anterior.trimestre - 1][1]}`);
  return { enCurso: { year, trimestre }, anterior, limite, enPlazo: hoy <= limite };
}

/** «4T de 2026». */
export function nombrePeriodo(p: PeriodoFiscal): string {
  return `${p.trimestre}T de ${p.year}`;
}

/** «1 de febrero de 2027». */
export function fechaLarga(fecha: string): string {
  return new Date(`${fecha}T00:00:00Z`).toLocaleDateString("es-ES", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

/** La frase que dice qué trimestre se está viendo y, si toca, hasta cuándo se presenta. */
export function textoPeriodo(p: PeriodosFiscales, vista: VistaFiscal): string {
  const viendo = `Estás viendo el ${nombrePeriodo(p[vista])}`;
  const limite = fechaLarga(p.limite);
  if (vista === "anterior") {
    return p.enPlazo ? `${viendo}: se presenta hasta el ${limite}.` : `${viendo}: su plazo terminó el ${limite}.`;
  }
  return `${viendo}, el trimestre en curso.${
    p.enPlazo ? ` El ${nombrePeriodo(p.anterior)} se presenta hasta el ${limite}.` : ""
  }`;
}

/** Plazos de los próximos 90 días. Los del 4T y el 390 vencen en enero del año siguiente al ejercicio. */
export function getFiscalAlerts(hoy: string = fechaHoyEspana(), opciones: OpcionesPrevision = {}): FiscalAlert[] {
  const year = Number(hoy.slice(0, 4));

  const plazos = [year - 1, year].flatMap((ej) => [
    ...FIN_DE_PLAZO.flatMap(([q, dia]) => {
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
    .filter((p) => !opciones.sin130 || (p.modelo !== "130" && p.modelo !== "100"))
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
