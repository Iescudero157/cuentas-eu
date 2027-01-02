// Previsión de caja (plan Creator y superiores). Lógica pura: la usan /api/cashflow con los datos de la cuenta, la
// demo con los de ejemplo y los tests de Node (type-stripping), así que solo sintaxis borrable.

export type Escenario = "conservador" | "base" | "optimista";

export const ESCENARIOS: readonly { id: Escenario; ingresos: number; gastos: number }[] = [
  { id: "conservador", ingresos: 0.8, gastos: 1.05 },
  { id: "base", ingresos: 1, gastos: 1 },
  { id: "optimista", ingresos: 1.2, gastos: 0.9 },
];

const MESES_ATRAS = 6;
const MESES_MEDIA = 3;
const MESES_PREVISTOS = 3;

export interface MovimientoCaja {
  type: string;
  amount: number | string;
  /** AAAA-MM-DD */
  date: string;
}

export interface MesCaja {
  /** AAAA-MM */
  mes: string;
  ingresos: number;
  gastos: number;
}

export interface PrevisionCaja {
  /** Los seis últimos meses, el actual incluido. */
  reales: MesCaja[];
  /** Por escenario, los tres meses siguientes y la media mensual sin redondear de la que salen. */
  escenarios: { id: Escenario; ingresosMes: number; gastosMes: number; previstos: MesCaja[] }[];
}

/** Mes AAAA-MM que queda a `n` meses del de la fecha dada (n negativo = hacia atrás). */
function mesDesde(hoy: string, n: number): string {
  const total = Number(hoy.slice(0, 4)) * 12 + Number(hoy.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Primer día del periodo que necesita la previsión y primer día del mes siguiente al actual (exclusivo). */
export function rangoPrevision(hoy: string): { desde: string; antesDe: string } {
  return { desde: `${mesDesde(hoy, 1 - MESES_ATRAS)}-01`, antesDe: `${mesDesde(hoy, 1)}-01` };
}

export function calcularPrevision(movimientos: readonly MovimientoCaja[], hoy: string): PrevisionCaja {
  const reales: MesCaja[] = Array.from({ length: MESES_ATRAS }, (_, i) => ({
    mes: mesDesde(hoy, i + 1 - MESES_ATRAS),
    ingresos: 0,
    gastos: 0,
  }));
  for (const m of movimientos) {
    const mes = reales.find((r) => r.mes === m.date.slice(0, 7));
    if (!mes) continue;
    if (m.type === "ingreso") mes.ingresos += Number(m.amount);
    else if (m.type === "gasto") mes.gastos += Number(m.amount);
  }

  const ultimos = reales.slice(-MESES_MEDIA);
  const mediaIngresos = ultimos.reduce((s, m) => s + m.ingresos, 0) / MESES_MEDIA;
  const mediaGastos = ultimos.reduce((s, m) => s + m.gastos, 0) / MESES_MEDIA;

  return {
    reales,
    escenarios: ESCENARIOS.map((e) => {
      const ingresosMes = mediaIngresos * e.ingresos;
      const gastosMes = mediaGastos * e.gastos;
      return {
        id: e.id,
        ingresosMes,
        gastosMes,
        previstos: Array.from({ length: MESES_PREVISTOS }, (_, i) => ({
          mes: mesDesde(hoy, i + 1),
          ingresos: Math.round(ingresosMes),
          gastos: Math.round(gastosMes),
        })),
      };
    }),
  };
}
