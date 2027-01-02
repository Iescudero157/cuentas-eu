"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  TrendingUp,
  TrendingDown,
  FileText,
  Calculator,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Users,
  Upload,
  Loader2,
  ShieldCheck,
  LifeBuoy,
} from "lucide-react";
import { useState } from "react";
import { AuthProvider, useAuth } from "@/lib/hooks/useAuth";
import { esDemoAbierta } from "@/lib/auth/sesion-navegador";
import { accesoPrevisionCaja } from "@/lib/plan";
import AvisoCambioResponsable from "@/components/AvisoCambioResponsable";
import AvisoPoliticaPrivacidad from "@/components/AvisoPoliticaPrivacidad";

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/dashboard/ingresos", label: "Ingresos", icon: TrendingUp },
  { href: "/dashboard/gastos", label: "Gastos", icon: TrendingDown },
  { href: "/dashboard/facturas", label: "Facturas", icon: FileText },
  { href: "/dashboard/verifactu", label: "Verifactu", icon: ShieldCheck },
  { href: "/dashboard/impuestos", label: "Impuestos", icon: Calculator },
  { href: "/dashboard/cashflow", label: "Previsión de caja", icon: BarChart3 },
  { href: "/dashboard/clientes", label: "Clientes", icon: Users },
  { href: "/dashboard/importar", label: "Importar / OCR", icon: Upload },
  { href: "/dashboard/ajustes", label: "Ajustes", icon: Settings },
];

function DashboardContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user, profile, isDemo, sesionCerrada, loading, signOut } = useAuth();

  const displayName = profile?.name || user?.user_metadata?.name || user?.email?.split("@")[0] || "Demo";
  const displayPlan = profile?.plan || "gratis";
  const initials = displayName
    .split(" ")
    .map((n: string) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  // En la demo se enseña entera; en una cuenta, la etiqueta dice que la previsión pide otro plan.
  const previsionCerrada = !isDemo && !!profile && accesoPrevisionCaja(profile) === "cerrada";

  const isActive = (href: string) => {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname.startsWith(href);
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-brand-gray">
        <div className="text-center">
          <Loader2 className="w-8 h-8 animate-spin text-brand-blue mx-auto mb-3" />
          <p className="text-sm text-brand-muted">Cargando...</p>
        </div>
      </div>
    );
  }

  // Sin sesión y sin haber abierto la demo, o con una sesión que se ha cerrado en esta pestaña (aunque la dirección
  // lleve ?demo=1): se ha cerrado o no se ha podido leer. No se enseñan datos de ejemplo como suyos.
  if (isDemo && (sesionCerrada || !esDemoAbierta(document.cookie, window.location.search))) {
    return (
      <main className="flex h-screen items-center justify-center bg-brand-gray px-4">
        <div className="max-w-sm text-center bg-white border border-brand-border rounded-2xl shadow-sm p-8">
          <h1 className="text-xl font-bold text-brand-text">Tu sesión no está abierta</h1>
          <p className="mt-2 mb-6 text-sm text-brand-muted">Vuelve a entrar para ver tus facturas, tus gastos y tus clientes: lo que guardaste sigue ahí.</p>
          <a
            href={`/login?redirect=${encodeURIComponent(pathname)}`}
            className="inline-block bg-brand-blue text-white font-semibold px-6 py-2.5 rounded-lg hover:opacity-90 transition"
          >
            Entrar
          </a>
        </div>
      </main>
    );
  }

  const sidebar = (
    <div className="flex flex-col h-full">
      <div className="p-6 flex items-center gap-2">
        <Image src="/logo.png" alt="KUENTAS.EU" width={36} height={36} />
        <span className="text-lg font-bold text-brand-blue">KUENTAS.EU</span>
      </div>

      <nav className="flex-1 px-3 space-y-1">
        {navItems.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setSidebarOpen(false)}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
              isActive(item.href)
                ? "bg-brand-blue text-white shadow-sm"
                : "text-brand-muted hover:text-brand-text hover:bg-brand-gray"
            }`}
          >
            <item.icon className="w-5 h-5" />
            {item.label}
            {item.href === "/dashboard/cashflow" && previsionCerrada && (
              <span className="ml-auto text-[11px] bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full">Creator</span>
            )}
          </Link>
        ))}
        <a
          href="https://kuentas.eu/ayuda/"
          target="_blank"
          rel="noopener"
          className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition text-brand-muted hover:text-brand-text hover:bg-brand-gray"
        >
          <LifeBuoy className="w-5 h-5" />
          Ayuda
        </a>
      </nav>

      <div className="p-4 border-t border-brand-border">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-9 h-9 rounded-full bg-brand-blue flex items-center justify-center text-white text-sm font-bold">
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-brand-text truncate">{displayName}</p>
            <p className="text-xs text-brand-muted">Plan {displayPlan}</p>
          </div>
        </div>
        {isDemo ? (
          <div className="space-y-2">
            <Link
              href="/registro"
              className="flex items-center justify-center gap-2 text-sm text-white bg-brand-blue py-1.5 rounded-lg hover:opacity-90 transition font-medium"
            >
              Crear cuenta
            </Link>
            <Link
              href="/"
              className="flex items-center gap-2 text-sm text-brand-muted hover:text-brand-text transition"
            >
              <LogOut className="w-4 h-4" />
              Salir del demo
            </Link>
          </div>
        ) : (
          <button
            onClick={signOut}
            className="flex items-center gap-2 text-sm text-brand-muted hover:text-brand-danger transition"
          >
            <LogOut className="w-4 h-4" />
            Cerrar sesión
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div data-panel className="flex h-screen bg-brand-gray">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-64 bg-white border-r border-brand-border flex-col shrink-0">
        {sidebar}
      </aside>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-64 bg-white h-full shadow-xl">
            <button
              onClick={() => setSidebarOpen(false)}
              className="absolute top-4 right-4 text-brand-muted"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top bar */}
        <header className="bg-white border-b border-brand-border px-4 lg:px-8 h-16 flex items-center justify-between shrink-0">
          <button onClick={() => setSidebarOpen(true)} className="lg:hidden text-brand-text">
            <Menu className="w-6 h-6" />
          </button>
          <div className="hidden lg:block">
            <p className="text-sm text-brand-muted">
              Hola, <span className="font-medium text-brand-text">{displayName.split(" ")[0]}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            {isDemo && (
              <span className="text-xs bg-brand-blue/10 text-brand-blue px-3 py-1 rounded-full font-medium">
                DEMO
              </span>
            )}
            {!isDemo && profile?.plan && profile.plan !== "gratis" && (
              <span className="text-xs bg-brand-success/10 text-brand-success px-3 py-1 rounded-full font-medium">
                {profile.plan.toUpperCase()}
              </span>
            )}
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-auto p-4 pb-24 lg:p-8 lg:pb-24">
          <AvisoPoliticaPrivacidad />
          {!isDemo && user && <AvisoCambioResponsable usuarioId={user.id} alta={user.created_at} />}
          {children}
        </main>
      </div>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardContent>{children}</DashboardContent>
    </AuthProvider>
  );
}
