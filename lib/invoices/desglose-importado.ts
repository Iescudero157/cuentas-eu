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

/** El tipo que enseña la pantalla cuando el documento no lo indica. */
export const TIPO_IVA_POR_DEFECTO = 21;

/**
 * Importes de un ticket leído. Se respetan la base y la cuota del documento si cuadran con su total (también con
 * varios tipos de IVA) o con su tipo (facturas con retención, cuyo total es menor). Si no cuadran, faltan, o el
 * usuario ha corregido el total o el tipo, se calculan con lo que hay en pantalla.
 */
export function desgloseTicket(actual: ImportesTicket, leido: ImportesTicket): Desglose {
  const tipo = actual.iva_rate ?? TIPO_IVA_POR_DEFECTO;
  const total = actual.total ?? 0;
  const base = actual.subtotal ?? 0;
  const corregido =
    (actual.total ?? null) !== (leido.total ?? null) || (actual.iva_rate ?? null) !== (leido.iva_rate ?? null);

  if (!corregido && base !== 0 && actual.iva_amount != null) {
    const cuota = actual.iva_amount;
    const cuadra = (a: number, b: number) => Math.abs(a - b) <= 0.02;
    if (cuadra(base + cuota, total) || cuadra(cuota, (base * tipo) / 100)) {
      return { base: redondear(base), iva: redondear(cuota) };
    }
  }
  if (total !== 0) return separarIva(total, tipo);
  return { base: redondear(base), iva: redondear((base * tipo) / 100) };
}
