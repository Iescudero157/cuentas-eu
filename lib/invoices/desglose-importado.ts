// Base e IVA de los movimientos importados (23-dic-2026). Lógica pura.
//
// En `transactions`, `amount` es la base e `iva` la cuota, como en el alta manual. El extracto del banco y el total
// de un ticket llevan el IVA incluido: hay que separarlo antes de guardar, o el gasto se infla en la previsión del 130.
import { redondear } from "./importes.ts";

export interface Desglose {
  base: number;
  iva: number;
}

/** Separa un importe con el IVA incluido (también un abono, en negativo). Base + IVA suma siempre el importe. */
export function separarIva(total: number, tipo: number): Desglose {
  const base = redondear(total / (1 + tipo / 100));
  return { base, iva: redondear(total - base) };
}

export interface ImportesTicket {
  subtotal?: number | null;
  iva_rate?: number | null;
  iva_amount?: number | null;
  total?: number | null;
}

/** El tipo con el que se abre la importación del extracto del banco, que se puede cambiar. */
export const TIPO_IVA_POR_DEFECTO = 21;

/**
 * Importes de un ticket leído. Se respetan la base y la cuota del documento si cuadran con su total (también con
 * varios tipos de IVA) o con su tipo (facturas con retención, cuyo total es menor). Si no cuadran, faltan, o el
 * usuario ha corregido el total o el tipo, se calculan con lo que hay en pantalla.
 * Sin tipo no se supone ninguno (IGIC, «IVA incluido», recibo a mano): null hasta que la persona lo elija.
 */
export function desgloseTicket(actual: ImportesTicket, leido: ImportesTicket): Desglose | null {
  const tipo = actual.iva_rate ?? null;
  const total = actual.total ?? 0;
  const base = actual.subtotal ?? 0;
  const cuota = actual.iva_amount ?? null;
  // Elegir el tipo que faltaba no es corregir el documento: su base y su cuota siguen valiendo.
  const corregido =
    (actual.total ?? null) !== (leido.total ?? null) || (leido.iva_rate != null && tipo !== leido.iva_rate);
  const cuadra = (a: number, b: number) => Math.abs(a - b) <= 0.02;

  // Una cuota sin tipo puede ser de otro impuesto: solo se da por buena si es cero.
  if (tipo === null) {
    return !corregido && base !== 0 && cuota === 0 && cuadra(base, total) ? { base: redondear(base), iva: 0 } : null;
  }
  // Sin IVA, el importe es todo lo pagado (el recibo de un seguro suma el impuesto de primas); con retención, la base.
  if (tipo === 0) {
    return { base: redondear(!corregido && Math.abs(base) > Math.abs(total) ? base : total || base), iva: 0 };
  }
  if (!corregido && base !== 0 && cuota !== null && (cuadra(base + cuota, total) || cuadra(cuota, (base * tipo) / 100))) {
    return { base: redondear(base), iva: redondear(cuota) };
  }
  if (total !== 0) return separarIva(total, tipo);
  return { base: redondear(base), iva: redondear((base * tipo) / 100) };
}
