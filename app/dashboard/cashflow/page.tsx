"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BarChart3, TrendingUp, TrendingDown, AlertTriangle, Loader2, Info, CalendarClock, Lock } from "lucide-react";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
  ReferenceLine,
} from "recharts";
import { formatCurrency } from "@/lib/utils";
import AvisoCarga from "@/components/AvisoCarga";
import { useAuth } from "@/lib/hooks/useAuth";
import { demoTransactions } from "@/lib/demo-data";
import { fechaMadrid, IMPORTE_CENTIMOS, previsionCajaCerrada } from "@/lib/plan";
import { calcularPrevision, type Escenario, type MesCaja, type PrevisionCaja } from "@/lib/prevision-caja";

const SCENARIO_CONFIG: Record<Escenario, { label: string; color: string; description: string }> = {
  conservador: {
    label: "Conservador",
    color: "bg-brand-warning/10 text-amber-700 border-brand-warning/30",
    description: "Ingresos −20%, gastos +5%",
  },
  base: {
    label: "Base",
    color: "bg-brand-blue/10 text-brand-blue border-brand-blue/30",
    description: "Tendencia actual",
  },
  optimista: {
    label: "Optimista",
    color: "bg-brand-success/10 text-brand-success border-brand-success/30",
    description: "Ingresos +20%, gastos −10%",
  },
};

const euros = (centimos: number) => (centimos / 100).toFixed(2).replace(".", ",");
const PRECIOS = `Creator (${euros(IMPORTE_CENTIMOS.creator)} €/mes) y Business (${euros(IMPORTE_CENTIMOS.business)} €/mes)`;

/** «ene 27» a partir de «2027-01». */
function nombreMes(mes: string): string {
  return new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 1, 1).toLocaleDateString("es-ES", { month: "short", year: "2-digit" });
}

type Respuesta =
  | { de: string; fase: "fallo" }
  | { de: string; fase: "cerrada" }
  | { de: string; fase: "lista"; prevision: PrevisionCaja; aviso: boolean };

function Cabecera() {
  return (
    <div>
      <h1 className="text-2xl font-bold text-brand-text">Previsión de caja</h1>
      <p className="text-brand-muted text-sm mt-1">Proyección de tus ingresos y gastos a tres meses, en tres escenarios</p>
    </div>
  );
}

const BOTON_PLANES = "inline-block bg-brand-blue text-white font-semibold text-sm px-5 py-2.5 rounded-lg hover:opacity-90 transition";

/** Hasta el 31-ene-2027, a quien la ve con un plan que no la incluye: qué cambia, cuándo y con qué plan sigue. */
function AvisoCambioPlan() {
  return (
    <div role="status" className="bg-amber-50 border border-amber-300 rounded-xl p-5 flex items-start gap-3">
      <CalendarClock className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" />
      <div className="text-sm text-brand-text space-y-3">
        <p className="font-semibold">Esta página cambia el 1 de febrero de 2027</p>
        <p>
          Hasta el 31 de enero puedes usar la previsión de caja con cualquier plan. Desde el 1 de febrero estará en los planes{" "}
          {PRECIOS}, IVA incluido. Tus ingresos, tus gastos y tus facturas siguen en tu cuenta: no se borra nada.
        </p>
        <Link href="/precios#creator" className={BOTON_PLANES}>Ver los planes</Link>
      </div>
    </div>
  );
}

