"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Lock, Mail, MailCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  ENLACE_CANJEADO,
  MINIMO_CONTRASENA,
  avisoAlGuardar,
  avisoAlPedir,
  enlaceSinCanjear,
  estadoDelEnlace,
  faltaSesion,
  marcaDelEnlace,
  pedidoHaceNada,
  type EstadoEnlace,
} from "@/lib/auth/recuperar";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** El último enlace que ha salido desde esta página. */
let ultimo = { email: "", cuando: 0 };

/** Pide el correo con el enlace. Devuelve el aviso si algo falla, o null si ha salido. */
export async function pedirEnlace(email: string): Promise<string | null> {
  // Pedir otro antes de tiempo dejaría sin valor el correo que ya va de camino: se avisa sin pedirlo.
  if (pedidoHaceNada(ultimo, email, Date.now())) return avisoAlPedir("over_email_send_rate_limit");
  try {
    const { error } = await createClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login?reset=1`,
    });
    if (!error) ultimo = { email: email.trim().toLowerCase(), cuando: Date.now() };
    return error ? avisoAlPedir(error.code) : null;
  } catch {
    return avisoAlPedir(undefined);
  }
}

/** Lo que se dice tras pedirlo: sin aclarar si la cuenta existe, y que el enlace solo vale en este navegador. */
export function EnlacePedido({ email }: { email: string }) {
  return (
    <div role="status" className="mb-4 p-3 bg-brand-blue/10 border border-brand-blue/20 rounded-lg flex items-start gap-2">
      <MailCheck className="w-4 h-4 text-brand-blue shrink-0 mt-0.5" />
      <p className="text-sm text-brand-text wrap-anywhere min-w-0">
        Si hay una cuenta con {email}, te llegará un correo con un enlace para poner una contraseña nueva. Ábrelo pronto,
        porque dura pocos minutos, y en este mismo navegador.
      </p>
    </div>
  );
}

const TITULO: Record<Exclude<EstadoEnlace, "comprobando" | "valido">, [string, string]> = {
  caducado: ["Este enlace ya no sirve", "Ha caducado o ya se ha usado. Pide otro y te lo enviamos ahora."],
  "otro-navegador": [
    "Abre el enlace donde lo pediste",
    "Vale una sola vez, solo el último que se pide, y solo en el navegador y el equipo desde los que se pidió. Ábrelo allí, o pide otro desde aquí.",
  ],
  "sin-enlace": ["Recuperar la contraseña", "Escribe tu email y te enviamos un enlace para poner una nueva."],
};

/** /login?reset=1: a donde vuelve el correo de «He olvidado mi contraseña». */
export default function NuevaContrasena() {
  const router = useRouter();
  const [estado, setEstado] = useState<EstadoEnlace>("comprobando");
  const [cuenta, setCuenta] = useState("");
  const [clave, setClave] = useState("");
  const [email, setEmail] = useState("");
  const [pedidoA, setPedidoA] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    let activa = true;
    // La librería quita el código de la dirección solo si lo canjea: se mira antes y después.
    const codigo = () => new URLSearchParams(window.location.search).get("code");
    const traia = codigo();
    (async () => {
      let error: unknown = null;
      let usuario: { id: string; email?: string } | null = null;
      try {
        const { auth } = createClient();
        // Al crear el cliente se canjea el código de la dirección; initialize() espera a que termine y dice si falló.
        error = (await auth.initialize()).error;
        usuario = (await auth.getSession()).data.session?.user ?? null;
      } catch (e) {
        error = e;
      }
      if (!activa) return;
      const queda = codigo();
      let apuntado: string | null = null;
      try {
        // Canjeado ahora: se apunta, por si se vuelve a pulsar el mismo enlace con esta sesión abierta.
        if (traia && !queda && usuario && !error) localStorage.setItem(ENLACE_CANJEADO, marcaDelEnlace(traia, usuario.id));
        apuntado = localStorage.getItem(ENLACE_CANJEADO);
      } catch {
        // Sin almacenamiento en este navegador: un enlace repetido pedirá otro.
      }
      const sinCanjear = enlaceSinCanjear({ queda, usuario: usuario?.id ?? null, apuntado });
      setCuenta(usuario?.email ?? "");
      setEstado(estadoDelEnlace({ error, haySesion: Boolean(usuario), sinCanjear }));
    })();
    return () => {
      activa = false;
    };
  }, []);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (clave.length < MINIMO_CONTRASENA) {
      setAviso(`Mínimo ${MINIMO_CONTRASENA} caracteres`);
      return;
    }
    setAviso("");
    setOcupado(true);
    try {
      const { error } = await createClient().auth.updateUser({ password: clave });
      if (!error) {
        // Se queda en «Guardando...» hasta que se abre el panel.
        router.push("/dashboard");
        router.refresh();
        return;
      }
      if (faltaSesion(error)) setEstado("caducado");
      else setAviso(avisoAlGuardar(error.code));
    } catch {
      setAviso("Error de conexión. Inténtalo de nuevo.");
    }
    setOcupado(false);
  }

  async function pedir(e: React.FormEvent) {
    e.preventDefault();
    if (!EMAIL.test(email)) {
      setAviso("Email no válido");
      return;
    }
    setAviso("");
    setOcupado(true);
    const fallo = await pedirEnlace(email);
    if (fallo) setAviso(fallo);
    else setPedidoA(email);
    setOcupado(false);
  }

  if (estado === "comprobando") {
    return (
      <p role="status" className="flex items-center gap-2 text-brand-muted">
        <Loader2 className="w-5 h-5 animate-spin text-brand-blue" /> Comprobando el enlace...
      </p>
    );
  }

  const poner = estado === "valido";
  const [titulo, texto] = poner
    ? ["Pon tu contraseña nueva", `Al menos ${MINIMO_CONTRASENA} caracteres. Al guardarla entras en tu cuenta.`]
    : TITULO[estado];
  const Icono = poner ? Lock : Mail;

  return (
    <>
      {/* aria-live: si al guardar resulta que hay que pedir otro enlace, el cambio de pantalla se anuncia. */}
      <div aria-live="polite">
        <h1 className="text-2xl font-bold text-brand-text mb-2">{titulo}</h1>
        <p className="text-brand-muted mb-8 wrap-anywhere">
          {poner && cuenta && (
            <>
              Para la cuenta <strong className="font-semibold text-brand-text">{cuenta}</strong>.{" "}
            </>
          )}
          {texto}
        </p>
      </div>
      {pedidoA && <EnlacePedido email={pedidoA} />}
      <form onSubmit={poner ? guardar : pedir} className="space-y-4" noValidate>
        {/* Oculto, para que el gestor de contraseñas guarde la nueva en la cuenta que es. */}
        {poner && cuenta && <input type="text" name="username" autoComplete="username" value={cuenta} readOnly hidden />}
        <div>
          <label htmlFor="recuperar" className="block text-sm font-medium text-brand-text mb-1.5">
            {poner ? "Contraseña nueva" : "Email"}
          </label>
          <div className="relative">
            <Icono className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-brand-muted" />
            <input
              id="recuperar"
              key={poner ? "clave" : "email"}
              name={poner ? "password" : "email"}
              type={poner ? "password" : "email"}
              autoComplete={poner ? "new-password" : "email"}
              value={poner ? clave : email}
              onChange={(e) => {
                if (poner) setClave(e.target.value);
                else setEmail(e.target.value);
                setAviso("");
              }}
              placeholder={poner ? "Tu contraseña nueva" : "tu@email.com"}
              aria-invalid={Boolean(aviso)}
              aria-describedby={aviso ? "recuperar-aviso" : undefined}
              className={`w-full pl-10 pr-4 py-2.5 border rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-blue/20 focus:border-brand-blue ${aviso ? "border-brand-danger" : "border-brand-border"}`}
            />
          </div>
          {aviso && (
            <p id="recuperar-aviso" role="alert" className="mt-1 text-xs text-brand-danger flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" /> {aviso}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={ocupado}
          className="w-full bg-brand-blue text-white font-semibold py-2.5 rounded-lg hover:opacity-90 transition disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-brand-blue focus:ring-offset-2 flex items-center justify-center gap-2"
        >
          {ocupado && <Loader2 className="w-4 h-4 animate-spin" />}
          {poner ? (ocupado ? "Guardando..." : "Guardar y entrar") : ocupado ? "Enviando..." : "Enviarme el enlace"}
        </button>
      </form>
      {!poner && (
        <p className="mt-6 text-center text-sm text-brand-muted">
          <Link href="/login" className="text-brand-blue font-medium hover:underline">
            Volver a iniciar sesión
          </Link>
        </p>
      )}
    </>
  );
}
