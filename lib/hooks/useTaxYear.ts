"use client";

import { useMemo } from "react";
import { calculateYearTaxes, esPersonaJuridica, periodosFiscales } from "@/lib/tax-calculator";
import { useTramoCifra } from "./useTramoCifra";
import { useInvoices } from "./useInvoices";
import { useAuth } from "./useAuth";
import type { Transaction } from "@/lib/types";

/** Llegan como máximo las 1.000 facturas más recientes (lo pone la API) y los 1.000 movimientos (tope por defecto de Supabase). */
const LIMITE_FILAS = 1000;

/**
 * Previsión fiscal del trimestre en curso y del anterior, que es el que se presenta en enero, abril, julio y octubre:
 * la misma para el inicio y para la pantalla Impuestos. Cada una trae los cuatro trimestres de su año.
 */
export function useTaxYear(transactions: Transaction[], falloMovimientos: boolean) {
  const { invoices, loading, errorCarga: falloFacturas, refresh: reintentarFacturas } = useInvoices();
  const periodos = periodosFiscales();
  const yearEnCurso = periodos.enCurso.year;
  const yearAnterior = periodos.anterior.year;
  // Las sociedades y demás entidades no presentan el 130 ni la Renta: se sabe por el NIF del perfil
  const { user, profile } = useAuth();
  const sin130 = esPersonaJuridica(profile?.nif);
  const tramoEnCurso = useTramoCifra(user?.id, yearEnCurso);
  const tramoAnterior = useTramoCifra(user?.id, yearAnterior);
  const trimestres = useMemo(() => {
    const enCurso = calculateYearTaxes(transactions, invoices, yearEnCurso, { sin130, tramo: tramoEnCurso });
    return {
      enCurso,
      anterior:
        yearAnterior === yearEnCurso
          ? enCurso
          : calculateYearTaxes(transactions, invoices, yearAnterior, { sin130, tramo: tramoAnterior }),
    };
  }, [transactions, invoices, yearEnCurso, yearAnterior, sin130, tramoEnCurso, tramoAnterior]);

  // Si falla la carga faltan datos: la previsión no se presenta como buena.
  const aviso =
    falloFacturas || falloMovimientos
      ? "No se han podido cargar todos tus datos: esta previsión no es válida."
      : invoices.length >= LIMITE_FILAS || transactions.length >= LIMITE_FILAS
        ? `La previsión solo incluye tus 1.000 ${invoices.length >= LIMITE_FILAS ? "facturas" : "movimientos"} más recientes: puede estar incompleta.`
        : null;

  return {
    periodos, trimestres, tramos: { enCurso: tramoEnCurso, anterior: tramoAnterior }, loading, aviso, sin130,
    // Para que la pantalla lo diga con su «Reintentar» y no deje imprimir una previsión con datos que faltan
    falloFacturas, reintentarFacturas,
  };
}