/** Lo que ve quien no la tiene en su plan, desde el 1-feb-2027. */
function PrevisionCerrada() {
  return (
    <div className="space-y-6">
      <Cabecera />
      <div className="bg-white rounded-xl p-6 sm:p-8 border border-brand-border/50 shadow-sm max-w-2xl">
        <div className="flex items-center gap-2 mb-4">
          <Lock className="w-5 h-5 text-brand-blue shrink-0" />
          <h2 className="font-semibold text-brand-text">Está en los planes Creator y Business</h2>
        </div>
        <div className="text-sm text-brand-text space-y-3">
          <p>
            La previsión de caja hace la media de tus ingresos y gastos de los tres últimos meses y la lleva a los tres siguientes.
            La ves en tres escenarios, conservador, base y optimista, y te avisa si en alguno gastas más de lo que ingresas.
          </p>
          <p>La incluyen los planes {PRECIOS}, IVA incluido. Cada pago cubre un mes y no hay cargos automáticos.</p>
          <p>
            Tus ingresos, tus gastos y tus facturas siguen en tu cuenta: no se ha borrado nada. La previsión del IVA y del IRPF
            es gratis y la tienes en{" "}
            <Link href="/dashboard/impuestos" className="text-brand-blue font-medium hover:underline">Impuestos</Link>.
          </p>
        </div>
        <Link href="/precios#creator" className={`${BOTON_PLANES} mt-6`}>Ver los planes</Link>
      </div>
    </div>
  );
}

export default function CashFlowPage() {
  const { user, isDemo, loading: cargandoSesion } = useAuth();
  const [respuesta, setRespuesta] = useState<Respuesta | null>(null);
  const usuario = user?.id ?? null;

  // Quién la tiene en su plan lo decide el servidor (/api/cashflow); aquí solo se enseña lo que contesta.
  const cargar = useCallback(async () => {
    if (!usuario) return;
    try {
      const res = await fetch("/api/cashflow", { cache: "no-store" });
      const datos = await res.json();
      if (res.status === 402) setRespuesta({ de: usuario, fase: "cerrada" });
      else if (!res.ok || !datos.prevision) throw new Error("sin previsión");
      else setRespuesta({ de: usuario, fase: "lista", prevision: datos.prevision, aviso: datos.aviso === true });
    } catch {
      setRespuesta({ de: usuario, fase: "fallo" });
    }
  }, [usuario]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- el estado cambia después de la respuesta
    void cargar();
  }, [cargar]);

  const demo = useMemo(() => (isDemo ? calcularPrevision(demoTransactions, fechaMadrid(new Date())) : null), [isDemo]);

  if (demo) return <Prevision prevision={demo} demo />;
  if (cargandoSesion || !respuesta || respuesta.de !== usuario) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-brand-blue" />
      </div>
    );
  }
  if (respuesta.fase === "cerrada") return <PrevisionCerrada />;
  if (respuesta.fase === "fallo") {
    return (
      <div className="space-y-6">
        <AvisoCarga falla que="tu previsión de caja" reintentar={cargar} />
        <Cabecera />
      </div>
    );
  }
  return <Prevision prevision={respuesta.prevision} aviso={respuesta.aviso} />;
}

