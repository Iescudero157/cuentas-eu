"use client";

import { useMemo } from "react";
import { calculateYearTaxes, esPersonaJuridica, getCurrentQuarter } from "@/lib/tax-calculator";
import { fechaHoyEspana } from "@/lib/invoices/numeracion";
import { useInvoices } from "./useInvoices";
import { useAuth } from "./useAuth";
import type { Transaction } from "@/lib/types";

/** La API de facturas devuelve como máximo las 1.000 más recientes. */
const LIMITE_FACTURAS = 1000;

/** Previsión fiscal del año en curso: la misma para el inicio y para la pantalla Impuestos. */
export function useTaxYear(transactions: Transaction[], errorMovimientos: string | null) {
  const { invoices, loading, error } = useInvoices();
  const hoy = fechaHoyEspana();
  const year = Number(hoy.slice(0, 4));
  // Las sociedades y demás entidades no presentan el 130 ni la Renta: se sabe por el NIF del perfil
  const { profile } = useAuth();
  const sin130 = esPersonaJuridica(profile?.nif);
  const quarters = useMemo(
    () => calculateYearTaxes(transactions, invoices, year, { sin130 }),
    [transactions, invoices, year, sin130]
  );

  // Los hooks de datos caen a los de demostración si falla la carga: no se presentan como previsión real.
  const aviso =
    error || errorMovimientos
      ? "No se han podido cargar todos tus datos: esta previsión no es válida. Recarga la página."
      : invoices.length >= LIMITE_FACTURAS
        ? `La previsión solo incluye tus ${LIMITE_FACTURAS.toLocaleString("es-ES")} facturas más recientes: puede estar incompleta.`
        : null;

  return { year, quarters, currentQ: getCurrentQuarter(hoy), loading, aviso, sin130 };
}
