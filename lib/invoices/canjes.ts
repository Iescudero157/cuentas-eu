// Canje de simplificadas en las sumas por periodo: cada operación se cuenta UNA vez.
//
// Tras un canje conviven la simplificada (estado «sustituida») y la factura completa F3 que la sustituye,
// con los mismos importes. En una suma por periodo (resumen, exportación contable):
//   · si las dos están en el periodo, cuenta la factura completa (identifica al cliente) y no la simplificada;
//   · si solo está la simplificada (la completa se expidió después), cuenta la simplificada;
//   · si solo está la completa (la simplificada es de un periodo anterior), no se cuenta: la operación ya
//     se contó con la simplificada en su periodo.
// Así la operación queda siempre en el periodo de la simplificada y nunca se suma dos veces.

import type { SupabaseClient } from "@supabase/supabase-js";

export interface FilaConCanje {
  id: string;
  verifactu_estado?: string | null;
  tipo_factura?: string | null;
  /** Solo en la factura completa (F3) de un canje. */
  sustituye_invoice_id?: string | null;
}

export interface OmisionCanje<T> {
  fila: T;
  motivo: "sustituida_en_periodo" | "sustituta_de_otro_periodo";
}

/**
 * Separa las filas que se suman de las que se omiten por un canje. `sustituyeDe` (id de la F3 → id de la
 * simplificada) completa el enlace cuando las filas no traen `sustituye_invoice_id`.
 */
export function depurarCanjes<T extends FilaConCanje>(
  filas: readonly T[],
  sustituyeDe: ReadonlyMap<string, string> = new Map()
): { contables: T[]; omitidas: OmisionCanje<T>[] } {
  const enlace = (f: T) => f.sustituye_invoice_id ?? sustituyeDe.get(f.id) ?? null;
  const ids = new Set(filas.map((f) => f.id));
  const sustituidasEnPeriodo = new Set<string>();
  for (const f of filas) {
    const sustituida = enlace(f);
    if (sustituida && f.verifactu_estado !== "anulada" && ids.has(sustituida)) sustituidasEnPeriodo.add(sustituida);
  }
  const contables: T[] = [];
  const omitidas: OmisionCanje<T>[] = [];
  for (const f of filas) {
    const sustituida = enlace(f);
    if (f.verifactu_estado === "sustituida" && sustituidasEnPeriodo.has(f.id)) {
      omitidas.push({ fila: f, motivo: "sustituida_en_periodo" });
    } else if (sustituida && !ids.has(sustituida)) {
      omitidas.push({ fila: f, motivo: "sustituta_de_otro_periodo" });
    } else {
      contables.push(f);
    }
  }
  return { contables, omitidas };
}

/**
 * Enlaces F3 → simplificada de las filas que son facturas completas de un canje y no traen la columna
 * (consultas con columnas explícitas). Solo consulta si hay alguna F3, así funciona igual antes de la
 * migración 20261204100000 (entonces no hay F3).
 */
export async function enlacesDeCanje(
  supabase: SupabaseClient,
  userId: string,
  filas: readonly FilaConCanje[]
): Promise<Map<string, string>> {
  const f3 = filas.filter((f) => f.tipo_factura === "F3" && !f.sustituye_invoice_id).map((f) => f.id);
  if (f3.length === 0) return new Map();
  const { data, error } = await supabase
    .from("invoices")
    .select("id, sustituye_invoice_id")
    .eq("user_id", userId)
    .in("id", f3);
  if (error) throw new Error(`canjes: ${error.message}`);
  return new Map(
    (data ?? [])
      .filter((d) => d.sustituye_invoice_id)
      .map((d) => [d.id as string, d.sustituye_invoice_id as string])
  );
}
