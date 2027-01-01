"use client";

import Link from "next/link";
import Image from "next/image";
import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Mail, Lock, ArrowRight, AlertCircle, Info, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { destinoTrasEntrar } from "@/lib/auth/sesion-navegador";
import NuevaContrasena, { EnlacePedido, pedirEnlace } from "./NuevaContrasena";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirect = destinoTrasEntrar(searchParams.get("redirect"));
  // El correo de «He olvidado mi contraseña» vuelve aquí con ?reset=1.
  const recupera = searchParams.get("reset") === "1";
  const [pedidoA, setPedidoA] = useState("");
  const [pidiendo, setPidiendo] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string; general?: string }>({});
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  function validate() {
    const errs: { email?: string; password?: string } = {};
    if (!email) errs.email = "El email es obligatorio";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = "Email no válido";
    if (!password) errs.password = "La contraseña es obligatoria";
    else if (password.length < 6) errs.password = "Mínimo 6 caracteres";
    return errs;
  }

  function handleDemo() {
    setDemoLoading(true);
    // Set demo cookie so middleware allows access
    document.cookie = "kuentas_demo=1; path=/; max-age=86400";
    router.push("/dashboard?demo=1");
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    setErrors({});
    setLoading(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        if (error.message.includes("Invalid login")) {
          setErrors({ general: "Email o contraseña incorrectos" });
        } else if (error.message.includes("Email not confirmed")) {
          setErrors({ general: "Verifica tu email antes de iniciar sesión. Revisa tu bandeja de entrada." });
        } else {
          setErrors({ general: error.message });
        }
        return;
      }

      router.push(redirect);
      router.refresh();
    } catch {
      setErrors({ general: "Error de conexión. Inténtalo de nuevo." });
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    setPedidoA("");
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrors({ email: "Introduce tu email para recuperar la contraseña" });
      return;
    }

    setErrors({});
    // Un doble clic pedía dos: el segundo no mandaba nada y dejaba sin valor el correo del primero.
    setPidiendo(true);
    const fallo = await pedirEnlace(email);
    setPidiendo(false);
    if (fallo) setErrors({ general: fallo });
    else setPedidoA(email);
  }

  return (
    <div className="min-h-screen flex">
      {/* Left - Form */}
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-md">
          <Link href="/" className="flex items-center gap-2 mb-10">
            <Image src="/logo.png" alt="KUENTAS.EU" width={32} height={32} />
            <span className="text-xl font-bold text-brand-blue">KUENTAS.EU</span>
          </Link>

          {recupera ? <NuevaContrasena /> : <>
          {/* Demo Mode Banner */}
          <div className="mb-6 flex items-start gap-3 bg-brand-blue/10 border border-brand-blue/20 rounded-xl p-4">
            <Info className="w-5 h-5 text-brand-blue shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-brand-blue">Modo Demo disponible</p>
              <p className="text-xs text-brand-muted mt-0.5">
                Puedes explorar la app sin registrarte usando el botón &quot;Probar sin registro&quot;
              </p>
            </div>
          </div>

          <h1 className="text-2xl font-bold text-brand-text mb-2">Bienvenido de vuelta</h1>
          <p className="text-brand-muted mb-8">Inicia sesión para gestionar tus finanzas</p>

          {errors.general && (
            <div className="mb-4 p-3 bg-brand-danger/10 border border-brand-danger/20 rounded-lg flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-brand-danger shrink-0" />
              <p className="text-sm text-brand-danger">{errors.general}</p>
            </div>
          )}

          {pedidoA && <EnlacePedido email={pedidoA} />}

          <form onSubmit={handleLogin} className="space-y-4" noValidate>
            <div>
              <label className="block text-sm font-medium text-brand-text mb-1.5">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-brand-muted" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); if (errors.email) setErrors({ ...errors, email: undefined }); }}
                  placeholder="tu@email.com"
                  className={`w-full pl-10 pr-4 py-2.5 border rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-blue/20 focus:border-brand-blue ${errors.email ? "border-brand-danger" : "border-brand-border"}`}
                />
              </div>
              {errors.email && (
                <p className="mt-1 text-xs text-brand-danger flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {errors.email}
                </p>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-sm font-medium text-brand-text">Contraseña</label>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={pidiendo}
                  className="text-xs text-brand-blue hover:underline disabled:opacity-60"
                >
                  He olvidado mi contraseña
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-brand-muted" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); if (errors.password) setErrors({ ...errors, password: undefined }); }}
                  placeholder="Tu contraseña"
                  className={`w-full pl-10 pr-4 py-2.5 border rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-blue/20 focus:border-brand-blue ${errors.password ? "border-brand-danger" : "border-brand-border"}`}
                />
              </div>
              {errors.password && (
                <p className="mt-1 text-xs text-brand-danger flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {errors.password}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-brand-blue text-white font-semibold py-2.5 rounded-lg hover:opacity-90 transition disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-brand-blue focus:ring-offset-2 flex items-center justify-center gap-2"
            >
              {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> Iniciando sesión...</> : "Iniciar sesión"}
            </button>
          </form>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-brand-border" />
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="bg-white px-4 text-brand-muted">o</span>
            </div>
          </div>

          <button
            onClick={handleDemo}
            disabled={demoLoading}
            className="w-full flex items-center justify-center gap-2 border-2 border-brand-blue text-brand-blue font-semibold py-2.5 rounded-lg hover:bg-brand-blue/5 transition disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-brand-blue focus:ring-offset-2"
          >
            {demoLoading ? <><Loader2 className="w-4 h-4 animate-spin" /> Cargando demo...</> : <>Probar sin registro <ArrowRight className="w-4 h-4" /></>}
          </button>

          <p className="mt-6 text-center text-sm text-brand-muted">
            ¿No tienes cuenta?{" "}
            <Link href="/registro" className="text-brand-blue font-medium hover:underline">
              Regístrate gratis
            </Link>
          </p>
          </>}
        </div>
      </div>

      {/* Right - Branding */}
      <div className="hidden lg:flex flex-1 bg-brand-blue items-center justify-center p-12">
        <div className="max-w-md text-center text-white">
          <h2 className="text-3xl font-bold mb-4">Todas tus cuentas, en una app</h2>
          <p className="text-white/80 text-lg mb-8">
            Importa tus movimientos, categoriza gastos con IA, estima impuestos y factura. Todo en un solo sitio.
          </p>
          <div className="grid grid-cols-2 gap-4 text-left">
            {["Importación CSV", "IA integrada", "IVA + IRPF auto", "Facturas legales"].map((item) => (
              <div key={item} className="bg-white/10 backdrop-blur-sm rounded-lg p-4">
                <p className="text-sm font-medium">{item}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-brand-blue" /></div>}>
      <LoginForm />
    </Suspense>
  );
}
