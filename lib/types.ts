export type TransactionType = "ingreso" | "gasto";
export type TransactionSource = "stripe" | "paypal" | "transferencia" | "efectivo" | "wise" | "banco";
export type InvoiceStatus = "cobrada" | "pendiente" | "vencida";
export type PaymentMethod = "transferencia" | "tarjeta" | "efectivo" | "domiciliacion" | "cheque" | "otro";
export type ExpenseCategory =
  | "software"
  | "hardware"
  | "coworking"
  | "transporte"
  | "comida"
  | "marketing"
  | "telefono"
  | "formacion"
  | "seguros"
  | "material"
  | "servicios"
  | "otros";

export interface Transaction {
  id: string;
  type: TransactionType;
  description: string;
  amount: number;
  iva: number;
  date: string;
  source: TransactionSource;
  category?: ExpenseCategory;
  aiCategorized?: boolean;
  client?: string;
}

export interface Invoice {
  id: string;
  number: string;
  clientId?: string;       // FK to clients table
  clientName: string;
  clientNif: string;
  clientAddress: string;
  clientEmail?: string;    // for email sending
  items: InvoiceItem[];
  subtotal: number;
  iva: number;
  ivaRate: number;
  irpf: number;
  irpfRate: number;
  total: number;
  date: string;
  /** Fecha de la operación, solo si es distinta de la de la factura. */
  fechaOperacion?: string;
  dueDate: string;
  status: InvoiceStatus;
  paymentMethod?: PaymentMethod;  // forma de cobro
  paymentDate?: string;           // fecha real de cobro
  notes?: string;                 // notas internas
  // Verifactu (V07): estado fiscal y número asignado por el servidor al emitir
  verifactuEstado?: VerifactuEstado;
  numeroFiscal?: string;
  /** Tipo con el que se registró (lista L2: F1, F2, R1…R5); solo en facturas emitidas. */
  tipoFactura?: string;
  /** Si es una rectificativa: id de la factura que rectifica. */
  rectificaInvoiceId?: string;
  /** Canje (F3): id de la factura simplificada a la que sustituye. */
  sustituyeInvoiceId?: string;
  /** Causa de exención del IVA (lista L10: E1…E6) cuando el IVA es 0 %. */
  operacionExenta?: string;
  /** Precepto o aclaración de la exención que se imprime en la factura. */
  exencionDetalle?: string;
}

export type VerifactuEstado = "borrador" | "emitida" | "rectificada" | "anulada" | "sustituida";

export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface TaxEstimation {
  quarter: string;
  ivaRepercutido: number;
  ivaSoportado: number;
  ivaAPagar: number;
  /** Repercutido − soportado del trimestre, con su signo. */
  ivaResultado: number;
  /** Lo que se compensa en este trimestre de trimestres anteriores del mismo año. */
  ivaCompensado: number;
  /** Lo que queda a compensar al acabar el trimestre (en el 4T, a compensar o a devolver). */
  ivaACompensar: number;
  /** Base de las operaciones con cuota de IVA. */
  baseConIva: number;
  ingresosBrutos: number;
  gastosDeducibles: number;
  beneficioNeto: number;
  /** Retenciones de IRPF soportadas en las facturas del trimestre. */
  retenciones: number;
  // Modelo 130: acumulado desde el 1 de enero hasta el final del trimestre
  ingresosAcumulados: number;
  gastosAcumulados: number;
  rendimientoAcumulado: number;
  /** Tanto por uno que se aplica al rendimiento: 0,20 o, desde 2027 y según la cifra de negocios, 0,19. */
  tipoPagoFraccionado: number;
  cuotaAcumulada: number;
  retencionesAcumuladas: number;
  pagosAnteriores: number;
  irpfAPagar: number;
  /** Gastos de difícil justificación de la estimación directa simplificada sobre el rendimiento acumulado. */
  dificilJustificacion: number;
  /** El pago del 130 en estimación directa simplificada (restando los gastos de difícil justificación). */
  irpfAPagarSimplificada: number;
  totalImpuestos: number;
}

export interface MonthlyData {
  month: string;
  ingresos: number;
  gastos: number;
  beneficio: number;
}

export interface CashFlowProjection {
  month: string;
  ingresos: number;
  gastos: number;
  saldo: number;
  projected: boolean;
}

export interface FiscalAlert {
  id: string;
  modelo: string;
  description: string;
  dueDate: string;
  daysLeft: number;
  urgent: boolean;
}

export interface UserProfile {
  name: string;
  nif: string;
  email: string;
  address: string;
  activity: string;
  plan: "gratis" | "autonomo" | "creator" | "business";
}
