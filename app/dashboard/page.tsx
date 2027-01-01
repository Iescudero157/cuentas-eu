"use client";

import { useMemo } from "react";
import Link from "next/link";
import { TrendingUp, TrendingDown, Wallet, Calculator, AlertTriangle, Clock, Loader2 } from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { formatCurrency, formatDate } from "@/lib/utils";
import AvisoCarga from "@/components/AvisoCarga";
import { useTransactions } from "@/lib/hooks/useTransactions";
import { useTaxYear } from "@/lib/hooks/useTaxYear";
import { dependeDeCifraNegocios, fechaLarga, getFiscalAlerts, nombrePeriodo } from "@/lib/tax-calculator";

export default function DashboardPage() {
  const { transactions, loading, errorCarga, refresh } = useTransactions();
  // La misma previsión que la pantalla Impuestos
  const impuestos = useTaxYear(transactions, errorCarga);
  const { enCurso, anterior, enPlazo, limite } = impuestos.periodos;
  const trimestre = impuestos.trimestres.enCurso[enCurso.trimestre - 1];
  // En enero, abril, julio y octubre, el trimestre que se presenta es el anterior: sin él, la tarjeta diría 0 €
  const porPresentar = enPlazo ? impuestos.trimestres.anterior[anterior.trimestre - 1] : null;
  const alerts = getFiscalAlerts(undefined, { sin130: impuestos.sin130 });

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const stats = useMemo(() => {
    const monthTx = transactions.filter((tx) => {
      const d = new Date(tx.date);
      return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
    });
    const ingresos = monthTx
      .filter((t) => t.type === "ingreso")
      .reduce((s, t) => s + t.amount, 0);
    const gastos = monthTx
      .filter((t) => t.type === "gasto")
      .reduce((s, t) => s + t.amount, 0);
    const beneficio = ingresos - gastos;
    return { ingresos, gastos, beneficio };
  }, [transactions, currentYear, currentMonth]);

  const monthlyData = useMemo(() => {
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(currentYear, currentMonth - i, 1);
      const yr = d.getFullYear();
      const mn = d.getMonth();
      const monthTx = transactions.filter((tx) => {
        const td = new Date(tx.date);
        return td.getFullYear() === yr && td.getMonth() === mn;
      });
      const ingresos = monthTx
        .filter((t) => t.type === "ingreso")
        .reduce((s, t) => s + t.amount, 0);
      const gastos = monthTx
        .filter((t) => t.type === "gasto")
        .reduce((s, t) => s + t.amount, 0);
      months.push({
        month: d.toLocaleDateString("es-ES", { month: "short" }),
        ingresos,
        gastos,
      });
    }
    return months;
  }, [transactions, currentYear, currentMonth]);

  const recentTx = useMemo(
    () =>
      [...transactions]
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        .slice(0, 8),
    [transactions]
  );

  const kpis = [
    {
      label: "Ingresos este mes",
      value: formatCurrency(stats.ingresos),
      icon: TrendingUp,
      color: "text-brand-success",
      bg: "bg-brand-success/10",
    },
    {
      label: "Gastos este mes",
      value: formatCurrency(stats.gastos),
      icon: TrendingDown,
      color: "text-brand-danger",
      bg: "bg-brand-danger/10",
    },
    {
      label: "Beneficio neto",
      value: formatCurrency(stats.beneficio),
      icon: Wallet,
      color: "text-brand-blue",
      bg: "bg-brand-blue/10",
    },
    {
      label: "Impuestos del trimestre",
      value: formatCurrency(trimestre.totalImpuestos),
      icon: Calculator,
      color: "text-brand-warning",
      bg: "bg-brand-warning/10",
      nota: porPresentar && `${nombrePeriodo(anterior)}, que se presenta ahora: ${formatCurrency(porPresentar.totalImpuestos)}`,
    },
  ];

  if (loading || impuestos.loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-brand-blue" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <AvisoCarga falla={errorCarga} que="tus movimientos" reintentar={refresh} />
      <AvisoCarga falla={impuestos.falloFacturas} que="tus facturas" reintentar={impuestos.reintentarFacturas} />
      <div>
        <h1 className="text-2xl font-bold text-brand-text">Dashboard</h1>
        <p className="text-brand-muted text-sm mt-1">Resumen de tus finanzas en tiempo real</p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="bg-white rounded-xl p-5 border border-brand-border/50 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-sm text-brand-muted">{kpi.label}</span>
              <div className={`w-9 h-9 rounded-lg ${kpi.bg} flex items-center justify-center`}>
                <kpi.icon className={`w-5 h-5 ${kpi.color}`} />
              </div>
            </div>
            <p className="text-2xl font-bold text-brand-text">{kpi.value}</p>
            {kpi.nota && <p className="text-xs text-brand-muted mt-1">{kpi.nota}</p>}
          </div>
        ))}
      </div>

      {/* Fiscal alerts */}
      {alerts.length > 0 && (
        <div className="bg-brand-warning/5 border border-brand-warning/20 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-5 h-5 text-brand-warning" />
            <h3 className="font-semibold text-brand-text">Próximas obligaciones fiscales</h3>
          </div>
          <div className="space-y-2">
            {alerts.slice(0, 3).map((alert) => (
              <div
                key={alert.id}
                className={`flex items-center justify-between gap-3 text-sm p-2 rounded-lg ${
                  alert.urgent ? "bg-brand-danger/5" : "bg-white"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Clock className={`w-4 h-4 ${alert.urgent ? "text-brand-danger" : "text-brand-muted"}`} />
                  <span className="font-medium whitespace-nowrap">{alert.modelo}</span>
                  <span className="text-brand-muted">- {alert.description}</span>
                </div>
                <span className={`font-medium whitespace-nowrap ${alert.urgent ? "text-brand-danger" : "text-brand-muted"}`}>
                  {alert.daysLeft === 0 ? "HOY" : `${alert.daysLeft} días`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Chart */}
        <div className="lg:col-span-2 bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
          <h3 className="font-semibold text-brand-text mb-4">Ingresos vs Gastos (6 meses)</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} barGap={4}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#6b7280" }} />
                <YAxis tick={{ fontSize: 12, fill: "#6b7280" }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  formatter={(value: unknown) => formatCurrency(Number(value))}
                  contentStyle={{ borderRadius: 8, border: "1px solid #e5e7eb" }}
                />
                <Legend />
                <Bar dataKey="ingresos" name="Ingresos" fill="#2A5AAE" radius={[4, 4, 0, 0]} />
                <Bar dataKey="gastos" name="Gastos" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Tax Reserve */}
        <div className="bg-white rounded-xl p-6 border border-brand-border/50 shadow-sm">
          <h3 className="font-semibold text-brand-text mb-4">Guardar para impuestos</h3>
          <div className="space-y-4">
            <div className="text-center p-4 rounded-xl bg-brand-warning/5">
              <p className="text-sm text-brand-muted mb-1">Deberías reservar</p>
              <p className="text-3xl font-bold text-brand-warning">
                {formatCurrency(trimestre.totalImpuestos)}
              </p>
              <p className="text-xs text-brand-muted mt-1">este trimestre ({nombrePeriodo(enCurso)})</p>
            </div>
            <div className="space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-brand-muted">IVA (Modelo 303)</span>
                <span className="font-medium">{formatCurrency(trimestre.ivaAPagar)}</span>
              </div>
              {!impuestos.sin130 && (
                <div className="flex justify-between text-sm">
                  <span className="text-brand-muted">IRPF (Modelo 130)</span>
                  <span className="font-medium">{formatCurrency(trimestre.irpfAPagar)}</span>
                </div>
              )}
              {!impuestos.sin130 && dependeDeCifraNegocios(enCurso.year) && !impuestos.tramos.enCurso && (
                <p className="text-xs text-brand-text">
                  El IRPF está calculado con el 20 %. Si te corresponde el 19 %,{" "}
                  <Link href="/dashboard/impuestos" className="text-brand-blue hover:underline">indícalo en Impuestos</Link>.
                </p>
              )}
              {porPresentar && (
                <p className="text-sm text-brand-text">
                  Aparte, el {nombrePeriodo(anterior)} se presenta hasta el {fechaLarga(limite)}:{" "}
                  <span className="font-semibold">{formatCurrency(porPresentar.totalImpuestos)}</span>.{" "}
                  <Link href="/dashboard/impuestos" className="text-brand-blue hover:underline">Ver e imprimir</Link>
                </p>
              )}
              <p className="text-xs text-brand-muted">
                Previsión orientativa con tus facturas emitidas, cobradas o no, y los gastos registrados.
              </p>
              {impuestos.aviso && <p className="text-xs text-brand-danger">{impuestos.aviso}</p>}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="bg-white rounded-xl border border-brand-border/50 shadow-sm">
        <div className="p-6 border-b border-brand-border">
          <h3 className="font-semibold text-brand-text">Últimas transacciones</h3>
        </div>
        <div className="divide-y divide-brand-border/50">
          {recentTx.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-brand-muted">
              {errorCarga ? "No se han podido cargar." : "Aún no hay transacciones. Añade tu primera transacción en Ingresos o Gastos."}
            </p>
          ) : (
            recentTx.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between px-6 py-3.5">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center ${
                      tx.type === "ingreso" ? "bg-brand-success/10" : "bg-brand-danger/10"
                    }`}
                  >
                    {tx.type === "ingreso" ? (
                      <TrendingUp className="w-4 h-4 text-brand-success" />
                    ) : (
                      <TrendingDown className="w-4 h-4 text-brand-danger" />
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-brand-text">{tx.description}</p>
                    <p className="text-xs text-brand-muted">
                      {formatDate(tx.date)}{tx.client ? ` - ${tx.client}` : ""}
                    </p>
                  </div>
                </div>
                <span
                  className={`text-sm font-semibold ${
                    tx.type === "ingreso" ? "text-brand-success" : "text-brand-danger"
                  }`}
                >
                  {tx.type === "ingreso" ? "+" : "-"}{formatCurrency(tx.amount)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