function Prevision({ prevision, aviso = false, demo = false }: { prevision: PrevisionCaja; aviso?: boolean; demo?: boolean }) {
  const [scenario, setScenario] = useState<Escenario>("base");

  const fila = (m: MesCaja, projected: boolean) => ({
    month: nombreMes(m.mes),
    ingresos: m.ingresos,
    gastos: m.gastos,
    projected,
    saldo: m.ingresos - m.gastos,
  });
  const { reales, escenarios } = prevision;
  const futureMonths = (escenarios.find((e) => e.id === scenario) ?? escenarios[0]).previstos.map((m) => fila(m, true));
  const projection = [...reales.map((m) => fila(m, false)), ...futureMonths];

  const avgIngresos = reales.reduce((s, m) => s + m.ingresos, 0) / reales.length;
  const avgGastos = reales.reduce((s, m) => s + m.gastos, 0) / reales.length;
  const trend = avgIngresos >= avgGastos ? "positiva" : "negativa";
  const hasNegative = futureMonths.some((p) => p.saldo < 0);
  const firstProjectedMonth = futureMonths[0]?.month;

  const scenarioResults = escenarios.map((e) => ({
    scenario: e.id,
    label: SCENARIO_CONFIG[e.id].label,
    ingresosMensual: e.ingresosMes,
    gastosMensual: e.gastosMes,
    beneficioMensual: e.ingresosMes - e.gastosMes,
    beneficioAnual: (e.ingresosMes - e.gastosMes) * 12,
  }));

  return (
    <div className="space-y-6">
      <Cabecera />
      {aviso && <AvisoCambioPlan />}
      {demo && (
        <p className="text-sm text-brand-muted">
          Con datos de ejemplo. En tu cuenta, la previsión de caja{" "}
          {previsionCajaCerrada() ? "está" : "estará desde el 1 de febrero de 2027"} en los planes Creator y Business.
        </p>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
          <p className="text-sm text-brand-muted mb-1">Media ingresos/mes</p>
          <p className="text-3xl font-bold text-brand-success">{formatCurrency(avgIngresos)}</p>
          <p className="text-xs text-brand-muted mt-1">últimos 6 meses</p>
        </div>
        <div className="bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
          <p className="text-sm text-brand-muted mb-1">Media gastos/mes</p>
          <p className="text-3xl font-bold text-brand-danger">{formatCurrency(avgGastos)}</p>
          <p className="text-xs text-brand-muted mt-1">últimos 6 meses</p>
        </div>
        <div className="bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
          <p className="text-sm text-brand-muted mb-1">Tendencia</p>
          <div className="flex items-center gap-2">
            {trend === "positiva" ? (
              <TrendingUp className="w-6 h-6 text-brand-success" />
            ) : (
              <TrendingDown className="w-6 h-6 text-brand-danger" />
            )}
            <p className={`text-2xl font-bold ${trend === "positiva" ? "text-brand-success" : "text-brand-danger"}`}>
              {trend === "positiva" ? "Positiva" : "Negativa"}
            </p>
          </div>
          <p className="text-xs text-brand-muted mt-1">
            Beneficio medio: {formatCurrency(avgIngresos - avgGastos)}/mes
          </p>
        </div>
      </div>

      {/* Alert */}
      {hasNegative && (
        <div className="bg-brand-danger/5 border border-brand-danger/20 rounded-xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-brand-danger mt-0.5" />
          <div>
            <p className="font-semibold text-brand-text">Alerta de caja</p>
            <p className="text-sm text-brand-muted">
              En el escenario <strong>{SCENARIO_CONFIG[scenario].label}</strong> gastas más de lo que ingresas en los próximos meses. Considera reducir gastos o asegurar nuevos clientes.
            </p>
          </div>
        </div>
      )}

      {/* Scenario selector */}
      <div className="bg-white rounded-xl p-5 border border-brand-border/50 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <BarChart3 className="w-5 h-5 text-brand-blue" />
          <h3 className="font-semibold text-brand-text">Escenario de proyección</h3>
          <span className="ml-auto flex items-center gap-1 text-xs text-brand-muted">
            <Info className="w-3.5 h-3.5" /> Basado en tus últimos 3 meses
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(["conservador", "base", "optimista"] as Escenario[]).map((s) => {
            const cfg = SCENARIO_CONFIG[s];
            const active = scenario === s;
            return (
              <button
                key={s}
                onClick={() => setScenario(s)}
                className={`p-4 rounded-xl border text-left transition ${
                  active
                    ? cfg.color + " shadow-sm font-semibold"
                    : "border-brand-border hover:bg-brand-gray/50 text-brand-muted"
                }`}
              >
                <p className="text-sm font-semibold">{cfg.label}</p>
                <p className="text-xs mt-0.5 opacity-80">{cfg.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Chart */}
      <div className="bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <BarChart3 className="w-5 h-5 text-brand-blue" />
          <h3 className="font-semibold text-brand-text">
            Previsión de caja — escenario {SCENARIO_CONFIG[scenario].label}
          </h3>
        </div>
        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={projection}>
              <defs>
                <linearGradient id="ingresos-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4ECB71" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#4ECB71" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gastos-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#6b7280" }} />
              <YAxis tick={{ fontSize: 12, fill: "#6b7280" }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip
                formatter={(value: unknown) => formatCurrency(Number(value))}
                contentStyle={{ borderRadius: 8, border: "1px solid #e5e7eb" }}
              />
              <Legend />
              {firstProjectedMonth && (
                <ReferenceLine
                  x={firstProjectedMonth}
                  stroke="#2A5AAE"
                  strokeDasharray="5 5"
                  label={{ value: "Previsión", fill: "#2A5AAE", fontSize: 11 }}
                />
              )}
              <Area type="monotone" dataKey="ingresos" name="Ingresos" stroke="#4ECB71" fill="url(#ingresos-grad)" strokeWidth={2} />
              <Area type="monotone" dataKey="gastos" name="Gastos" stroke="#ef4444" fill="url(#gastos-grad)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Business projections comparison */}
      <div className="bg-white rounded-xl border border-brand-border/50 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-brand-border">
          <h3 className="font-semibold text-brand-text">Proyecciones de negocio — comparativa de escenarios</h3>
          <p className="text-xs text-brand-muted mt-1">Estimación mensual y anual según distintas hipótesis de crecimiento</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-brand-gray">
              <tr>
                <th className="text-left px-6 py-3 text-brand-muted font-medium">Escenario</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Ingresos/mes</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Gastos/mes</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Beneficio/mes</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Beneficio anual</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border/50">
              {scenarioResults.map((r) => {
                const cfg = SCENARIO_CONFIG[r.scenario];
                return (
                  <tr
                    key={r.scenario}
                    onClick={() => setScenario(r.scenario)}
                    className={`cursor-pointer transition ${scenario === r.scenario ? "bg-brand-blue/5" : "hover:bg-brand-gray/50"}`}
                  >
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold border ${cfg.color}`}>
                        {r.label}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right text-brand-success font-medium">{formatCurrency(r.ingresosMensual)}</td>
                    <td className="px-6 py-4 text-right text-brand-danger font-medium">{formatCurrency(r.gastosMensual)}</td>
                    <td className={`px-6 py-4 text-right font-semibold ${r.beneficioMensual >= 0 ? "text-brand-success" : "text-brand-danger"}`}>
                      {formatCurrency(r.beneficioMensual)}
                    </td>
                    <td className={`px-6 py-4 text-right font-bold text-base ${r.beneficioAnual >= 0 ? "text-brand-success" : "text-brand-danger"}`}>
                      {formatCurrency(r.beneficioAnual)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Projection detail table */}
      <div className="bg-white rounded-xl border border-brand-border/50 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-brand-border">
          <h3 className="font-semibold text-brand-text">Detalle mes a mes — {SCENARIO_CONFIG[scenario].label}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-brand-gray">
              <tr>
                <th className="text-left px-6 py-3 text-brand-muted font-medium">Mes</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Ingresos</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Gastos</th>
                <th className="text-right px-6 py-3 text-brand-muted font-medium">Balance</th>
                <th className="text-center px-6 py-3 text-brand-muted font-medium">Tipo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border/50">
              {projection.map((p, i) => (
                <tr key={i} className={p.projected ? "bg-brand-blue/5" : "hover:bg-brand-gray/50"}>
                  <td className="px-6 py-3 font-medium">{p.month}</td>
                  <td className="px-6 py-3 text-right text-brand-success">{formatCurrency(p.ingresos)}</td>
                  <td className="px-6 py-3 text-right text-brand-danger">{formatCurrency(p.gastos)}</td>
                  <td className={`px-6 py-3 text-right font-semibold ${p.saldo >= 0 ? "text-brand-success" : "text-brand-danger"}`}>
                    {formatCurrency(p.saldo)}
                  </td>
                  <td className="px-6 py-3 text-center">
                    {p.projected ? (
                      <span className="text-xs bg-brand-blue/10 text-brand-blue px-2 py-0.5 rounded-full font-medium">
                        Previsión
                      </span>
                    ) : (
                      <span className="text-xs bg-brand-gray text-brand-muted px-2 py-0.5 rounded-full">Real</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
